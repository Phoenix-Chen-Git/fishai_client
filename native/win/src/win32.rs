// Win32 objects stay on the thread that created them. Only JSON crosses
// between the capture worker, input queue, and low-level hook thread.
use crate::{
    ax::{self, Handle, Kind},
    screen::{self, Display, Rect, Target},
    Result,
};
use serde_json::Value;
use std::{
    cell::OnceCell,
    ffi::c_void,
    mem::size_of,
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows_sys::{
    core::GUID,
    Win32::{
        Devices::Display::*,
        Foundation::{CloseHandle, HWND, LPARAM, RECT},
        Graphics::{Gdi::*, GdiPlus as gdip},
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::{
            Controls::EM_GETPASSWORDCHAR,
            Input::KeyboardAndMouse::IsWindowEnabled,
            Shell::{
                IStream_Read, IStream_Reset, IStream_Size, IUnknown_AtomicRelease,
                SHCreateMemStream,
            },
            WindowsAndMessaging::*,
        },
    },
};

fn rect(r: RECT) -> Option<Rect> {
    let w = r.right.checked_sub(r.left)?;
    let h = r.bottom.checked_sub(r.top)?;
    (w > 0 && h > 0).then_some(Rect {
        x: r.left,
        y: r.top,
        w,
        h,
    })
}

fn wide(s: &[u16]) -> String {
    String::from_utf16_lossy(&s[..s.iter().position(|&u| u == 0).unwrap_or(s.len())])
}

struct Monitor {
    name: String,
    bounds: Rect,
}

unsafe extern "system" fn monitor(h: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> i32 {
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
    if unsafe { GetMonitorInfoW(h, &mut info.monitorInfo) } != 0 {
        if let Some(bounds) = rect(info.monitorInfo.rcMonitor) {
            // EnumDisplayMonitors is synchronous and owns this borrow.
            unsafe { &mut *(data as *mut Vec<Monitor>) }.push(Monitor {
                name: wide(&info.szDevice),
                bounds,
            });
        }
    }
    1
}

fn device_for_id(id: u32) -> Option<String> {
    // Query active display paths only when bounds and the GDI name did
    // not identify a monitor (e.g. Electron supplied a scaled display ID).
    unsafe {
        let (mut n, mut m) = (0, 0);
        if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut n, &mut m) != 0 {
            return None;
        }
        let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); n as usize];
        let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); m as usize];
        if QueryDisplayConfig(
            QDC_ONLY_ACTIVE_PATHS,
            &mut n,
            paths.as_mut_ptr(),
            &mut m,
            modes.as_mut_ptr(),
            null_mut(),
        ) != 0
        {
            return None;
        }
        for p in paths.iter().take(n as usize) {
            let a = p.targetInfo.adapterId;
            let key = format!("{}/{}/{}", a.LowPart, a.HighPart, p.targetInfo.id);
            if screen::chromium_id(&key) != id {
                continue;
            }
            let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            source.header.r#type = DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME;
            source.header.size = size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32;
            source.header.adapterId = p.sourceInfo.adapterId;
            source.header.id = p.sourceInfo.id;
            if DisplayConfigGetDeviceInfo(&mut source.header) == 0 {
                return Some(wide(&source.viewGdiDeviceName));
            }
        }
    }
    None
}

fn resolve(target: &Target) -> Result<Display> {
    let mut monitors = Vec::<Monitor>::new();
    unsafe {
        EnumDisplayMonitors(
            null_mut(),
            null(),
            Some(monitor),
            &mut monitors as *mut _ as LPARAM,
        );
    }
    let id = target.display_id.as_deref();
    let by_bounds = |m: &&Monitor| target.matches_bounds(m.bounds);
    let selected = if let Some(id) = id {
        let number = id.parse::<i64>().ok().and_then(|n| {
            (i64::from(i32::MIN)..=i64::from(u32::MAX))
                .contains(&n)
                .then_some(n as u32)
        });
        monitors
            .iter()
            .find(|m| {
                m.name.eq_ignore_ascii_case(id) || Some(screen::chromium_id(&m.name)) == number
            })
            .or_else(|| {
                let name = device_for_id(number?)?;
                monitors.iter().find(|m| m.name == name)
            })
            .or_else(|| {
                if target.has_bounds() {
                    monitors.iter().find(by_bounds)
                } else {
                    None
                }
            })
    } else if target.has_bounds() {
        monitors.iter().find(by_bounds)
    } else {
        monitors.iter().find(|m| m.bounds.x == 0 && m.bounds.y == 0)
    }
    .ok_or("displayUnavailable")?;
    Ok(Display {
        id: id.unwrap_or(&selected.name).to_owned(),
        bounds: selected.bounds,
    })
}

struct Dib {
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    bits: *mut u8,
    size: (i32, i32),
    len: usize,
}

impl Drop for Dib {
    fn drop(&mut self) {
        unsafe {
            SelectObject(self.dc, self.previous);
            DeleteObject(self.bitmap);
            DeleteDC(self.dc);
        }
    }
}

impl Dib {
    fn new((w, h): (i32, i32)) -> Result<Self> {
        let len = w
            .checked_mul(h)
            .and_then(|n| n.checked_mul(4))
            .filter(|&bytes| bytes > 0 && bytes <= 512 * 1024 * 1024)
            .ok_or("captureFailed")?;
        let mut info = BITMAPINFO::default();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB,
            ..Default::default()
        };
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() {
                return Err("captureFailed");
            }
            let mut bits = null_mut();
            let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            let previous = if bitmap.is_null() || bits.is_null() {
                null_mut()
            } else {
                SelectObject(dc, bitmap)
            };
            if previous.is_null() || previous as isize == -1 {
                if !bitmap.is_null() {
                    DeleteObject(bitmap);
                }
                DeleteDC(dc);
                return Err("captureFailed");
            }
            SetStretchBltMode(dc, HALFTONE);
            SetBrushOrgEx(dc, 0, 0, null_mut());
            Ok(Self {
                dc,
                bitmap,
                previous,
                bits: bits.cast(),
                size: (w, h),
                len: len as usize,
            })
        }
    }

    fn capture(&mut self, area: Rect) -> Result<&[u8]> {
        let (w, h) = self.size;
        unsafe {
            let screen = GetDC(null_mut());
            if screen.is_null() {
                return Err("captureFailed");
            }
            let ok = if (w, h) == (area.w, area.h) {
                BitBlt(
                    self.dc,
                    0,
                    0,
                    w,
                    h,
                    screen,
                    area.x,
                    area.y,
                    SRCCOPY | CAPTUREBLT,
                )
            } else {
                StretchBlt(
                    self.dc,
                    0,
                    0,
                    w,
                    h,
                    screen,
                    area.x,
                    area.y,
                    area.w,
                    area.h,
                    SRCCOPY | CAPTUREBLT,
                )
            };
            let flushed = GdiFlush();
            ReleaseDC(null_mut(), screen);
            if ok == 0 || flushed == 0 {
                return Err("captureFailed");
            }
            // 32bpp rows are naturally DWORD-aligned. GDI has completed all writes.
            Ok(std::slice::from_raw_parts(self.bits, self.len))
        }
    }
}

#[derive(Default)]
pub struct Capture {
    dib: Option<Dib>,
    // Shut down GDI+ on the worker before it exits (outside the TLS loader lock).
    codec: OnceCell<Result<GdiPlus>>,
}

impl screen::Capture for Capture {
    fn resolve(target: &Target) -> Result<Display> {
        resolve(target)
    }

    fn sample(&mut self, area: Rect, size: (i32, i32)) -> Result<&[u8]> {
        if self.dib.as_ref().is_none_or(|dib| dib.size != size) {
            self.dib = Some(Dib::new(size)?);
        }
        self.dib.as_mut().unwrap().capture(area)
    }

    fn jpeg(&self, quality: u32) -> Result<Vec<u8>> {
        let dib = self.dib.as_ref().ok_or("captureFailed")?;
        self.codec
            .get_or_init(GdiPlus::start)
            .as_ref()
            .map_err(|e| *e)?;
        encode(dib, quality)
    }
}

struct GdiPlus(usize);
impl GdiPlus {
    fn start() -> Result<Self> {
        let input = gdip::GdiplusStartupInput {
            GdiplusVersion: 1,
            SuppressExternalCodecs: 1,
            ..Default::default()
        };
        let mut token = 0;
        if unsafe { gdip::GdiplusStartup(&mut token, &input, null_mut()) } != 0 {
            return Err("encodingFailed");
        }
        Ok(Self(token))
    }
}
impl Drop for GdiPlus {
    fn drop(&mut self) {
        unsafe {
            gdip::GdiplusShutdown(self.0);
        }
    }
}

struct Stream(*mut c_void);
impl Drop for Stream {
    fn drop(&mut self) {
        unsafe {
            IUnknown_AtomicRelease(&mut self.0);
        }
    }
}

fn encode(dib: &Dib, mut quality: u32) -> Result<Vec<u8>> {
    const JPEG: GUID = GUID::from_u128(0x557cf401_1a04_11d3_9a73_0000f81ef32e);
    const PIXEL_FORMAT_32BPP_RGB: i32 = 0x00022009;
    let (w, h) = dib.size;
    let params = gdip::EncoderParameters {
        Count: 1,
        Parameter: [gdip::EncoderParameter {
            Guid: gdip::EncoderQuality,
            NumberOfValues: 1,
            Type: gdip::EncoderParameterValueTypeLong as u32,
            Value: (&mut quality as *mut u32).cast(),
        }],
    };
    unsafe {
        let stream = Stream(SHCreateMemStream(null(), 0));
        if stream.0.is_null() {
            return Err("encodingFailed");
        }
        // GDI+ borrows the DIB pixels until GdipDisposeImage. Never write
        // captured content to a file or copy a full-resolution RGB buffer.
        let mut bitmap = null_mut();
        if gdip::GdipCreateBitmapFromScan0(
            w,
            h,
            w * 4,
            PIXEL_FORMAT_32BPP_RGB,
            dib.bits,
            &mut bitmap,
        ) != 0
        {
            return Err("encodingFailed");
        }
        let status = gdip::GdipSaveImageToStream(bitmap.cast(), stream.0, &JPEG, &params);
        gdip::GdipDisposeImage(bitmap.cast());
        let mut len = 0;
        if status != 0
            || IStream_Size(stream.0, &mut len) != 0
            || !(1..=u32::MAX as u64).contains(&len)
            || IStream_Reset(stream.0) != 0
        {
            return Err("encodingFailed");
        }
        let mut bytes = vec![0u8; len as usize];
        if IStream_Read(stream.0, bytes.as_mut_ptr().cast(), len as u32) != 0 {
            return Err("encodingFailed");
        }
        Ok(bytes)
    }
}

pub struct Tree {
    pub app: String,
    pub title: String,
    pub pid: u32,
    pub handles: Vec<Handle>,
    pub elements: Vec<Value>,
    pub summary: String,
}

fn class(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    unsafe {
        GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
    }
    wide(&buf).to_ascii_lowercase()
}

fn pid(hwnd: HWND) -> u32 {
    let mut id = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut id);
    }
    id
}

fn app_name(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut n = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut n);
        CloseHandle(process);
        if ok == 0 {
            return None;
        }
        let path = wide(&buf);
        Some(
            path.rsplit('\\')
                .next()?
                .trim_end_matches(".exe")
                .to_string(),
        )
    }
}

fn geometry(hwnd: HWND, bounds: Rect) -> Option<[f64; 6]> {
    let mut r = RECT::default();
    if unsafe { IsWindowVisible(hwnd) } == 0 || unsafe { GetWindowRect(hwnd, &mut r) } == 0 {
        return None;
    }
    ax::normalized(bounds, rect(r)?)
}

// Only system messages below WM_USER are marshalled across processes.
// SMTO_BLOCK prevents callback re-entry while a snapshot is mutably borrowed.
fn message(hwnd: HWND, msg: u32, w: usize, l: LPARAM, timeout: u32) -> Option<usize> {
    let mut result = 0;
    let flags = SMTO_ABORTIFHUNG | SMTO_BLOCK | SMTO_ERRORONEXIT;
    let ok = unsafe { SendMessageTimeoutW(hwnd, msg, w, l, flags, timeout, &mut result) };
    (ok != 0).then_some(result)
}

fn caption(hwnd: HWND) -> String {
    let mut buf = [0u16; 1501];
    if message(hwnd, WM_GETTEXT, buf.len(), buf.as_mut_ptr() as LPARAM, 12).is_none() {
        return String::new();
    }
    wide(&buf).split_whitespace().collect::<Vec<_>>().join(" ")
}

fn identify(hwnd: HWND, root: HWND, expected_pid: u32) -> Option<Handle> {
    unsafe {
        if IsWindowEnabled(hwnd) == 0
            || IsWindowVisible(hwnd) == 0
            || IsChild(root, hwnd) == 0
            || pid(hwnd) != expected_pid
        {
            return None;
        }
        let style = GetWindowLongW(hwnd, GWL_STYLE);
        let kind = ax::classify(&class(hwnd), style)?;
        // A password character can also be installed dynamically. Fail closed
        // if the control is not responding or the query was denied.
        if kind == Kind::Edit && message(hwnd, EM_GETPASSWORDCHAR, 0, 0, 12) != Some(0) {
            return None;
        }
        Some(Handle {
            hwnd: hwnd as usize,
            root: root as usize,
            pid: expected_pid,
            control_id: GetDlgCtrlID(hwnd),
            kind,
        })
    }
}

struct Reader {
    tree: Tree,
    root: HWND,
    bounds: Rect,
    limit: usize,
    deadline: Instant,
}

impl Reader {
    fn visit(&mut self, hwnd: HWND) -> Option<()> {
        let position = geometry(hwnd, self.bounds)?;
        if class(hwnd) == "static" {
            // Skip icons, bitmaps, and owner-drawn controls.
            if matches!(
                unsafe { GetWindowLongW(hwnd, GWL_STYLE) } & 0x1f,
                0..=2 | 11 | 12
            ) && self.tree.summary.chars().count() < 1500
            {
                let text = caption(hwnd);
                if !text.is_empty() {
                    let summary = &mut self.tree.summary;
                    if !summary.is_empty() {
                        summary.push('\n');
                    }
                    summary.extend(text.chars().take(1500 - summary.chars().count()));
                }
            }
            return None;
        }
        if self.tree.elements.len() >= self.limit {
            return None;
        }
        let handle = identify(hwnd, self.root, self.tree.pid)?;
        let label = match handle.kind {
            Kind::Button(_) => caption(hwnd)
                .replace("&&", "\0")
                .replace('&', "")
                .replace('\0', "&"),
            _ => {
                // Standard dialogs place an associated static label directly
                // before the field in tab order. Never query the edit's value.
                let prev = unsafe { GetWindow(hwnd, GW_HWNDPREV) };
                if !prev.is_null()
                    && class(prev) == "static"
                    && geometry(prev, self.bounds).is_some()
                {
                    caption(prev)
                } else {
                    String::new()
                }
            }
        };
        self.tree.handles.push(handle);
        self.tree.elements.push(ax::element(
            self.tree.handles.len(),
            handle.kind,
            &label,
            position,
        ));
        Some(())
    }
}

unsafe extern "system" fn child(hwnd: HWND, data: LPARAM) -> i32 {
    // EnumChildWindows visits descendants synchronously on this thread.
    let reader = unsafe { &mut *(data as *mut Reader) };
    if Instant::now() >= reader.deadline {
        return 0;
    }
    reader.visit(hwnd);
    1
}

fn eligible(hwnd: HWND, bounds: Rect) -> bool {
    !hwnd.is_null()
        && unsafe {
            IsIconic(hwnd) == 0 && GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & WS_EX_NOACTIVATE == 0
        }
        && geometry(hwnd, bounds).is_some()
}

unsafe extern "system" fn top(hwnd: HWND, data: LPARAM) -> i32 {
    let (bounds, found) = unsafe { &mut *(data as *mut (Rect, HWND)) };
    if eligible(hwnd, *bounds) {
        *found = hwnd;
        return 0;
    }
    1
}

pub fn read_tree(target: &Target, limit: usize) -> Result<Tree> {
    let deadline = Instant::now() + Duration::from_millis(120);
    let bounds = resolve(target)?.bounds;
    let mut root = unsafe { GetForegroundWindow() };
    if !eligible(root, bounds) {
        // Foreground is on another display. Select the top visible window
        // intersecting this monitor, without ever changing the active window.
        let mut search = (bounds, null_mut::<c_void>());
        unsafe {
            EnumWindows(Some(top), &mut search as *mut _ as LPARAM);
        }
        root = search.1;
    }
    if root.is_null() {
        return Err("axUnavailable");
    }
    let pid = pid(root);
    if pid == 0 {
        return Err("axUnavailable");
    }
    let mut title = [0u16; 512];
    unsafe {
        GetWindowTextW(root, title.as_mut_ptr(), title.len() as i32);
    }
    let tree = Tree {
        app: app_name(pid).unwrap_or_else(|| class(root)),
        pid,
        title: wide(&title),
        handles: Vec::new(),
        elements: Vec::new(),
        summary: String::new(),
    };
    let mut reader = Reader {
        tree,
        root,
        bounds,
        limit,
        deadline,
    };
    unsafe {
        EnumChildWindows(root, Some(child), &mut reader as *mut _ as LPARAM);
    }
    Ok(reader.tree)
}

pub fn act(handle: Handle, text: Option<&str>) -> Result<()> {
    let hwnd = handle.hwnd as HWND;
    let root = handle.root as HWND;
    if pid(root) != handle.pid || identify(hwnd, root, handle.pid) != Some(handle) {
        return Err("staleSnapshot");
    }
    match (handle.kind, text) {
        (Kind::Button(_), None) => {
            // BM_CLICK has no message return value. Check delivery itself.
            message(hwnd, BM_CLICK, 0, 0, 250).ok_or("axActionFailed")?;
        }
        (Kind::Edit, Some(text)) => {
            let value: Vec<u16> = text.encode_utf16().chain([0]).collect();
            if message(hwnd, WM_SETTEXT, 0, value.as_ptr() as LPARAM, 250) != Some(1) {
                return Err("axActionFailed");
            }
        }
        _ => return Err("axActionFailed"),
    }
    Ok(())
}

// Exercises the actual GDI+ encoder on Windows CI without capturing a
// desktop, starting a hook, or injecting any user input.
#[test]
fn gdiplus_encodes_a_synthetic_top_down_dib() {
    use crate::screen::Capture as _;
    let dib = Dib::new((24, 16)).unwrap();
    unsafe {
        std::ptr::write_bytes(dib.bits, 0x50, dib.len);
    }
    let source = Capture {
        dib: Some(dib),
        ..Default::default()
    };
    for quality in [72, 90] {
        let bytes = source.jpeg(quality).unwrap();
        assert!(bytes.starts_with(&[0xff, 0xd8]));
        assert!(bytes.ends_with(&[0xff, 0xd9]));
        // SOF0's precision byte is followed by height and width in big endian.
        assert!(bytes
            .windows(9)
            .any(|b| b[..2] == [0xff, 0xc0] && b[4..] == [8, 0, 16, 0, 24]));
    }
}
