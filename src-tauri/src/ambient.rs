//! Ambient laptop controls: Wi-Fi status, Bluetooth radio, power mode,
//! Windows Night Light ("Glim"), quick power actions and a tiny URI opener.

use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::Manager;
use windows::core::{w, GUID, PCWSTR};
use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice};
use windows::Devices::Enumeration::DeviceInformation;
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Win32::Devices::Bluetooth::{
    BluetoothFindFirstRadio, BluetoothFindRadioClose, BluetoothGetDeviceInfo, BluetoothIsConnectable,
    BluetoothSetServiceState,
    BLUETOOTH_ADDRESS, BLUETOOTH_ADDRESS_0, BLUETOOTH_DEVICE_INFO, BLUETOOTH_FIND_RADIO_PARAMS,
    BLUETOOTH_SERVICE_ENABLE, BLUETOOTH_SERVICE_DISABLE,
};
use windows::Win32::Foundation::{
    CloseHandle, GetLastError, ERROR_NOT_ALL_ASSIGNED, ERROR_SUCCESS, HANDLE, LPARAM, LUID, WPARAM,
};
use windows::Win32::NetworkManagement::WiFi::{
    dot11_BSS_type_any, wlan_connection_mode_profile, WlanCloseHandle, WlanConnect, WlanEnumInterfaces, WlanFreeMemory,
    WlanOpenHandle, WlanScan, WLAN_CONNECTION_PARAMETERS, WLAN_INTERFACE_INFO_LIST,
};
use windows::Win32::System::Power::{
    GetSystemPowerStatus, PowerSetActiveScheme, SetSuspendState, SYSTEM_POWER_STATUS,
};
use windows::Win32::Security::{
    AdjustTokenPrivileges, LookupPrivilegeValueW, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES,
    TOKEN_PRIVILEGES, TOKEN_QUERY, LUID_AND_ATTRIBUTES,
};
use windows::Win32::System::Shutdown::{
    ExitWindowsEx, LockWorkStation, EWX_FORCEIFHUNG, EWX_POWEROFF, EWX_REBOOT,
    SHTDN_REASON_FLAG_PLANNED, SHTDN_REASON_MAJOR_APPLICATION, SHTDN_REASON_MINOR_MAINTENANCE,
};
use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
use windows::Win32::UI::WindowsAndMessaging::{
    SendMessageW, HWND_BROADCAST, SC_MONITORPOWER, WM_SYSCOMMAND,
};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, RegType};
use winreg::{RegKey, RegValue};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ── Network ──────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct Network {
    connected: bool,
    wifi: bool,
    name: String,
    /// The Wi-Fi radio itself is switched on, even if no network is connected.
    enabled: bool,
}

/// Find a radio through the WinRT radio API (same API Windows Settings uses).
fn find_radio(kind: RadioKind) -> windows::core::Result<Option<Radio>> {
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let radios = Radio::GetRadiosAsync()?.join()?;
    let count = radios.Size()?;
    for i in 0..count {
        let radio = radios.GetAt(i)?;
        if radio.Kind()? == kind {
            return Ok(Some(radio));
        }
    }
    Ok(None)
}

fn radio_state(kind: RadioKind) -> Option<RadioState> {
    find_radio(kind).ok().flatten().and_then(|radio| radio.State().ok())
}

/// Switch a radio and wait briefly until Windows reports the new state.
fn set_radio(kind: RadioKind, on: bool) -> Result<bool, String> {
    let radio = find_radio(kind)
        .map_err(|e| format!("Could not access the radio: {e}"))?
        .ok_or("No matching radio found")?;
    let target = if on { RadioState::On } else { RadioState::Off };

    let access = radio
        .SetStateAsync(target)
        .and_then(|operation| operation.join())
        .map_err(|e| format!("Could not change the radio: {e}"))?;
    if access != RadioAccessStatus::Allowed {
        return Err(format!("Windows denied the radio change ({access:?})"));
    }

    // The request is queued, so the state can trail the returned access status.
    // Bluetooth radios in particular can take several seconds to come back.
    for _ in 0..60 {
        if radio.State().ok() == Some(target) {
            return Ok(true);
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    match radio.State() {
        Ok(state) if state == target => Ok(true),
        Ok(state) => Err(format!("The radio did not change state ({state:?})")),
        Err(e) => Err(format!("Could not read the radio state: {e}")),
    }
}

/// Wi-Fi status through `netsh`: no COM/WinRT, no admin, no extra memory.
/// The SSID line is the most locale-stable part of the output.
fn network_status() -> Network {
    // WinRT is the primary source, but its radio list can be briefly unavailable
    // after resume. `netsh` also prints the software radio state, so use it as a
    // fallback instead of showing the tile as Off while Wi-Fi is still on.
    let mut enabled = radio_state(RadioKind::WiFi).map(|state| state == RadioState::On);
    let out = Command::new("netsh")
        .args(["wlan", "show", "interfaces"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();

    if let Ok(out) = out {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            let line = line.trim();
            let lower = line.to_ascii_lowercase();
            if lower == "software on" {
                enabled = Some(true);
            } else if lower == "software off" {
                enabled = Some(false);
            }
            if let Some(rest) = line.strip_prefix("SSID") {
                if let Some((_, value)) = rest.split_once(':') {
                    let name = value.trim();
                    if !name.is_empty() {
                        return Network { connected: true, wifi: true, name: name.to_string(), enabled: enabled.unwrap_or(true) };
                    }
                }
            }
        }
    }

    Network { connected: false, wifi: false, name: String::new(), enabled: enabled.unwrap_or(false) }
}

#[tauri::command]
pub async fn network_get() -> Result<Network, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(network_status()))
        .await
        .map_err(|e| e.to_string())?
}

/// Toggle the whole Wi-Fi radio, like the Wi-Fi button in Windows quick settings.
#[tauri::command]
pub async fn wifi_set(on: bool) -> Result<Network, String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_radio(RadioKind::WiFi, on)?;
        // Read the real state instead of echoing the request: Windows can take a
        // moment, and the UI polls in the background.
        let mut status = network_status();
        if !on {
            status.connected = false;
            status.wifi = false;
            status.name.clear();
        }
        Ok(status)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct WifiNetwork {
    ssid: String,
    signal: u32,
    secured: bool,
    connected: bool,
    known: bool,
}

fn wifi_profiles() -> Vec<String> {
    let out = Command::new("netsh")
        .args(["wlan", "show", "profiles"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    let mut profiles = Vec::new();
    if let Ok(out) = out {
        let text = String::from_utf8_lossy(&out.stdout);
        for line in text.lines() {
            // Profile rows are indented and look like "    All User Profile : Name"
            // in every Windows language. Reading the value after the first colon
            // avoids depending on the localized label.
            if !(line.starts_with(' ') || line.starts_with('\t')) {
                continue;
            }
            let Some((_, value)) = line.split_once(':') else { continue };
            let value = value.trim();
            if !value.is_empty() && value != "<None>" {
                profiles.push(value.to_string());
            }
        }
    }
    profiles
}

/// Visible Wi-Fi networks for the notch's dropdown. Reading only; no admin.
#[tauri::command]
pub async fn wifi_networks() -> Result<Vec<WifiNetwork>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        wlan_scan();
        std::thread::sleep(Duration::from_millis(1200));
        let out = Command::new("netsh")
            .args(["wlan", "show", "networks", "mode=bssid"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout);
        let profiles = wifi_profiles();
        let current = network_status();

        let mut found: Vec<WifiNetwork> = Vec::new();
        let mut ssid: Option<String> = None;
        let mut secured = true;
        let mut signal = 0u32;

        let flush = |name: Option<String>, secured: bool, signal: u32, found: &mut Vec<WifiNetwork>| {
            let Some(name) = name else { return };
            if name.is_empty() || found.iter().any(|n| n.ssid == name) {
                return;
            }
            let connected = current.connected && current.name == name;
            let known = profiles.iter().any(|p| p.eq_ignore_ascii_case(&name));
            found.push(WifiNetwork { ssid: name, signal, secured, connected, known });
        };

        for line in text.lines() {
            let line = line.trim();
            if let Some(rest) = line.strip_prefix("SSID ") {
                flush(ssid.take(), secured, signal, &mut found);
                secured = true;
                signal = 0;
                ssid = rest.split_once(':').map(|(_, value)| value.trim().to_string());
            } else if ssid.is_some() {
                if let Some((_, value)) = line.split_once(':') {
                    let value = value.trim();
                    if line.starts_with("Authentication") {
                        secured = !value.eq_ignore_ascii_case("open");
                    } else if signal == 0 {
                        // The signal row is "Signal : 86%" in English and has the
                        // same "%" value in localized builds.
                        if let Some(percent) = value.strip_suffix('%') {
                            signal = percent.trim().parse().unwrap_or(0);
                        }
                    }
                }
            }
        }
        flush(ssid.take(), secured, signal, &mut found);

        found.sort_by(|a, b| {
            b.connected
                .cmp(&a.connected)
                .then_with(|| b.known.cmp(&a.known))
                .then_with(|| b.signal.cmp(&a.signal))
        });
        Ok(found)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Connect the first wireless interface using Windows' WLAN API. This is the
/// same path the taskbar uses and avoids `netsh` profile/quoting quirks.
fn wlan_connect(profile: &str) -> Result<(), String> {
    unsafe {
        let mut negotiated = 0u32;
        let mut client = HANDLE::default();
        let status = WlanOpenHandle(2, None, &mut negotiated, &mut client);
        if status != 0 {
            return Err(format!("wlan-open:{status}"));
        }
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        let status = WlanEnumInterfaces(client, None, &mut list);
        if status != 0 || list.is_null() {
            let _ = WlanCloseHandle(client, None);
            return Err(format!("wlan-interfaces:{status}"));
        }
        let count = (*list).dwNumberOfItems as usize;
        let interfaces = std::slice::from_raw_parts((*list).InterfaceInfo.as_ptr(), count);
        let Some(interface) = interfaces.first() else {
            WlanFreeMemory(list as *const _);
            let _ = WlanCloseHandle(client, None);
            return Err("wlan-no-interface".into());
        };
        let wide: Vec<u16> = profile.encode_utf16().chain(Some(0)).collect();
        let params = WLAN_CONNECTION_PARAMETERS {
            wlanConnectionMode: wlan_connection_mode_profile,
            strProfile: PCWSTR(wide.as_ptr()),
            pDot11Ssid: std::ptr::null_mut(),
            pDesiredBssidList: std::ptr::null_mut(),
            dot11BssType: dot11_BSS_type_any,
            dwFlags: 0,
        };
        let status = WlanConnect(client, &interface.InterfaceGuid, &params, None);
        WlanFreeMemory(list as *const _);
        let _ = WlanCloseHandle(client, None);
        if status != 0 {
            return Err(format!("wlan-connect:{status}"));
        }
    }
    Ok(())
}

/// Connect to a visible network that already has a Windows profile.
/// New networks use the native password prompt through `ms-availablenetworks:`.
#[tauri::command]
pub async fn wifi_connect(ssid: String) -> Result<Network, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let profile = wifi_profiles()
            .into_iter()
            .find(|p| p.eq_ignore_ascii_case(&ssid))
            .ok_or("This network is not saved yet")?;

        if wlan_connect(&profile).is_err() {
            let status = Command::new("netsh")
                .args([
                    "wlan",
                    "connect",
                    &format!("name={profile}"),
                    &format!("ssid={ssid}"),
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            if !status.status.success() {
                return Err(String::from_utf8_lossy(&status.stdout).trim().to_string());
            }
        }

        for _ in 0..20 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let current = network_status();
            if current.connected && current.name == ssid {
                return Ok(current);
            }
        }
        Err("Could not connect to this network".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ── Bluetooth ────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct Bluetooth {
    available: bool,
    on: bool,
}

/// WinRT's radio list can fail right after resume; the Win32 API still sees the
/// radio and reports whether it is connectable (on).
fn bluetooth_radio_on() -> Option<bool> {
    let params = BLUETOOTH_FIND_RADIO_PARAMS {
        dwSize: std::mem::size_of::<BLUETOOTH_FIND_RADIO_PARAMS>() as u32,
    };
    let mut radio = HANDLE::default();
    let find = unsafe { BluetoothFindFirstRadio(&params, &mut radio) }.ok()?;
    let on = unsafe { BluetoothIsConnectable(Some(radio)) }.as_bool();
    let _ = unsafe { BluetoothFindRadioClose(find) };
    let _ = unsafe { CloseHandle(radio) };
    Some(on)
}

fn bluetooth_state() -> Bluetooth {
    match radio_state(RadioKind::Bluetooth) {
        Some(state) => Bluetooth { available: true, on: state == RadioState::On },
        None => match bluetooth_radio_on() {
            Some(on) => Bluetooth { available: true, on },
            None => Bluetooth { available: false, on: false },
        },
    }
}

#[tauri::command]
pub async fn bluetooth_get() -> Result<Bluetooth, String> {
    tauri::async_runtime::spawn_blocking(|| Ok(bluetooth_state()))
        .await
        .map_err(|e| e.to_string())?
}

/// Toggle the Bluetooth radio, like the Bluetooth button in Windows quick settings.
#[tauri::command]
pub async fn bluetooth_set(on: bool) -> Result<Bluetooth, String> {
    tauri::async_runtime::spawn_blocking(move || {
        set_radio(RadioKind::Bluetooth, on)?;
        let state = bluetooth_state();
        if state.available {
            Ok(state)
        } else {
            Err("Bluetooth radio disappeared while switching".into())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct BluetoothPeer {
    name: String,
    address: u64,
    connected: bool,
}

const A2DP_SINK: GUID = GUID::from_u128(0x0000110b_0000_1000_8000_00805f9b34fb);
const HANDSFREE: GUID = GUID::from_u128(0x0000111e_0000_1000_8000_00805f9b34fb);

/// Ask Windows for a fresh full scan. `netsh wlan show networks` can otherwise
/// show only the network the adapter is currently parked on; the WLAN API scan
/// makes the full visible list available to the next query.
fn wlan_scan() {
    unsafe {
        let mut negotiated = 0u32;
        let mut client = HANDLE::default();
        if WlanOpenHandle(2, None, &mut negotiated, &mut client) != 0 {
            return;
        }
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        if WlanEnumInterfaces(client, None, &mut list) == 0 && !list.is_null() {
            let count = (*list).dwNumberOfItems as usize;
            let interfaces = std::slice::from_raw_parts((*list).InterfaceInfo.as_ptr(), count);
            if let Some(interface) = interfaces.first() {
                let _ = WlanScan(client, &interface.InterfaceGuid, None, None, None);
            }
            WlanFreeMemory(list as *const _);
        }
        let _ = WlanCloseHandle(client, None);
    }
}

/// Paired Bluetooth devices for the notch dropdown.
#[tauri::command]
pub async fn bluetooth_devices() -> Result<Vec<BluetoothPeer>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        let selector = BluetoothDevice::GetDeviceSelectorFromPairingState(true).map_err(|e| e.to_string())?;
        let devices = DeviceInformation::FindAllAsyncAqsFilter(&selector)
            .map_err(|e| e.to_string())?
            .join()
            .map_err(|e| e.to_string())?;
        let count = devices.Size().map_err(|e| e.to_string())?;
        let mut list: Vec<BluetoothPeer> = Vec::new();
        for i in 0..count {
            let Ok(info) = devices.GetAt(i) else { continue };
            let name = info.Name().map(|n| n.to_string()).unwrap_or_default();
            if name.is_empty() {
                continue;
            }
            let Ok(id) = info.Id() else { continue };
            let Ok(device) = BluetoothDevice::FromIdAsync(&id).and_then(|op| op.join()) else { continue };
            let Ok(address) = device.BluetoothAddress() else { continue };
            if list.iter().any(|p| p.address == address) {
                continue;
            }
            let connected = device.ConnectionStatus().map(|s| s == BluetoothConnectionStatus::Connected).unwrap_or(false);
            list.push(BluetoothPeer { name, address, connected });
        }
        list.sort_by(|a, b| b.connected.cmp(&a.connected).then_with(|| a.name.cmp(&b.name)));
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Best effort: wake a paired classic Bluetooth device by enabling its audio
/// services. Windows has no public "connect paired audio device" API, so this
/// may need to cycle the service once when the device is asleep.
#[tauri::command]
pub async fn bluetooth_connect(address: u64) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || connect_bluetooth(address))
        .await
        .map_err(|e| e.to_string())?
}

fn connect_bluetooth(address: u64) -> Result<bool, String> {
    let params = BLUETOOTH_FIND_RADIO_PARAMS { dwSize: std::mem::size_of::<BLUETOOTH_FIND_RADIO_PARAMS>() as u32 };
    let mut radio = HANDLE::default();
    let find = unsafe { BluetoothFindFirstRadio(&params, &mut radio) }.map_err(|e| e.to_string())?;

    let result = (|| -> Result<bool, String> {
        let mut info = BLUETOOTH_DEVICE_INFO {
            dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32,
            Address: BLUETOOTH_ADDRESS { Anonymous: BLUETOOTH_ADDRESS_0 { ullLong: address } },
            ..Default::default()
        };
        let code = unsafe { BluetoothGetDeviceInfo(Some(radio), &mut info) };
        if code != 0 {
            return Err(format!("Bluetooth device lookup failed ({code})"));
        }

        // Always prefer the high-quality A2DP media profile. Enabling HFP makes
        // Windows select the mono communications/headset link, which is what
        // makes Bluetooth audio sound like a screen-recording call.
        unsafe {
            BluetoothSetServiceState(Some(radio), &info, &A2DP_SINK, BLUETOOTH_SERVICE_ENABLE);
        }
        let _ = unsafe {
            BluetoothSetServiceState(Some(radio), &info, &HANDSFREE, BLUETOOTH_SERVICE_DISABLE)
        };

        if info.fConnected.as_bool() {
            return Ok(true);
        }

        for _ in 0..10 {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let code = unsafe { BluetoothGetDeviceInfo(Some(radio), &mut info) };
            if code == 0 && info.fConnected.as_bool() {
                return Ok(true);
            }
        }

        // Some devices keep the service enabled while asleep, so a disable/enable
        // cycle is the only way to wake the audio link. Cycle A2DP only: HFP must
        // stay off so Windows cannot fall back to the low-quality call profile.
        unsafe {
            BluetoothSetServiceState(Some(radio), &info, &A2DP_SINK, BLUETOOTH_SERVICE_DISABLE);
        }
        std::thread::sleep(std::time::Duration::from_millis(350));
        unsafe {
            BluetoothSetServiceState(Some(radio), &info, &A2DP_SINK, BLUETOOTH_SERVICE_ENABLE);
        }
        for _ in 0..20 {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let code = unsafe { BluetoothGetDeviceInfo(Some(radio), &mut info) };
            if code == 0 && info.fConnected.as_bool() {
                return Ok(true);
            }
        }
        Ok(false)
    })();

    let _ = unsafe { BluetoothFindRadioClose(find) };
    let _ = unsafe { CloseHandle(radio) };
    result
}

// ── Energy: the Windows power mode overlay (Energy Saver Standard) ───────────

const EFFICIENCY: GUID = GUID::from_u128(0x961cc777_2547_4f9d_8174_7d86181b8a7a);
const BALANCED: GUID = GUID::from_u128(0);
const PERFORMANCE: GUID = GUID::from_u128(0xded574b5_45a0_4f42_8737_46345c09c238);
const BALANCED_PLAN: GUID = GUID::from_u128(0x381b4222_f694_41f0_9685_ff5bb260df2e);

#[link(name = "powrprof", kind = "raw-dylib")]
extern "system" {
    fn PowerGetEffectiveOverlayScheme(effective: *mut GUID) -> u32;
    fn PowerSetActiveOverlayScheme(overlay: *const GUID) -> u32;
    fn PowerGetActualOverlayScheme(actual: *mut GUID) -> u32;
    // The modern power-mode API used by Windows Settings (Windows 11 22H2+).
    // Unlike the overlay calls above it reads/writes the *user configured* mode
    // for the current power source, which is what the Power tile controls.
    fn PowerGetUserConfiguredACPowerMode(mode: *mut GUID) -> u32;
    fn PowerGetUserConfiguredDCPowerMode(mode: *mut GUID) -> u32;
    fn PowerSetUserConfiguredACPowerMode(mode: *const GUID) -> u32;
    fn PowerSetUserConfiguredDCPowerMode(mode: *const GUID) -> u32;
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Energy {
    saver: bool,
    /// "saver" | "balanced" | "max" | "custom"
    scheme: &'static str,
    /// AC adapter connected. Max and Custom are only available while plugged in.
    plugged: bool,
    /// Windows Battery Saver is on; Windows will not honor Max/Custom.
    battery_saver: bool,
    /// The fourth, purple Custom mode (a WinZal power plan) is available.
    custom: bool,
    /// Windows Energy Saver (or Battery Saver) is forcing Best power efficiency
    /// even though another mode is selected. The tile still shows the selected
    /// mode, this flag lets the UI explain why performance does not change.
    overridden: bool,
}

fn effective_overlay() -> Result<GUID, String> {
    let mut guid = GUID::from_u128(0);
    let ret = unsafe { PowerGetEffectiveOverlayScheme(&mut guid) };
    if ret != 0 {
        return Err(format!("Could not read the power mode ({ret})"));
    }
    Ok(guid)
}

fn set_overlay(overlay: &GUID) -> Result<(), String> {
    let ret = unsafe { PowerSetActiveOverlayScheme(overlay) };
    if ret != 0 {
        return Err(format!("Could not change the power mode ({ret})"));
    }
    Ok(())
}

/// The mode the user selected with the Windows power-mode control, for the
/// power source that is active right now.
///
/// This is deliberately *not* `PowerGetEffectiveOverlayScheme`: Windows Energy
/// Saver overrides the effective mode with Best power efficiency, so reading
/// the effective overlay made the tile look stuck on Saver while the user's
/// choice (and every click) changed the actual/user-configured mode underneath.
fn selected_overlay() -> Result<GUID, String> {
    let mut guid = GUID::from_u128(0);
    let ret = unsafe {
        if ac_connected() {
            PowerGetUserConfiguredACPowerMode(&mut guid)
        } else {
            PowerGetUserConfiguredDCPowerMode(&mut guid)
        }
    };
    if ret == 0 {
        return Ok(guid);
    }
    // Older Windows builds without the user-configured API: the actual overlay
    // is the closest equivalent.
    let ret = unsafe { PowerGetActualOverlayScheme(&mut guid) };
    if ret != 0 {
        return Err(format!("Could not read the power mode ({ret})"));
    }
    Ok(guid)
}

/// Sets the user-configured power mode for the active power source, the same
/// call Windows Settings makes. Falls back to the legacy overlay API if the
/// user-configured one is unavailable.
fn set_selected_overlay(overlay: &GUID) -> Result<(), String> {
    let ret = unsafe {
        if ac_connected() {
            PowerSetUserConfiguredACPowerMode(overlay)
        } else {
            PowerSetUserConfiguredDCPowerMode(overlay)
        }
    };
    if ret == 0 {
        return Ok(());
    }
    set_overlay(overlay)
}

fn overlay_name(guid: &GUID) -> &'static str {
    if *guid == EFFICIENCY {
        "saver"
    } else if *guid == PERFORMANCE {
        "max"
    } else if *guid == BALANCED {
        "balanced"
    } else {
        "max"
    }
}

fn ac_connected() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    let _ = unsafe { GetSystemPowerStatus(&mut status) };
    // 0 = battery, 1 = AC, 255 = unknown (treat as plugged so no mode disappears).
    status.ACLineStatus != 0
}

/// Windows Battery Saver (the leaf icon) overrides the performance overlay.
fn battery_saver() -> bool {
    let mut status = SYSTEM_POWER_STATUS::default();
    let _ = unsafe { GetSystemPowerStatus(&mut status) };
    status.SystemStatusFlag == 1
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryStatus {
    percent: u32,
    charging: bool,
    plugged: bool,
    present: bool,
    /// Windows Battery Saver (the leaf icon / power slider).
    saver: bool,
}

#[tauri::command]
pub fn battery_status() -> BatteryStatus {
    let mut status = SYSTEM_POWER_STATUS::default();
    let _ = unsafe { GetSystemPowerStatus(&mut status) };
    let present = status.BatteryFlag != 128 && status.BatteryLifePercent != 255;
    let percent = if present { status.BatteryLifePercent as u32 } else { 0 };
    let plugged = status.ACLineStatus == 1;
    // Trust the OS charging flag alone. The old "plugged in and below 100 %"
    // fallback lit the bolt forever on laptops with a charge limit (Lenovo
    // conservation mode), so a plugged-in battery looked like it was charging.
    let charging = present && (status.BatteryFlag & 8) != 0;
    let saver = status.SystemStatusFlag == 1;
    BatteryStatus { percent, charging, plugged, present, saver }
}

fn activate_plan(plan: &GUID) -> Result<(), String> {
    let error = unsafe { PowerSetActiveScheme(None, Some(plan)) };
    if error == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("Could not activate the power plan ({})", error.0))
    }
}

fn energy_status() -> Result<Energy, String> {
    let selected = selected_overlay()?;
    let effective = effective_overlay().unwrap_or(selected);
    let plugged = ac_connected();
    let mode = crate::fps::lenovo_mode();
    let cooling = crate::fps::lenovo_fan_cooling();
    let custom = crate::fps::lenovo_custom_active()
        || mode == Some(255)
        || (mode == Some(3) && cooling == Some(1));
    let mut scheme = if custom {
        "custom"
    } else {
        // The user-configured mode is what the tile controls. Lenovo's thermal
        // mode can lag behind after a restart (helper not started yet); using
        // it here made Balanced show as Max until the helper came back.
        overlay_name(&selected)
    };
    if !plugged && scheme == "custom" {
        scheme = "balanced";
    }
    // Windows Energy Saver (the modern Battery Saver) overrides the selected
    // mode with Best power efficiency. The chosen mode is still reported so
    // clicks move the tile; `overridden` says Windows is running Saver anyway.
    let overridden = overlay_name(&effective) == "saver" && scheme != "saver";
    Ok(Energy {
        saver: scheme == "saver",
        scheme,
        plugged,
        battery_saver: battery_saver(),
        custom: true,
        overridden,
    })
}

/// Keep the promise of only two modes on battery: if Lenovo's custom thermal
/// mode is active when the charger disappears, glide back to Balanced.
///
/// Not started automatically: WinZal must never change the power mode on its
/// own. Reserved for an explicit opt-in.
#[allow(dead_code)]
pub fn spawn_energy_watch() {
    std::thread::spawn(|| {
        let mut battery_reads = 0u8;
        loop {
            std::thread::sleep(Duration::from_secs(2));
            if ac_connected() {
                battery_reads = 0;
                continue;
            }
            battery_reads = battery_reads.saturating_add(1);
            if battery_reads == 2 {
                let custom = crate::fps::lenovo_custom_active()
                    || crate::fps::lenovo_mode() == Some(255)
                    || (crate::fps::lenovo_mode() == Some(3) && crate::fps::lenovo_fan_cooling() == Some(1));
                if custom {
                    let _ = set_selected_overlay(&BALANCED);
                    if crate::fps::helper_ready() {
                        let _ = crate::fps::lenovo_set_mode(2);
                    }
                }
            }
        }
    });
}

#[tauri::command]
pub fn energy_get() -> Result<Energy, String> {
    energy_status()
}

/// Set a power mode. Saver/Balanced/Max use the Windows overlay plus Lenovo's
/// fan mode. Custom is Lenovo's own fourth thermal mode on the Balanced plan.
#[tauri::command]
pub async fn energy_set(mode: String, app: tauri::AppHandle) -> Result<Energy, String> {
    let requested = mode.clone();
    let result = tauri::async_runtime::spawn_blocking(move || apply_energy(&mode)).await.map_err(|error| error.to_string())??;
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = std::fs::write(dir.join("power-mode"), requested);
    }
    Ok(result)
}

/// Re-apply the last chosen power mode after a restart. Custom needs the
/// task-only helper (never a surprise UAC prompt at login); the Windows overlay
/// modes can be restored without it.
///
/// Not called at launch: the laptop/Windows owns the restore, and WinZal must
/// not fight a mode chosen outside the app.
#[allow(dead_code)]
pub fn restore_power(app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let Ok(dir) = app.path().app_data_dir() else { return };
        let path = dir.join("power-mode");
        let stored = std::fs::read_to_string(&path).unwrap_or_default();
        let mode = stored.trim().to_string();
        if mode.is_empty() {
            return;
        }
        // If the user picks another mode while the restore is waiting (or
        // retrying), that pick wins. The startup restore must never fight the
        // Power tile.
        let changed = || {
            std::fs::read_to_string(&path)
                .map(|now| now.trim() != mode)
                .unwrap_or(false)
        };
        // The power service can still be waking up right after logon or an
        // update relaunch; retry instead of silently leaving the old mode.
        std::thread::sleep(Duration::from_secs(2));
        if changed() {
            return;
        }
        if mode == "custom" {
            let _ = crate::fps::start_helper_task_only();
            let deadline = Instant::now() + Duration::from_secs(15);
            while !crate::fps::helper_ready() && Instant::now() < deadline {
                if changed() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(300));
            }
            if changed() {
                return;
            }
            if !crate::fps::helper_ready() {
                // No helper: leave the machine on Balanced instead of a stale mode.
                let _ = activate_plan(&BALANCED_PLAN);
                let _ = set_selected_overlay(&BALANCED);
                return;
            }
            let _ = activate_plan(&BALANCED_PLAN);
            let _ = set_selected_overlay(&BALANCED);
            let _ = crate::fps::lenovo_set_mode(255);
            return;
        }
        // Saver/Balanced/Max only need the Windows overlay, so restore them even
        // when the elevated helper is not running. Retry because the first call
        // right after logon can race the power service.
        for attempt in 0..3 {
            if changed() {
                return;
            }
            let desired = if mode == "high" { "max" } else { mode.as_str() };
            if let Ok(energy) = apply_energy(&mode) {
                if energy.scheme == desired {
                    return;
                }
            }
            std::thread::sleep(Duration::from_secs(2 + attempt));
        }
        if changed() {
            return;
        }
        let _ = activate_plan(&BALANCED_PLAN);
        let _ = set_selected_overlay(&BALANCED);
    });
}

fn apply_energy(mode: &str) -> Result<Energy, String> {
    let mode = if mode == "high" { "max" } else { mode };
    let plugged = ac_connected();
    if matches!(mode, "max" | "custom") && battery_saver() {
        return Err("battery-saver".into());
    }
    if !plugged && matches!(mode, "max" | "custom") {
        return Err("plugged".into());
    }

    if mode == "custom" {
        if !crate::fps::ensure_helper_for_power() || !crate::fps::helper_ready() {
            return Err("helper".into());
        }
        // Custom is Lenovo's own thermal mode. Keep Windows on its stable
        // Balanced plan; the old custom power plan was reset by Windows.
        // A locked/unavailable OEM plan must not block the overlay/thermal mode.
        let _ = activate_plan(&BALANCED_PLAN);
        set_selected_overlay(&BALANCED)?;
        crate::fps::lenovo_set_mode(255).map_err(|_| "lenovo".to_string())?;
        return energy_status();
    }

    let overlay = match mode {
        "saver" => EFFICIENCY,
        "balanced" => BALANCED,
        "max" => PERFORMANCE,
        other => return Err(format!("Unknown power mode: {other}")),
    };
    // Some Lenovo/OEM states lock the active plan while a game is running.
    // The power-mode switch alone still changes the Windows power mode, so do
    // not abort the whole operation just because the plan activation was refused.
    let _ = activate_plan(&BALANCED_PLAN);
    // Use the same user-configured API Windows Settings uses. The legacy
    // PowerSetActiveOverlayScheme call updated the "actual" overlay but left
    // the user-configured mode (and, under Energy Saver, the visible state)
    // behind, which is why the tile looked dead.
    set_selected_overlay(&overlay)?;

    let thermal = match mode {
        "saver" => 1,
        "balanced" => 2,
        "max" => 3,
        _ => 0,
    };
    if thermal != 0 && crate::fps::helper_ready() {
        let _ = crate::fps::lenovo_set_mode(thermal);
    }

    energy_status()
}

// ── Glim: the actual Windows Night Light ─────────────────────────────────────

const NIGHT_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";

#[derive(Serialize)]
pub struct Glim {
    supported: bool,
    on: bool,
}

fn night_light() -> Result<(RegKey, Vec<u8>), String> {
    let key = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(NIGHT_KEY, KEY_READ | KEY_WRITE)
        .map_err(|e| e.to_string())?;
    let data = key.get_raw_value("Data").map_err(|e| e.to_string())?.bytes;
    Ok((key, data))
}

fn night_on(data: &[u8]) -> bool {
    data.len() > 18 && data[18] == 0x15
}

fn glim_status() -> Glim {
    match night_light() {
        Ok((_, data)) => Glim { supported: true, on: night_on(&data) },
        Err(_) => Glim { supported: false, on: false },
    }
}

#[tauri::command]
pub fn glim_get() -> Glim {
    glim_status()
}

#[tauri::command]
pub fn glim_set(on: bool) -> Result<Glim, String> {
    let (key, data) = night_light()?;
    let currently = night_on(&data);

    if currently != on {
        let mut next = vec![0u8; if currently { 41 } else { 43 }];

        if currently {
            let head = data.len().min(22);
            next[..head].copy_from_slice(&data[..head]);
            let tail = data.len().saturating_sub(25).min(18);
            if tail > 0 {
                next[23..23 + tail].copy_from_slice(&data[25..25 + tail]);
            }
            next[18] = 0x13;
        } else {
            let head = data.len().min(22);
            next[..head].copy_from_slice(&data[..head]);
            let tail = data.len().saturating_sub(23).min(18);
            if tail > 0 {
                next[25..25 + tail].copy_from_slice(&data[23..23 + tail]);
            }
            next[18] = 0x15;
            next[23] = 0x10;
            next[24] = 0x00;
        }

        // CloudStore's timestamp bytes: bump the first byte that isn't 0xff.
        for i in 10..15 {
            if next[i] != 0xff {
                next[i] = next[i].wrapping_add(1);
                break;
            }
        }

        key.set_raw_value("Data", &RegValue { bytes: next, vtype: RegType::REG_BINARY })
            .map_err(|e| e.to_string())?;
    }

    Ok(glim_status())
}

// ── Power actions ────────────────────────────────────────────────────────────

#[tauri::command]
pub fn power_action(action: String) -> Result<(), String> {
    match action.as_str() {
        "lock" => unsafe { LockWorkStation().map_err(|e| e.message()) },
        "sleep" => {
            if unsafe { SetSuspendState(false, false, false) } {
                Ok(())
            } else {
                Err("Could not suspend the PC".into())
            }
        }
        "screen-off" => {
            unsafe {
                SendMessageW(
                    HWND_BROADCAST,
                    WM_SYSCOMMAND,
                    Some(WPARAM(SC_MONITORPOWER as usize)),
                    Some(LPARAM(2)),
                );
            }
            Ok(())
        }
        // Direct Win32 instead of spawning shutdown.exe: the child-process path
        // depends on resolving the executable and gave no usable error when it
        // failed, which is why Restart and Shut down silently did nothing while
        // Lock (a direct call) kept working.
        "restart" => power_off(true),
        "shutdown" => power_off(false),
        _ => Err("Unknown power action".into()),
    }
}


/// Reboot or power off the machine, then report exactly what Windows said.
///
/// `ExitWindowsEx` needs SE_SHUTDOWN_NAME enabled on our token first; without
/// it the call returns ERROR_PRIVILEGE_NOT_HELD and nothing happens, which is
/// indistinguishable from "the button does nothing".
fn power_off(reboot: bool) -> Result<(), String> {
    unsafe {
        enable_shutdown_privilege()?;
        let flags = if reboot { EWX_REBOOT | EWX_FORCEIFHUNG } else { EWX_POWEROFF | EWX_FORCEIFHUNG };
        let reason =
            SHTDN_REASON_MAJOR_APPLICATION | SHTDN_REASON_MINOR_MAINTENANCE | SHTDN_REASON_FLAG_PLANNED;
        if ExitWindowsEx(flags, reason).is_ok() {
            return Ok(());
        }
        let code = GetLastError().0;
        Err(match code {
            1314 => "Windows blocked this action (privilege not held).".into(),
            1115 => "A system shutdown is already in progress.".into(),
            740 => "Windows requires elevation for this action.".into(),
            other => format!("Windows refused the request (error {other})."),
        })
    }
}

/// Enables SE_SHUTDOWN_NAME on the current process token. Idempotent.
unsafe fn enable_shutdown_privilege() -> Result<(), String> {
    let mut token = HANDLE::default();
    OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token)
        .map_err(|e| format!("Could not open process token: {}", e.message()))?;

    let mut luid = LUID::default();
    LookupPrivilegeValueW(None, w!("SeShutdownPrivilege"), &mut luid)
        .map_err(|e| format!("Could not look up shutdown privilege: {}", e.message()))?;

    let mut state = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES { Luid: luid, Attributes: SE_PRIVILEGE_ENABLED }],
    };
    // AdjustTokenPrivileges reports success even when the privilege was not
    // actually granted: the real outcome is GetLastError() == ERROR_NOT_ASSIGNED
    // (1300). Ignoring that is why the button used to fail with no message.
    AdjustTokenPrivileges(token, false, Some(&mut state), 0, None, None)
        .map_err(|e| format!("Could not enable shutdown privilege: {}", e.message()))?;
    let err = GetLastError().0;
    let _ = CloseHandle(token);
    if err == 1300 || err == ERROR_NOT_ALL_ASSIGNED.0 {
        return Err("Windows did not grant the shutdown privilege.".into());
    }
    Ok(())
}

// ── URI opener (whitelisted) ─────────────────────────────────────────────────

const ALLOWED_URIS: &[&str] = &[
    "ms-availablenetworks:",
    "ms-settings:network-wifi",
    "ms-settings:bluetooth",
    "ms-settings:batterysaver",
    "ms-settings:nightlight",
    "https://github.com/Bipin223",
    "https://github.com/Bipin223/WinZal",
    "https://bipin-rijal.vercel.app",
];

#[tauri::command]
pub fn open_uri(uri: String) -> Result<(), String> {
    if !ALLOWED_URIS.contains(&uri.as_str()) {
        return Err("URI is not allowed".into());
    }
    Command::new("cmd")
        .args(["/C", "start", "", uri.as_str()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
