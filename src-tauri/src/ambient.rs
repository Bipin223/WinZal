//! Ambient laptop controls: Wi-Fi status, Bluetooth radio, power mode,
//! Windows Night Light ("Glim"), quick power actions and a tiny URI opener.

use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::Manager;
use windows::core::{GUID, PCWSTR};
use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice};
use windows::Devices::Enumeration::DeviceInformation;
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Win32::Devices::Bluetooth::{
    BluetoothFindFirstRadio, BluetoothFindRadioClose, BluetoothGetDeviceInfo, BluetoothIsConnectable,
    BluetoothSetServiceState,
    BLUETOOTH_ADDRESS, BLUETOOTH_ADDRESS_0, BLUETOOTH_DEVICE_INFO, BLUETOOTH_FIND_RADIO_PARAMS,
    BLUETOOTH_SERVICE_ENABLE, BLUETOOTH_SERVICE_DISABLE,
};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS, HANDLE, LPARAM, WPARAM};
use windows::Win32::NetworkManagement::WiFi::{
    dot11_BSS_type_any, wlan_connection_mode_profile, wlan_interface_state_connected,
    wlan_intf_opcode_current_connection, WlanCloseHandle, WlanConnect, WlanDeleteProfile,
    WlanEnumInterfaces, WlanFreeMemory, WlanGetAvailableNetworkList, WlanGetProfileList,
    WlanOpenHandle, WlanQueryInterface, WlanScan, WlanSetProfile, DOT11_AUTH_ALGO_80211_OPEN,
    DOT11_AUTH_ALGO_80211_SHARED_KEY, DOT11_AUTH_ALGO_RSNA, DOT11_AUTH_ALGO_RSNA_PSK,
    DOT11_AUTH_ALGO_WPA, DOT11_AUTH_ALGO_WPA3,
    DOT11_AUTH_ALGO_WPA3_ENT_192, DOT11_AUTH_ALGO_WPA3_SAE, DOT11_AUTH_ALGO_WPA_PSK,
    DOT11_AUTH_ALGORITHM, WLAN_AVAILABLE_NETWORK_CONNECTED, WLAN_AVAILABLE_NETWORK_HAS_PROFILE,
    WLAN_AVAILABLE_NETWORK_LIST, WLAN_CONNECTION_ATTRIBUTES, WLAN_CONNECTION_PARAMETERS,
    WLAN_INTERFACE_INFO_LIST, WLAN_PROFILE_INFO_LIST,
};
use windows::Win32::System::Power::{
    GetSystemPowerStatus, PowerSetActiveScheme, SetSuspendState, SYSTEM_POWER_STATUS,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
use windows::Win32::UI::WindowsAndMessaging::{
    SendMessageW, HWND_BROADCAST, SC_MONITORPOWER, WM_SYSCOMMAND,
};
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, RegType};
use winreg::{RegKey, RegValue};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// â”€â”€ Network â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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

/// Wi-Fi status via native WinRT radio + WLAN API (no `netsh` subprocess).
fn network_status() -> Network {
    let enabled = radio_state(RadioKind::WiFi).map(|state| state == RadioState::On);
    if let Ok((client, guid)) = unsafe { wlan_open_first() } {
        let ssid = wlan_connected_ssid(client, &guid);
        let _ = unsafe { WlanCloseHandle(client, None) };
        if let Some(name) = ssid {
            return Network { connected: true, wifi: true, name, enabled: enabled.unwrap_or(true) };
        }
        return Network { connected: false, wifi: false, name: String::new(), enabled: enabled.unwrap_or(true) };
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
#[serde(rename_all = "camelCase")]
pub struct WifiNetwork {
    ssid: String,
    signal: u32,
    secured: bool,
    connected: bool,
    known: bool,
    /// Human-readable auth type: "Open", "WPA2", "WPA3", "WPA", "Enterprise", "WEP", "Secured".
    auth: String,
    /// True for Enterprise (802.1X) or WEP networks that should fall back to Windows' panel.
    enterprise: bool,
}

fn auth_info(algo: DOT11_AUTH_ALGORITHM, security_enabled: bool) -> (bool, &'static str, bool) {
    if !security_enabled || algo == DOT11_AUTH_ALGO_80211_OPEN {
        return (false, "Open", false);
    }
    if algo == DOT11_AUTH_ALGO_WPA3_SAE {
        (true, "WPA3", false)
    } else if algo == DOT11_AUTH_ALGO_RSNA_PSK {
        (true, "WPA2", false)
    } else if algo == DOT11_AUTH_ALGO_WPA_PSK {
        (true, "WPA", false)
    } else if algo == DOT11_AUTH_ALGO_RSNA
        || algo == DOT11_AUTH_ALGO_WPA
        || algo == DOT11_AUTH_ALGO_WPA3
        || algo.0 == 11
        || algo == DOT11_AUTH_ALGO_WPA3_ENT_192
    {
        (true, "Enterprise", true)
    } else if algo == DOT11_AUTH_ALGO_80211_SHARED_KEY {
        (true, "WEP", true)
    } else {
        (true, "Secured", false)
    }
}

fn wide_buf_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

/// Open the WLAN client handle and return the first wireless interface GUID.
unsafe fn wlan_open_first() -> Result<(HANDLE, GUID), String> {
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
    let guid = interfaces.first().map(|i| i.InterfaceGuid);
    WlanFreeMemory(list as *const _);
    match guid {
        Some(g) => Ok((client, g)),
        None => {
            let _ = WlanCloseHandle(client, None);
            Err("wlan-no-interface".into())
        }
    }
}

/// Saved Windows WLAN profiles via native `WlanGetProfileList` (no `netsh` parsing).
fn wifi_profiles_native(client: HANDLE, guid: &GUID) -> Vec<String> {
    unsafe {
        let mut list: *mut WLAN_PROFILE_INFO_LIST = std::ptr::null_mut();
        if WlanGetProfileList(client, guid, None, &mut list) != 0 || list.is_null() {
            return Vec::new();
        }
        let count = (*list).dwNumberOfItems as usize;
        let entries = std::slice::from_raw_parts((*list).ProfileInfo.as_ptr(), count);
        let profiles = entries
            .iter()
            .map(|p| wide_buf_to_string(&p.strProfileName))
            .filter(|s| !s.is_empty())
            .collect();
        WlanFreeMemory(list as *const _);
        profiles
    }
}

/// Currently connected SSID via native `WlanQueryInterface`.
fn wlan_connected_ssid(client: HANDLE, guid: &GUID) -> Option<String> {
    unsafe {
        let mut size = 0u32;
        let mut data: *mut std::ffi::c_void = std::ptr::null_mut();
        let status = WlanQueryInterface(
            client,
            guid,
            wlan_intf_opcode_current_connection,
            None,
            &mut size,
            &mut data,
            None,
        );
        if status != 0 || data.is_null() {
            return None;
        }
        let attrs = &*(data as *const WLAN_CONNECTION_ATTRIBUTES);
        let result = if attrs.isState == wlan_interface_state_connected {
            let ssid = &attrs.wlanAssociationAttributes.dot11Ssid;
            let len = (ssid.uSSIDLength as usize).min(ssid.ucSSID.len());
            let name = String::from_utf8_lossy(&ssid.ucSSID[..len]).trim().to_string();
            (!name.is_empty()).then_some(name)
        } else {
            None
        };
        WlanFreeMemory(data as *const _);
        result
    }
}

/// Visible Wi-Fi networks via the native Windows WLAN API (accurate security,
/// profile status, connected state, signal strength and auth type).
#[tauri::command]
pub async fn wifi_networks(rescan: Option<bool>) -> Result<Vec<WifiNetwork>, String> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        let (client, guid) = wlan_open_first()?;
        if rescan.unwrap_or(true) {
            let _ = WlanScan(client, &guid, None, None, None);
            std::thread::sleep(Duration::from_millis(450));
        }

        let profiles = wifi_profiles_native(client, &guid);
        let connected_ssid = wlan_connected_ssid(client, &guid);

        let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
        let status = WlanGetAvailableNetworkList(client, &guid, 0, None, &mut list);
        if status != 0 || list.is_null() {
            let _ = WlanCloseHandle(client, None);
            return Err(format!("wlan-list:{status}"));
        }

        let count = (*list).dwNumberOfItems as usize;
        let entries = std::slice::from_raw_parts((*list).Network.as_ptr(), count);
        let mut found: Vec<WifiNetwork> = Vec::new();

        for net in entries {
            let ssid_len = (net.dot11Ssid.uSSIDLength as usize).min(net.dot11Ssid.ucSSID.len());
            if ssid_len == 0 {
                continue;
            }
            let ssid = String::from_utf8_lossy(&net.dot11Ssid.ucSSID[..ssid_len]).to_string();
            if ssid.trim().is_empty() {
                continue;
            }
            let (secured, auth, enterprise) = auth_info(net.dot11DefaultAuthAlgorithm, net.bSecurityEnabled.as_bool());
            let signal = net.wlanSignalQuality.min(100);
            let flags = net.dwFlags;
            let connected = (flags & WLAN_AVAILABLE_NETWORK_CONNECTED) != 0
                || connected_ssid.as_deref() == Some(ssid.as_str());
            let profile_name = wide_buf_to_string(&net.strProfileName);
            let known = (flags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE) != 0
                || !profile_name.is_empty()
                || profiles.iter().any(|p| p.eq_ignore_ascii_case(&ssid));

            if let Some(existing) = found.iter_mut().find(|n| n.ssid == ssid) {
                existing.connected |= connected;
                existing.known |= known;
                if signal > existing.signal {
                    existing.signal = signal;
                }
                if existing.auth == "WPA2" && auth == "WPA3" {
                    existing.auth = auth.to_string();
                }
            } else {
                found.push(WifiNetwork {
                    ssid,
                    signal,
                    secured,
                    connected,
                    known,
                    auth: auth.to_string(),
                    enterprise,
                });
            }
        }

        WlanFreeMemory(list as *const _);
        let _ = WlanCloseHandle(client, None);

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

fn xml_escape(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02X}");
    }
    out
}

fn build_wlan_profile_xml(ssid: &str, password: Option<&str>, auth: Option<&str>) -> String {
    let ssid_xml = xml_escape(ssid);
    let ssid_hex = hex_encode(ssid.as_bytes());
    let security = match password {
        Some(pass) => {
            let auth_tag = match auth.unwrap_or("WPA2") {
                "WPA3" => "WPA3SAE",
                "WPA" => "WPAPSK",
                _ => "WPA2PSK",
            };
            let pass_xml = xml_escape(pass);
            format!(
                r#"<authEncryption>
                <authentication>{auth_tag}</authentication>
                <encryption>AES</encryption>
                <useOneX>false</useOneX>
            </authEncryption>
            <sharedKey>
                <keyType>passPhrase</keyType>
                <protected>false</protected>
                <keyMaterial>{pass_xml}</keyMaterial>
            </sharedKey>"#
            )
        }
        None => r#"<authEncryption>
                <authentication>open</authentication>
                <encryption>none</encryption>
                <useOneX>false</useOneX>
            </authEncryption>"#
            .to_string(),
    };
    format!(
        r#"<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
    <name>{ssid_xml}</name>
    <SSIDConfig>
        <SSID>
            <hex>{ssid_hex}</hex>
            <name>{ssid_xml}</name>
        </SSID>
    </SSIDConfig>
    <connectionType>ESS</connectionType>
    <connectionMode>auto</connectionMode>
    <MSM>
        <security>
            {security}
        </security>
    </MSM>
</WLANProfile>"#
    )
}

unsafe fn wlan_set_profile(client: HANDLE, guid: &GUID, xml: &str) -> Result<(), String> {
    let wide: Vec<u16> = xml.encode_utf16().chain(Some(0)).collect();
    let mut reason = 0u32;
    let status = WlanSetProfile(
        client,
        guid,
        0,
        PCWSTR(wide.as_ptr()),
        PCWSTR::null(),
        true,
        None,
        &mut reason,
    );
    if status != 0 {
        return Err(format!("wlan-profile:{status}:{reason}"));
    }
    Ok(())
}

unsafe fn wlan_delete_profile(client: HANDLE, guid: &GUID, profile: &str) {
    let wide: Vec<u16> = profile.encode_utf16().chain(Some(0)).collect();
    let _ = WlanDeleteProfile(client, guid, PCWSTR(wide.as_ptr()), None);
}

unsafe fn wlan_connect_profile(client: HANDLE, guid: &GUID, profile: &str) -> Result<(), String> {
    let wide: Vec<u16> = profile.encode_utf16().chain(Some(0)).collect();
    let params = WLAN_CONNECTION_PARAMETERS {
        wlanConnectionMode: wlan_connection_mode_profile,
        strProfile: PCWSTR(wide.as_ptr()),
        pDot11Ssid: std::ptr::null_mut(),
        pDesiredBssidList: std::ptr::null_mut(),
        dot11BssType: dot11_BSS_type_any,
        dwFlags: 0,
    };
    let status = WlanConnect(client, guid, &params, None);
    if status != 0 {
        return Err(format!("wlan-connect:{status}"));
    }
    Ok(())
}

/// Connect to a known, open, or newly entered secured Wi-Fi network via the
/// native WLAN API. On a wrong password, removes the temporary profile and
/// returns `"wrong-password"` so the notch shows an inline error.
#[tauri::command]
pub async fn wifi_connect(ssid: String, password: Option<String>, auth: Option<String>) -> Result<Network, String> {
    tauri::async_runtime::spawn_blocking(move || unsafe {
        let (client, guid) = wlan_open_first()?;
        let profiles = wifi_profiles_native(client, &guid);
        let existing = profiles.into_iter().find(|p| p.eq_ignore_ascii_case(&ssid));
        let mut created_temp_profile = false;
        let profile_name = if let Some(pass) = password.as_deref() {
            let xml = build_wlan_profile_xml(&ssid, Some(pass), auth.as_deref());
            if let Err(e) = wlan_set_profile(client, &guid, &xml) {
                let _ = WlanCloseHandle(client, None);
                return Err(e);
            }
            created_temp_profile = existing.is_none();
            ssid.clone()
        } else if let Some(known) = existing {
            known
        } else if auth.as_deref() == Some("Open") {
            let xml = build_wlan_profile_xml(&ssid, None, Some("Open"));
            if let Err(e) = wlan_set_profile(client, &guid, &xml) {
                let _ = WlanCloseHandle(client, None);
                return Err(e);
            }
            created_temp_profile = true;
            ssid.clone()
        } else {
            let _ = WlanCloseHandle(client, None);
            return Err("This network is not saved yet".into());
        };

        if let Err(e) = wlan_connect_profile(client, &guid, &profile_name) {
            if created_temp_profile {
                wlan_delete_profile(client, &guid, &profile_name);
            }
            let _ = WlanCloseHandle(client, None);
            return Err(e);
        }

        let mut connected = false;
        for _ in 0..20 {
            std::thread::sleep(Duration::from_millis(500));
            if wlan_connected_ssid(client, &guid).as_deref() == Some(ssid.as_str()) {
                connected = true;
                break;
            }
        }

        if !connected {
            if created_temp_profile {
                wlan_delete_profile(client, &guid, &profile_name);
            }
            let _ = WlanCloseHandle(client, None);
            return Err(if password.is_some() {
                "Wrong password — could not connect".into()
            } else {
                "Could not connect to this network".into()
            });
        }

        let _ = WlanCloseHandle(client, None);
        Ok(Network { connected: true, wifi: true, name: ssid, enabled: true })
    })
    .await
    .map_err(|e| e.to_string())?
}

// â”€â”€ Bluetooth â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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

// â”€â”€ Energy: the Windows power mode overlay (Energy Saver Standard) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const EFFICIENCY: GUID = GUID::from_u128(0x961cc777_2547_4f9d_8174_7d86181b8a7a);
const BALANCED: GUID = GUID::from_u128(0);
const PERFORMANCE: GUID = GUID::from_u128(0xded574b5_45a0_4f42_8737_46345c09c238);
const BALANCED_PLAN: GUID = GUID::from_u128(0x381b4222_f694_41f0_9685_ff5bb260df2e);

#[link(name = "powrprof", kind = "raw-dylib")]
extern "system" {
    fn PowerGetEffectiveOverlayScheme(effective: *mut GUID) -> u32;
    fn PowerSetActiveOverlayScheme(overlay: *const GUID) -> u32;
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
    let guid = effective_overlay()?;
    let plugged = ac_connected();
    let mode = crate::fps::lenovo_mode();
    let cooling = crate::fps::lenovo_fan_cooling();
    let custom = crate::fps::lenovo_custom_active()
        || mode == Some(255)
        || (mode == Some(3) && cooling == Some(1));
    let mut scheme = if custom {
        "custom"
    } else {
        // The Windows overlay is what the user actually selected. Lenovo's
        // thermal mode can lag behind after a restart (helper not started yet);
        // using it here made Balanced show as Max until the helper came back.
        overlay_name(&guid)
    };
    if !plugged && scheme == "custom" {
        scheme = "balanced";
    }
    Ok(Energy { saver: scheme == "saver", scheme, plugged, battery_saver: battery_saver(), custom: true })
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
                    let _ = set_overlay(&BALANCED);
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
                let _ = set_overlay(&BALANCED);
                return;
            }
            let _ = activate_plan(&BALANCED_PLAN);
            let _ = set_overlay(&BALANCED);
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
        let _ = set_overlay(&BALANCED);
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
        set_overlay(&BALANCED)?;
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
    // The overlay switch alone still changes the Windows power mode, so do not
    // abort the whole operation just because the plan activation was refused.
    let _ = activate_plan(&BALANCED_PLAN);
    set_overlay(&overlay)?;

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

// â”€â”€ Glim: the actual Windows Night Light â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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

// â”€â”€ Power actions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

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
        "restart" => Command::new("shutdown")
            .args(["/r", "/t", "0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string()),
        "shutdown" => Command::new("shutdown")
            .args(["/s", "/t", "0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string()),
        _ => Err("Unknown power action".into()),
    }
}

// â”€â”€ URI opener (whitelisted) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const ALLOWED_URIS: &[&str] = &[
    "ms-availablenetworks:",
    "ms-settings:network-wifi",
    "ms-settings:bluetooth",
    "ms-settings:batterysaver",
    "ms-settings:nightlight",
    "https://github.com/Bipin223",
    "https://github.com/Bipin223/WinZal",
    "https://bipin-rijal.com.np",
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
