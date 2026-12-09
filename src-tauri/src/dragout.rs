//! Drag-out of WinZal items into other apps.
//!
//! A webview cannot start a real OS drag: HTML5 `dragstart` dies at the process
//! boundary, so Discord and Explorer only show the "no drop" cursor. This module
//! runs a real OLE `DoDragDrop`, which is the same drag Explorer itself starts:
//!
//! * files (a clipboard image is written out as a PNG first) -> `CF_HDROP`,
//! * text and links -> `CF_UNICODETEXT`.
//!
//! Because the drag has to begin on pointer-down (the webview never gets a
//! second chance once it decides not to drag), the mouse button is already held
//! when the loop starts, so the loop is ended by polling the button state.

use std::path::PathBuf;
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use windows::core::{implement, Result as WinResult, BOOL, HRESULT};
use windows::Win32::Foundation::{
    DRAGDROP_S_CANCEL, DRAGDROP_S_DROP, DRAGDROP_S_USEDEFAULTCURSORS, DV_E_FORMATETC, E_NOTIMPL,
    HGLOBAL, OLE_E_ADVISENOTSUPPORTED,
};
use windows::Win32::System::Com::{
    IAdviseSink, IDataObject, IDataObject_Impl, IEnumFORMATETC, IEnumSTATDATA, STGMEDIUM,
    STGMEDIUM_0, TYMED_HGLOBAL, FORMATETC,
};
use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
use windows::Win32::System::Ole::{
    DoDragDrop, IDropSource, IDropSource_Impl, OleInitialize, CF_UNICODETEXT, DROPEFFECT,
    DROPEFFECT_COPY,
};
use windows::Win32::System::SystemServices::{MODIFIERKEYS_FLAGS, MK_LBUTTON, MK_RBUTTON};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{ReleaseCapture, SetCapture};

type Result<T> = std::result::Result<T, String>;

/// Pending drag results. A drag that is cancelled or dropped outside the app is
/// still reported, so the next call clears whatever is left over.
static LAST: Mutex<Option<Receiver<Result<bool>>>> = Mutex::new(None);

/// What the frontend asks to drag.
#[derive(serde::Deserialize)]
pub enum DragItem {
    /// Absolute paths, already on disk.
    Files(Vec<String>),
    /// Text or a link.
    Data { data: String },
}

/// Starts a native drag under the cursor and returns without waiting for it.
///
/// `DoDragDrop` has to be entered from a message-handler (never mid-`PeekMessage`,
/// which fails with `DRAGDROP_E_INVALIDHWND`) and it blocks until the mouse is
/// released. So the item is parked here and started from the app's idle hook,
/// `pump`, once the current IPC dispatch has finished.
#[tauri::command]
pub fn drag_begin(app: AppHandle, item: DragItem) -> Result<()> {
    log_drag("begin");
    let (tx, rx) = channel();
    *LAST.lock().unwrap() = Some(rx);
    // Drop anything still queued from an earlier drag.
    if let Ok(mut pending) = START.lock() {
        *pending = Some((app, item, tx));
    }
    log_drag("parked");
    Ok(())
}

static START: Mutex<Option<(AppHandle, DragItem, std::sync::mpsc::Sender<Result<bool>>)>> =
    Mutex::new(None);

/// Called from the app's run event hook when the thread goes idle.
pub fn pump() {
    let next = START.lock().ok().and_then(|mut slot| slot.take());
    let Some((app, item, tx)) = next else {
        return;
    };
    log_drag("pump -> drag");
    let result = match item {
        DragItem::Files(paths) => guard("file drag", || run_files(&app, &paths)),
        DragItem::Data { data } => guard("text drag", || run_text(&data)),
    };
    log_drag(&format!("done {result:?}"));
    let _ = tx.send(result);
}

/// Diagnostics for the drag path: a plain append, so it works even when the UI
/// thread is stuck inside OLE.
fn log_drag(line: &str) {
    use std::io::Write;
    let path = std::env::temp_dir().join("WinZal").join("drag.log");
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{:?} {line}", std::time::Instant::now());
    }
}

/// Waits for the drag started by `drag_begin` to end. Resolves `true` when the
/// target accepted the drop, `false` when it was cancelled or refused.
#[tauri::command]
pub async fn drag_result() -> Result<bool> {
    let rx = LAST.lock().unwrap().take().ok_or("No drag running")?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(std::time::Duration::from_secs(120))
            .map_err(|e| e.to_string())?
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Last-resort guard: a Rust panic inside the drag loop would unwind through
/// OLE's C frames and abort the app. Report a plain error instead.
fn guard<T, F: FnOnce() -> Result<T>>(what: &str, f: F) -> Result<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(r) => r,
        Err(_) => {
            log_drag(&format!("{what} panicked"));
            Err(format!("{what} failed"))
        }
    }
}

fn run_files(app: &AppHandle, paths: &[String]) -> Result<bool> {
    if paths.is_empty() {
        return Err("Nothing to drag".to_string());
    }
    let files: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
    let window = app
        .get_webview_window("notch")
        .ok_or_else(|| "No notch window".to_string())?;
    drag::start_drag(
        &window,
        drag::DragItem::Files(files),
        drag::Image::Raw(Vec::new()),
        |_, _| {},
        drag::Options::default(),
    )
    .map_err(|e| e.to_string())?;
    // The plugin reports the outcome through its callback only; a returned `Ok`
    // without a drop message is treated as accepted so the clipboard fallback
    // does not double-fire.
    Ok(true)
}

fn run_text(text: &str) -> Result<bool> {
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let bytes: Vec<u8> = wide.iter().flat_map(|u| u.to_le_bytes()).collect();
    unsafe {
        // Already initialised by the webview; a second call is harmless.
        let init = OleInitialize(Some(std::ptr::null_mut()));
        log_drag(&format!("ole init {init:?}"));

        // OLE needs the drag source to own the mouse; without a capture it never
        // polls the source and the loop waits forever. The notch is click-through,
        // so a hidden window of our own holds the capture instead.
        let hwnd = drag_window();
        let captured = SetCapture(hwnd);
        log_drag(&format!("capture {captured:?}"));

        let object: IDataObject = TextObject::new(&bytes).into();
        let source: IDropSource = TextSource.into();
        let mut effect = DROPEFFECT_COPY;
        log_drag("dropping");
        let out = DoDragDrop(&object, &source, DROPEFFECT_COPY, &mut effect);
        let _ = ReleaseCapture();
        log_drag(&format!("drag loop returned {out:?}"));
        match out {
            DRAGDROP_S_DROP => Ok((effect.0 & DROPEFFECT_COPY.0) != 0),
            DRAGDROP_S_CANCEL => Ok(false),
            e => Err(e.message().to_string()),
        }
    }
}

thread_local! {
    static HIDDEN: std::cell::Cell<isize> = const { std::cell::Cell::new(0) };
}

/// Window procedure for the drag window: it only exists to own the mouse, so
/// the default handling is all it needs.
extern "system" fn default_proc(
    hwnd: windows::Win32::Foundation::HWND,
    msg: u32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    unsafe {
        windows::Win32::UI::WindowsAndMessaging::DefWindowProcW(hwnd, msg, wparam, lparam)
    }
}

/// The notch window is click-through, so it must not be the drag source: OLE
/// sends drag feedback to that window and the target never sees a draggable
/// thing over it. A small invisible window of our own works instead.
fn drag_window() -> windows::Win32::Foundation::HWND {
    use windows::Win32::Foundation::HWND;
    HIDDEN.with(|h| {
        let mut hwnd = h.get();
        if hwnd == 0 {
            unsafe {
                use windows::Win32::System::LibraryLoader::GetModuleHandleW;
                use windows::Win32::UI::WindowsAndMessaging::{
                    CreateWindowExW, RegisterClassW, WS_EX_TOOLWINDOW,
                    WS_POPUP, WNDCLASSW,
                };
                let instance = GetModuleHandleW(None).unwrap_or_default();
                let class = windows::core::w!("WinZalDrag");
                // The class has to exist before a window can use it. Registering
                // twice just fails harmlessly (already registered).
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(default_proc),
                    hInstance: instance.into(),
                    lpszClassName: class,
                    ..Default::default()
                };
                let registered = RegisterClassW(&wc);
                let created = CreateWindowExW(
                    WS_EX_TOOLWINDOW,
                    class,
                    windows::core::w!("WinZalDrag"),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    None,
                    None,
                    Some(instance.into()),
                    None,
                );
                match created {
                    Ok(created) => hwnd = created.0 as isize,
                    Err(e) => log_drag(&format!("could not create the drag window ({registered}) {e}")),
                }
            }
            h.set(hwnd);
        }
        HWND(hwnd as *mut std::ffi::c_void)
    })
}

/// A single Unicode-text item backed by an HGLOBAL copy.
#[implement(IDataObject)]
struct TextObject {
    handle: HGLOBAL,
}

impl TextObject {
    fn new(bytes: &[u8]) -> Self {
        unsafe {
            let handle = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).unwrap_or_default();
            let ptr = GlobalLock(handle) as *mut u8;
            if !ptr.is_null() {
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr, bytes.len());
                let _ = GlobalUnlock(handle);
            }
            Self { handle }
        }
    }
}

impl Default for TextObject {
    fn default() -> Self {
        Self { handle: HGLOBAL::default() }
    }
}

#[allow(non_snake_case)]
impl IDataObject_Impl for TextObject_Impl {
    fn GetData(&self, format: *const FORMATETC) -> WinResult<STGMEDIUM> {
        unsafe {
            if (*format).cfFormat != CF_UNICODETEXT.0 {
                return Err(DV_E_FORMATETC.into());
            }
            Ok(STGMEDIUM {
                tymed: TYMED_HGLOBAL.0 as u32,
                u: STGMEDIUM_0 { hGlobal: self.handle },
                pUnkForRelease: std::mem::ManuallyDrop::new(None),
            })
        }
    }

    fn GetDataHere(&self, _: *const FORMATETC, _: *mut STGMEDIUM) -> WinResult<()> {
        Err(E_NOTIMPL.into())
    }

    fn QueryGetData(&self, format: *const FORMATETC) -> HRESULT {
        unsafe {
            if (*format).cfFormat == CF_UNICODETEXT.0 {
                HRESULT(0)
            } else {
                DV_E_FORMATETC
            }
        }
    }

    fn GetCanonicalFormatEtc(&self, _: *const FORMATETC, out: *mut FORMATETC) -> HRESULT {
        unsafe {
            (*out).ptd = std::ptr::null_mut();
        }
        // S_FALSE: "no different format" — OLE treats that as success.
        HRESULT(1)
    }

    fn SetData(&self, _: *const FORMATETC, _: *const STGMEDIUM, _: BOOL) -> WinResult<()> {
        Err(E_NOTIMPL.into())
    }

    fn EnumFormatEtc(&self, _: u32) -> WinResult<IEnumFORMATETC> {
        Err(E_NOTIMPL.into())
    }

    fn DAdvise(&self, _: *const FORMATETC, _: u32, _: windows::core::Ref<'_, IAdviseSink>) -> WinResult<u32> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }

    fn DUnadvise(&self, _: u32) -> WinResult<()> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }

    fn EnumDAdvise(&self) -> WinResult<IEnumSTATDATA> {
        Err(OLE_E_ADVISENOTSUPPORTED.into())
    }
}

/// Copy cursor; ends the drag when the mouse button is released, because the
/// release that started the drag never reaches the OLE loop.
#[implement(IDropSource)]
struct TextSource;

#[allow(non_snake_case)]
impl IDropSource_Impl for TextSource_Impl {
    fn QueryContinueDrag(&self, escape: BOOL, keys: MODIFIERKEYS_FLAGS) -> HRESULT {
        let up = unsafe {
            (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16 & 0x8000 == 0)
                && (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16 & 0x8000 == 0)
        };
        log_drag(&format!("qcd escape={} keys={:?} released={up}", escape.as_bool(), keys.0));
        if escape.as_bool() {
            return DRAGDROP_S_CANCEL;
        }
        let held = keys.contains(MK_LBUTTON) || keys.contains(MK_RBUTTON);
        if held || !up {
            HRESULT(0)
        } else {
            DRAGDROP_S_DROP
        }
    }

    fn GiveFeedback(&self, _: DROPEFFECT) -> HRESULT {
        DRAGDROP_S_USEDEFAULTCURSORS
    }
}
