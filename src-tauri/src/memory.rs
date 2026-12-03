//! Lower WebView2 memory while the notch sits closed.
//!
//! WebView2's own knob for this: `MemoryUsageTargetLevel = Low` lets the renderer trim
//! caches and page out what it doesn't need. The frontend switches it on after the notch
//! has been closed for a while and back to normal as soon as the cursor touches it
//! (peek), so the hover delay covers paging memory back in before it opens.
//!
//! The working-set trim is split: the browser shell, utility processes and the main
//! process are always safe to page out, while the live renderer is only included when
//! the closed pill has no activity. That keeps animations resident during gaming.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::WebviewWindow;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
};
use windows::core::Interface;
use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::ProcessStatus::EmptyWorkingSet;
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_SET_QUOTA};

static TRIMMING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn memory_low(low: bool, trim: Option<bool>, window: WebviewWindow) {
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        // Older WebView2 runtimes (< 1.0.2210) don't have it; then nothing changes.
        let Ok(core) = core.cast::<ICoreWebView2_19>() else { return };
        let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
        let _ = core.SetMemoryUsageTargetLevel(level);
    });

    // The target level is a hint and is only switched on for an idle pill.
    // During live content the target stays Normal; only the browser shell,
    // utilities and our own process are paged out, never the renderer.
    if let Some(include_renderer) = trim {
        trim_async(include_renderer);
    }
}

fn trim_async(include_renderer: bool) {
    if TRIMMING.swap(true, Ordering::AcqRel) {
        return;
    }
    // The target level only lets Chromium trim; it may keep a large working set.
    // Paging the WebView2 shell out keeps idle RAM low. The live renderer is
    // skipped unless `include_renderer` is set, so animations stay untouched.
    std::thread::spawn(move || {
        trim_working_sets(include_renderer);
        TRIMMING.store(false, Ordering::Release);
    });
}

fn trim_working_sets(include_renderer: bool) {
    let me = sysinfo::Pid::from_u32(std::process::id());
    let mut sys = sysinfo::System::new();
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::All,
        true,
        sysinfo::ProcessRefreshKind::nothing().with_memory().with_cmd(sysinfo::UpdateKind::OnlyIfNotSet),
    );

    let mut pids = Vec::new();
    collect_children(&sys, me, &mut pids);
    // Descendants first, our own process last.
    pids.push(std::process::id());

    let mut skip: HashSet<u32> = HashSet::new();
    if !include_renderer {
        // The WebView2 renderer is the largest direct child of the browser
        // process; the other children are the small network/storage/crashpad
        // utilities. Skip the largest child and anything above 40 MB so the
        // renderer (and a GPU/audio process on other machines) is never paged
        // out mid-frame. The small utilities are safe to trim.
        let mut found_browser = false;
        for (browser_pid, browser) in sys.processes() {
            if browser.parent() != Some(me) || !is_webview(browser) {
                continue;
            }
            found_browser = true;
            let mut largest: Option<(u64, u32)> = None;
            for (child_pid, child) in sys.processes() {
                if child.parent() != Some(*browser_pid) || !is_webview(child) {
                    continue;
                }
                // Rank by virtual size: the renderer owns the V8 heap and a large
                // address space even when its working set has been paged down.
                let footprint = child.virtual_memory();
                if largest.is_none_or(|(size, _)| footprint > size) {
                    largest = Some((footprint, child_pid.as_u32()));
                }
                if child.memory() > 40 * 1024 * 1024 || is_gpu_process(child) {
                    skip.insert(child_pid.as_u32());
                }
            }
            if let Some((_, pid)) = largest {
                skip.insert(pid);
            }
        }
        // If the process tree is shaped differently, only trim small WebView2
        // utilities instead of guessing which one paints.
        if !found_browser {
            for (pid, process) in sys.processes() {
                if is_webview(process) && (process.memory() > 40 * 1024 * 1024 || is_gpu_process(process)) {
                    skip.insert(pid.as_u32());
                }
            }
        }
    }

    for pid in pids {
        if skip.contains(&pid) {
            continue;
        }
        let Ok(handle) = (unsafe {
            OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_SET_QUOTA, false, pid)
        }) else {
            continue;
        };
        unsafe {
            let _ = EmptyWorkingSet(handle);
            let _ = CloseHandle(handle);
        }
    }
}

fn is_webview(process: &sysinfo::Process) -> bool {
    process.name().to_string_lossy().eq_ignore_ascii_case("msedgewebview2.exe")
}

fn is_gpu_process(process: &sysinfo::Process) -> bool {
    process.cmd().iter().any(|arg| arg.to_string_lossy().contains("--type=gpu-process"))
}

fn collect_children(sys: &sysinfo::System, parent: sysinfo::Pid, out: &mut Vec<u32>) {
    for (pid, process) in sys.processes() {
        if process.parent() == Some(parent) {
            out.push(pid.as_u32());
            collect_children(sys, *pid, out);
        }
    }
}
