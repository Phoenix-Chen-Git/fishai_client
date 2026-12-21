use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

mod ax;
mod screen;
#[cfg(windows)]
mod win32;

type Result<T> = std::result::Result<T, &'static str>;
type Point = (i32, i32);
const MAX_UNITS: usize = 20;
#[cfg(any(windows, test))]
const TAG: usize = 0x05C7D1FE;

#[derive(Deserialize, Debug)]
struct Request {
    id: String,
    #[serde(flatten)]
    command: Command,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "op", rename_all = "snake_case", rename_all_fields = "camelCase")]
enum Command {
    Doctor,
    Cursor,
    Move {
        x: f64,
        y: f64,
    },
    Click {
        x: f64,
        y: f64,
        #[serde(default)]
        button: Button,
        #[serde(default = "one")]
        count: u8,
        #[serde(default)]
        restore_cursor: bool,
    },
    Drag {
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        #[serde(default = "drag_ms")]
        duration_ms: u32,
        #[serde(default)]
        restore_cursor: bool,
    },
    Scroll {
        x: f64,
        y: f64,
        #[serde(default)]
        dx: i32,
        #[serde(default)]
        dy: i32,
        #[serde(default)]
        restore_cursor: bool,
    },
    Type {
        text: String,
    },
    Press {
        keys: Vec<String>,
    },
    Hold {
        key: String,
    },
    Release {
        key: String,
    },
    CancelAll,
    ScreenWatchStart(screen::Start),
    ScreenWatchStop,
    ScreenGrab(screen::Grab),
    ScreenWaitSettle(screen::Wait),
    AxTree {
        #[serde(flatten)]
        target: screen::Target,
        max_elements: Option<usize>,
    },
    AxPress {
        snapshot_id: Option<u64>,
        element_id: usize,
    },
    AxSetValue {
        snapshot_id: Option<u64>,
        element_id: usize,
        text: String,
    },
    TakeoverWatch {
        enabled: bool,
    },
    #[serde(other)]
    Unknown,
}

fn one() -> u8 {
    1
}
fn drag_ms() -> u32 {
    220
}

#[derive(Deserialize, Debug, Default, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Button {
    #[default]
    Left,
    Right,
    Middle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Key {
    Vk(u16),
    Mouse(Button),
    Unicode(u16),
}

// Win32 VK values are stable. Keep the name table available to non-Windows tests.
fn virtual_key(name: &str) -> Result<u16> {
    let name = name.to_ascii_lowercase();
    if let [byte @ (b'a'..=b'z' | b'0'..=b'9')] = name.as_bytes() {
        return Ok(byte.to_ascii_uppercase().into());
    }
    match name.as_bytes() {
        [b'f', digit @ b'1'..=b'9'] => return Ok(0x70 + u16::from(digit - b'1')),
        [b'f', b'1', digit @ b'0'..=b'2'] => return Ok(0x79 + u16::from(digit - b'0')),
        _ => {}
    }
    Ok(match name.as_str() {
        "backspace" => 0x08,
        "tab" => 0x09,
        "enter" | "return" => 0x0d,
        "shift" => 0x10,
        "ctrl" | "control" => 0x11,
        "alt" | "option" => 0x12,
        "capslock" => 0x14,
        "esc" | "escape" => 0x1b,
        "space" | " " => 0x20,
        "pageup" | "pgup" => 0x21,
        "pagedown" | "pgdn" => 0x22,
        "end" => 0x23,
        "home" => 0x24,
        "left" => 0x25,
        "up" => 0x26,
        "right" => 0x27,
        "down" => 0x28,
        "insert" => 0x2d,
        "delete" | "forwarddelete" | "del" => 0x2e,
        "win" | "windows" | "cmd" | "command" | "meta" | "super" => 0x5b,
        "!" => 0x31,
        "@" => 0x32,
        "#" => 0x33,
        "$" => 0x34,
        "%" => 0x35,
        "^" => 0x36,
        "&" => 0x37,
        "*" => 0x38,
        "(" => 0x39,
        ")" => 0x30,
        ";" | ":" | "semicolon" => 0xba,
        "=" | "+" | "equal" | "equals" | "plus" => 0xbb,
        "," | "<" | "comma" => 0xbc,
        "-" | "_" | "minus" | "hyphen" => 0xbd,
        "." | ">" | "period" | "dot" => 0xbe,
        "/" | "?" | "slash" => 0xbf,
        "`" | "~" | "backtick" | "grave" => 0xc0,
        "[" | "{" | "leftbracket" => 0xdb,
        "\\" | "|" | "backslash" => 0xdc,
        "]" | "}" | "rightbracket" => 0xdd,
        "'" | "\"" | "quote" | "apostrophe" => 0xde,
        _ => return Err("unknownKey"),
    })
}

fn held_key(name: &str) -> Result<Key> {
    Ok(match name.to_ascii_lowercase().as_str() {
        "mouse" | "mouse_left" => Key::Mouse(Button::Left),
        "mouse_right" => Key::Mouse(Button::Right),
        "mouse_middle" => Key::Mouse(Button::Middle),
        _ => Key::Vk(virtual_key(name)?),
    })
}

fn utf16_chunks(text: &str, mut send: impl FnMut(&[u16]) -> Result<()>) -> Result<()> {
    let mut buf = [0; MAX_UNITS];
    let mut used = 0;
    for ch in text.chars() {
        if used + ch.len_utf16() > MAX_UNITS {
            send(&buf[..used])?;
            used = 0;
        }
        used += ch.encode_utf16(&mut buf[used..]).len();
    }
    if used != 0 {
        send(&buf[..used])?;
    }
    Ok(())
}

#[cfg(any(windows, test))]
fn normalize(pos: i32, origin: i32, extent: i32) -> i32 {
    let offset = i64::from(pos) - i64::from(origin);
    if extent <= 1 || offset <= 0 {
        return 0;
    }
    if offset >= i64::from(extent) - 1 {
        return 65535;
    }
    // Aim at the pixel center, avoiding truncation onto an adjacent monitor.
    ((2 * offset + 1) * 32768 / i64::from(extent)) as i32
}

#[cfg(any(windows, test))]
#[derive(Default)]
struct EscapeTracker {
    down: bool,
    last: Option<u32>,
}

#[cfg(any(windows, test))]
impl EscapeTracker {
    fn update(&mut self, down: bool, time_ms: u32, extra: usize) -> bool {
        if extra == TAG {
            return false;
        }
        if std::mem::replace(&mut self.down, down) || !down {
            return false; // key-up or auto-repeat
        }
        if self.last.is_some_and(|t| time_ms.wrapping_sub(t) <= 1000) {
            self.last = None;
            return true;
        }
        self.last = Some(time_ms);
        false
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Event {
    Move(Point),
    Wheel { horizontal: bool, delta: i32 },
    Down(Key),
    Up(Key),
}

trait Desktop {
    fn cursor(&self) -> Result<Point>;
    fn restore(&mut self, pos: Point) -> Result<()>;
    // Return the inserted prefix length so even partial sends can be unwound.
    fn send(&mut self, events: &[Event]) -> Result<usize>;
}

struct Session<'a, D: Desktop> {
    desktop: D,
    held: Vec<Key>,
    signals: &'a AtomicUsize,
    generation: usize,
    snapshot: ax::Store,
}

impl<'a, D: Desktop> Session<'a, D> {
    fn new(desktop: D, signals: &'a AtomicUsize) -> Self {
        Self {
            desktop,
            held: Vec::new(),
            signals,
            generation: 0,
            snapshot: ax::Store::default(),
        }
    }

    fn check_active(&mut self) -> Result<()> {
        if self.generation != self.signals.load(Ordering::Acquire) {
            let _ = self.release_all();
            return Err("interrupted");
        }
        Ok(())
    }

    fn send(&mut self, events: &[Event]) -> Result<()> {
        self.check_active()?;
        if events.is_empty() {
            return Ok(());
        }
        let sent = self.desktop.send(events);
        let count = sent.unwrap_or(0);
        for &event in &events[..count] {
            match event {
                Event::Down(key) if !self.held.contains(&key) => self.held.push(key),
                Event::Up(key) => self.held.retain(|&held| held != key),
                _ => {}
            }
        }
        if count != events.len() {
            // Release a partially inserted chord or drag before restoring the cursor.
            let _ = self.release_all();
            return Err(sent.err().unwrap_or("sendInputFailed"));
        }
        Ok(())
    }

    fn release_all(&mut self) -> Result<()> {
        // Unwind in reverse order. Retain failed releases for a later retry.
        let mut result = Ok(());
        for index in (0..self.held.len()).rev() {
            match self.desktop.send(&[Event::Up(self.held[index])]) {
                Ok(1) => {
                    self.held.remove(index);
                }
                Ok(_) => result = Err("sendInputFailed"),
                Err(error) => result = Err(error),
            }
        }
        result
    }

    fn at_cursor(
        &mut self,
        restore: bool,
        action: impl FnOnce(&mut Self) -> Result<()>,
    ) -> Result<()> {
        if self.held.iter().any(|key| matches!(key, Key::Mouse(_))) {
            return Err("mouseAlreadyHeld");
        }
        let saved = restore.then(|| self.desktop.cursor()).transpose()?;
        let result = action(self);
        if let Some(pos) = saved {
            let restored = self.desktop.restore(pos);
            result.and(restored)
        } else {
            result
        }
    }

    fn press(&mut self, keys: Vec<String>) -> Result<()> {
        if keys.is_empty() {
            return Err("invalidArguments");
        }
        let mut chord = Vec::new();
        let shift = Key::Vk(0x10);
        let mut regular = None;
        for name in keys {
            let code = virtual_key(&name)?;
            let key = Key::Vk(code);
            let shifted = name.eq_ignore_ascii_case("plus")
                || (name.len() == 1 && r##"~!@#$%^&*()_+{}|:"<>?"##.contains(&name));
            if shifted && !self.held.contains(&shift) && !chord.contains(&shift) {
                chord.push(shift);
            }
            if matches!(code, 0x10..=0x12 | 0x5b) {
                if !self.held.contains(&key) && !chord.contains(&key) {
                    chord.push(key);
                }
            } else if regular.replace(key).is_some() {
                return Err("invalidArguments");
            }
        }
        chord.extend(regular.filter(|key| !self.held.contains(key)));
        let events: Vec<_> = chord
            .iter()
            .copied()
            .map(Event::Down)
            .chain(chord.iter().rev().copied().map(Event::Up))
            .collect();
        self.send(&events)
    }

    fn execute(&mut self, command: Command) -> Result<Value> {
        use Command::*;
        if !matches!(
            command,
            Doctor | Cursor | CancelAll | AxTree { .. } | TakeoverWatch { .. } | Unknown
        ) {
            self.check_active()?;
        }
        let point = |x: f64, y: f64| (x.round() as i32, y.round() as i32);
        match command {
            Doctor => {
                let (x, y) = self.desktop.cursor()?;
                return Ok(
                    json!({"platform":"win32","accessibility":true,"screenRecording":true,
                    "cursor":{"x":x,"y":y},"version":env!("CARGO_PKG_VERSION")}),
                );
            }
            Cursor => {
                let (x, y) = self.desktop.cursor()?;
                return Ok(json!({"x":x,"y":y}));
            }
            Move { x, y } => self.send(&[Event::Move(point(x, y))])?,
            Click {
                x,
                y,
                button,
                count,
                restore_cursor,
            } => {
                if !(1..=3).contains(&count) {
                    return Err("invalidArguments");
                }
                self.at_cursor(restore_cursor, |s| {
                    let key = Key::Mouse(button);
                    s.send(&[Event::Move(point(x, y))])?;
                    for _ in 0..count {
                        s.send(&[Event::Down(key), Event::Up(key)])?;
                    }
                    Ok(())
                })?;
            }
            Drag {
                x1,
                y1,
                x2,
                y2,
                duration_ms,
                restore_cursor,
            } => {
                self.at_cursor(restore_cursor, |s| {
                    let key = Key::Mouse(Button::Left);
                    s.send(&[Event::Move(point(x1, y1)), Event::Down(key)])?;
                    let started = Instant::now();
                    let duration = Duration::from_millis(duration_ms.into());
                    let steps = duration_ms.div_ceil(12).max(1);
                    for i in 1..=steps {
                        let t = f64::from(i) / f64::from(steps);
                        thread::sleep(duration.mul_f64(t).saturating_sub(started.elapsed()));
                        let pos = point(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
                        s.send(&[Event::Move(pos)])?;
                    }
                    s.send(&[Event::Up(key)])
                })?;
            }
            Scroll {
                x,
                y,
                dx,
                dy,
                restore_cursor,
            } => {
                self.at_cursor(restore_cursor, |s| {
                    s.send(&[Event::Move(point(x, y))])?;
                    for (horizontal, delta) in [(false, dy), (true, dx)] {
                        if delta != 0 {
                            s.send(&[Event::Wheel { horizontal, delta }])?;
                        }
                    }
                    Ok(())
                })?;
            }
            Type { text } => {
                let mut events = Vec::with_capacity(2 * MAX_UNITS);
                utf16_chunks(&text, |units| {
                    events.clear();
                    for &unit in units {
                        let key = Key::Unicode(unit);
                        events.extend([Event::Down(key), Event::Up(key)]);
                    }
                    self.send(&events)
                })?;
            }
            Press { keys } => self.press(keys)?,
            Hold { key } => {
                let key = held_key(&key)?;
                if !self.held.contains(&key) {
                    self.send(&[Event::Down(key)])?;
                }
            }
            Release { key } => {
                let key = held_key(&key)?;
                if self.held.contains(&key) {
                    self.send(&[Event::Up(key)])?;
                }
            }
            CancelAll => self.release_all()?,
            AxTree {
                target,
                max_elements,
            } => {
                return self
                    .snapshot
                    .tree(target, max_elements.unwrap_or(48).min(400));
            }
            AxPress {
                snapshot_id,
                element_id,
            } => {
                return self.snapshot.act(snapshot_id, element_id, None);
            }
            AxSetValue {
                snapshot_id,
                element_id,
                text,
            } => {
                return self.snapshot.act(snapshot_id, element_id, Some(&text));
            }
            TakeoverWatch { enabled } => platform::watch(enabled)?,
            ScreenWatchStart(_) | ScreenWatchStop | ScreenGrab(_) | ScreenWaitSettle(_)
            | Unknown => return Err("unknownOperation"),
        }
        Ok(json!({}))
    }

    fn response(&mut self, request: Request, generation: usize) -> Value {
        self.generation = generation;
        let fallback = matches!(
            request.command,
            Command::AxPress { .. } | Command::AxSetValue { .. }
        );
        let mut value = reply(request.id, self.execute(request.command));
        if fallback && value["ok"] == false && value["error"] != "interrupted" {
            value["fallback"] = json!(true);
        }
        value
    }
}

fn reply(id: String, result: Result<Value>) -> Value {
    match result {
        Ok(mut value) => {
            value["id"] = Value::String(id);
            value["ok"] = json!(true);
            value
        }
        Err(error) => json!({"id":id,"ok":false,"error":error}),
    }
}

impl<D: Desktop> Drop for Session<'_, D> {
    fn drop(&mut self) {
        let _ = self.release_all();
    }
}

// Only the main thread injects input. Invalidating the
// generation stops a drag at its next step and text at its next chunk.
static SIGNALS: AtomicUsize = AtomicUsize::new(0);

enum Message {
    Request(Request, usize),
    Invalid(Value),
    #[cfg(any(windows, test))]
    Escape,
    #[cfg(windows)]
    Shutdown(mpsc::Sender<()>),
    Eof(io::Result<()>),
}

fn parse(line: &str) -> std::result::Result<Request, Value> {
    serde_json::from_str(line).map_err(|_| {
        let obj = serde_json::from_str::<Value>(line).unwrap_or_default();
        let id = obj["id"].as_str().unwrap_or("");
        let error = if obj["op"].is_string() && obj["id"].is_string() {
            "invalidArguments"
        } else {
            "invalidCommand"
        };
        let mut value = json!({"id":id, "ok":false, "error":error});
        if matches!(obj["op"].as_str(), Some("ax_press" | "ax_set_value")) {
            value["fallback"] = json!(true);
        }
        value
    })
}

fn read_requests(
    reader: impl BufRead,
    tx: &mpsc::Sender<Message>,
    signals: &AtomicUsize,
) -> io::Result<()> {
    for line in reader.lines() {
        let generation = signals.load(Ordering::Acquire);
        let message = match parse(&line?) {
            Ok(request) => {
                if matches!(request.command, Command::CancelAll) {
                    // Invalidate active and queued input on receipt, but acknowledge
                    // cancellation in sequence with the other command replies.
                    signals.fetch_add(1, Ordering::AcqRel);
                }
                Message::Request(request, generation)
            }
            Err(error) => Message::Invalid(error),
        };
        if tx.send(message).is_err() {
            break;
        }
    }
    Ok(())
}

// Encode outside the lock. The capture worker, takeover notifications, and
// input replies can finish in any order, but never interleave NDJSON lines.
fn emit(out: &Mutex<impl Write>, value: Value) -> io::Result<()> {
    let mut line = serde_json::to_vec(&value)?;
    line.push(b'\n');
    let mut writer = out.lock().unwrap();
    writer.write_all(&line)?;
    writer.flush()
}

#[cfg(test)]
fn run(
    desktop: impl Desktop,
    rx: mpsc::Receiver<Message>,
    out: impl Write + Send,
    signals: &AtomicUsize,
) -> io::Result<()> {
    dispatch(desktop, rx, &Mutex::new(out), signals)
}

fn dispatch(
    desktop: impl Desktop,
    rx: mpsc::Receiver<Message>,
    out: &Mutex<impl Write + Send>,
    signals: &AtomicUsize,
) -> io::Result<()> {
    thread::scope(|scope| {
        let (tx, requests) = mpsc::channel();
        let worker =
            scope.spawn(move || screen::serve::<platform::Capture>(requests, |v| emit(out, v)));
        let mut input = Session::new(desktop, signals);
        for message in rx {
            let value = match message {
                Message::Request(request, _) if request.command.is_screen() => {
                    tx.send(request)
                        .map_err(|_| io::Error::other("capture worker stopped"))?;
                    continue;
                }
                Message::Request(request, generation) => input.response(request, generation),
                Message::Invalid(value) => value,
                #[cfg(any(windows, test))]
                Message::Escape => {
                    let _ = input.release_all();
                    json!({"event":"interrupt","kind":"escape"})
                }
                #[cfg(windows)]
                Message::Shutdown(done) => {
                    drop(input);
                    let _ = done.send(());
                    return Ok(());
                }
                Message::Eof(result) => {
                    result?;
                    break;
                }
            };
            emit(out, value)?;
        }
        drop(input);
        drop(tx);
        worker
            .join()
            .map_err(|_| io::Error::other("capture worker panicked"))?
    })
}

#[cfg(any(windows, test))]
fn takeover_event(point: Option<Point>) -> Value {
    match point {
        Some((x, y)) => json!({"event":"user_takeover","kind":"mouse","x":x,"y":y}),
        None => json!({"event":"user_takeover","kind":"keyboard"}),
    }
}

#[cfg(any(windows, test))]
#[derive(Default)]
struct Takeover {
    last: Option<Instant>,
}

#[cfg(any(windows, test))]
impl Takeover {
    fn allow(&mut self, enabled: bool, injected: bool, extra: usize, now: Instant) -> bool {
        if !enabled
            || injected
            || extra == TAG
            || self
                .last
                .is_some_and(|t| now.duration_since(t) < Duration::from_millis(400))
        {
            return false;
        }
        self.last = Some(now);
        true
    }
}

// Keep the line protocol usable on other hosts, but never claim input was sent.
#[cfg(not(windows))]
mod platform {
    use super::*;

    pub type Capture = screen::Unsupported;
    pub fn watch(_: bool) -> Result<()> {
        Err("unsupportedPlatform")
    }

    pub struct Device;
    impl Desktop for Device {
        fn cursor(&self) -> Result<Point> {
            Err("unsupportedPlatform")
        }
        fn restore(&mut self, _: Point) -> Result<()> {
            Err("unsupportedPlatform")
        }
        fn send(&mut self, _: &[Event]) -> Result<usize> {
            Err("unsupportedPlatform")
        }
    }
    pub fn start(_: mpsc::Sender<Message>) -> io::Result<Device> {
        Ok(Device)
    }
}

fn main() -> io::Result<()> {
    let (tx, rx) = mpsc::channel();
    let out = std::sync::Arc::new(Mutex::new(io::stdout()));
    #[cfg(windows)]
    platform::forward_takeovers(out.clone())?;
    let desktop = platform::start(tx.clone())?;
    thread::spawn(move || {
        let result = read_requests(io::stdin().lock(), &tx, &SIGNALS);
        let _ = tx.send(Message::Eof(result));
        // Let a normal piped request finish. Bound cleanup time if the parent
        // disconnects in a long drag or while typing a large block of text.
        thread::sleep(Duration::from_millis(500));
        SIGNALS.fetch_add(1, Ordering::AcqRel);
    });
    dispatch(desktop, rx, out.as_ref(), &SIGNALS)
}

#[cfg(windows)]
mod platform {
    use super::*;
    pub use crate::win32::Capture;
    use std::cell::RefCell;
    use std::mem::size_of;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::AtomicBool;
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, POINT, WPARAM};
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;

    static MESSAGES: OnceLock<mpsc::Sender<Message>> = OnceLock::new();
    static WATCH: AtomicBool = AtomicBool::new(false);
    static NOTICES: OnceLock<mpsc::SyncSender<Option<Point>>> = OnceLock::new();
    thread_local! {
        static TAKEOVER: RefCell<Takeover> = RefCell::new(Takeover::default());
        static ESCAPE: RefCell<EscapeTracker> = const {
            RefCell::new(EscapeTracker { down: false, last: None })
        };
    }

    // Two Kernel32 entry points for the executable's module and console shutdown.
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(name: *const u16) -> HINSTANCE;
        fn SetConsoleCtrlHandler(handler: unsafe extern "system" fn(u32) -> i32, add: i32) -> i32;
    }

    unsafe extern "system" fn shutdown(_: u32) -> i32 {
        SIGNALS.fetch_add(1, Ordering::AcqRel);
        let (done, wait) = mpsc::channel();
        if let Some(tx) = MESSAGES.get() {
            if tx.send(Message::Shutdown(done)).is_ok() {
                let _ = wait.recv_timeout(Duration::from_millis(800));
            }
        }
        0 // Let the default handler finish the shutdown.
    }

    pub fn watch(enabled: bool) -> Result<()> {
        WATCH.store(enabled, Ordering::Release);
        Ok(())
    }

    // The input thread may be in a long drag. Let the host receive takeover
    // immediately so it can issue cancel_all. Never wait or write in a hook.
    pub fn forward_takeovers(out: std::sync::Arc<Mutex<io::Stdout>>) -> io::Result<()> {
        let (tx, rx) = mpsc::sync_channel(1);
        NOTICES
            .set(tx)
            .map_err(|_| io::Error::other("observer already started"))?;
        thread::Builder::new()
            .name("takeover".into())
            .spawn(move || {
                for point in rx {
                    if WATCH.load(Ordering::Acquire)
                        && emit(out.as_ref(), takeover_event(point)).is_err()
                    {
                        break;
                    }
                }
            })?;
        Ok(())
    }

    fn notify(point: Option<Point>, injected: bool, extra: usize) {
        if TAKEOVER.with(|tracker| {
            tracker.borrow_mut().allow(
                WATCH.load(Ordering::Acquire),
                injected,
                extra,
                Instant::now(),
            )
        }) {
            if let Some(tx) = NOTICES.get() {
                let _ = tx.try_send(point);
            }
        }
    }

    unsafe extern "system" fn mouse_hook(code: i32, msg: WPARAM, data: LPARAM) -> LRESULT {
        if code >= 0 && data != 0 {
            let event = unsafe { &*(data as *const MSLLHOOKSTRUCT) };
            notify(
                Some((event.pt.x, event.pt.y)),
                event.flags & LLMHF_INJECTED != 0,
                event.dwExtraInfo,
            );
        }
        unsafe { CallNextHookEx(null_mut(), code, msg, data) }
    }

    unsafe extern "system" fn keyboard_hook(code: i32, msg: WPARAM, data: LPARAM) -> LRESULT {
        if code >= 0 && data != 0 {
            // WH_KEYBOARD_LL supplies this pointer for the duration of the callback.
            let event = unsafe { &*(data as *const KBDLLHOOKSTRUCT) };
            let injected = event.flags & LLKHF_INJECTED != 0;
            let down = matches!(msg as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            if down && event.vkCode != u32::from(VK_ESCAPE) {
                notify(None, injected, event.dwExtraInfo);
            }
            if !injected && event.vkCode == u32::from(VK_ESCAPE) {
                if ESCAPE.with(|tracker| {
                    tracker
                        .borrow_mut()
                        .update(down, event.time, event.dwExtraInfo)
                }) {
                    // Never call SendInput, acquire the output lock, or wait in a hook.
                    SIGNALS.fetch_add(1, Ordering::AcqRel);
                    if let Some(tx) = MESSAGES.get() {
                        let _ = tx.send(Message::Escape);
                    }
                }
            }
        }
        unsafe { CallNextHookEx(null_mut(), code, msg, data) }
    }

    pub fn start(tx: mpsc::Sender<Message>) -> io::Result<Device> {
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        MESSAGES
            .set(tx)
            .map_err(|_| io::Error::other("helper already started"))?;
        unsafe {
            SetConsoleCtrlHandler(shutdown, 1);
        }
        let (ready, wait) = mpsc::sync_channel(1);
        thread::Builder::new()
            .name("escape-hook".into())
            .spawn(move || unsafe {
                let hook = SetWindowsHookExW(
                    WH_KEYBOARD_LL,
                    Some(keyboard_hook),
                    GetModuleHandleW(null()),
                    0,
                );
                if hook.is_null() {
                    let _ = ready.send(Err(io::Error::last_os_error()));
                    return;
                }
                // Mouse tracking is optional. Keep the emergency keyboard hook
                // functional even if Windows denies the additional hook.
                let mouse =
                    SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), GetModuleHandleW(null()), 0);
                let _ = ready.send(Ok(()));
                let mut msg = MSG::default();
                while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
                if !mouse.is_null() {
                    UnhookWindowsHookEx(mouse);
                }
                UnhookWindowsHookEx(hook);
                // Do not continue injecting if the hook thread shuts down.
                shutdown(0);
            })?;
        wait.recv().map_err(io::Error::other)??;
        Ok(Device {
            buffer: Vec::with_capacity(MAX_UNITS * 2),
        })
    }

    fn mouse(flags: u32, dx: i32, dy: i32, data: i32) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data as u32,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: TAG,
                },
            },
        }
    }

    fn native_event(event: Event) -> Result<INPUT> {
        match event {
            Event::Move((x, y)) => {
                let (left, top, width, height) = unsafe {
                    (
                        GetSystemMetrics(SM_XVIRTUALSCREEN),
                        GetSystemMetrics(SM_YVIRTUALSCREEN),
                        GetSystemMetrics(SM_CXVIRTUALSCREEN),
                        GetSystemMetrics(SM_CYVIRTUALSCREEN),
                    )
                };
                if width <= 0 || height <= 0 {
                    return Err("cursorUnavailable");
                }
                Ok(mouse(
                    MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                    normalize(x, left, width),
                    normalize(y, top, height),
                    0,
                ))
            }
            Event::Wheel { horizontal, delta } => {
                let flags = if horizontal {
                    MOUSEEVENTF_HWHEEL
                } else {
                    MOUSEEVENTF_WHEEL
                };
                Ok(mouse(flags, 0, 0, delta))
            }
            Event::Down(key) | Event::Up(key) => {
                let up = matches!(event, Event::Up(_));
                let mut flags = if up { KEYEVENTF_KEYUP } else { 0 };
                let (vk, scan) = match key {
                    Key::Mouse(button) => {
                        let (press, release) = match button {
                            Button::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
                            Button::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
                            Button::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
                        };
                        return Ok(mouse(if up { release } else { press }, 0, 0, 0));
                    }
                    Key::Unicode(unit) => {
                        flags |= KEYEVENTF_UNICODE;
                        (0, unit)
                    }
                    Key::Vk(code) => {
                        // Dedicated navigation keys, not their numeric keypad equivalents.
                        if matches!(code, VK_PRIOR..=VK_DOWN | VK_INSERT | VK_DELETE | VK_LWIN) {
                            flags |= KEYEVENTF_EXTENDEDKEY;
                        }
                        (code, 0)
                    }
                };
                Ok(INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: vk,
                            wScan: scan,
                            dwFlags: flags,
                            time: 0,
                            dwExtraInfo: TAG,
                        },
                    },
                })
            }
        }
    }

    pub struct Device {
        buffer: Vec<INPUT>,
    }

    // No OS input is sent by this test, including on a headless CI runner.
    #[test]
    fn encodes_tagged_windows_inputs() {
        for (event, vk, scan, flags) in [
            (
                Event::Down(Key::Unicode(0xd83d)),
                0,
                0xd83d,
                KEYEVENTF_UNICODE,
            ),
            (
                Event::Up(Key::Unicode(0xde80)),
                0,
                0xde80,
                KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
            ),
            (Event::Down(Key::Vk(VK_CONTROL)), VK_CONTROL, 0, 0),
            (
                Event::Up(Key::Vk(VK_LEFT)),
                VK_LEFT,
                0,
                KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP,
            ),
        ] {
            let input = native_event(event).unwrap();
            assert_eq!(input.r#type, INPUT_KEYBOARD);
            let key = unsafe { input.Anonymous.ki };
            assert_eq!(
                (key.wVk, key.wScan, key.dwFlags, key.dwExtraInfo),
                (vk, scan, flags, TAG)
            );
        }
        for (event, flags, delta) in [
            (
                Event::Down(Key::Mouse(Button::Middle)),
                MOUSEEVENTF_MIDDLEDOWN,
                0,
            ),
            (Event::Up(Key::Mouse(Button::Right)), MOUSEEVENTF_RIGHTUP, 0),
            (
                Event::Wheel {
                    horizontal: false,
                    delta: -300,
                },
                MOUSEEVENTF_WHEEL,
                -300,
            ),
            (
                Event::Wheel {
                    horizontal: true,
                    delta: 120,
                },
                MOUSEEVENTF_HWHEEL,
                120,
            ),
        ] {
            let input = native_event(event).unwrap();
            assert_eq!(input.r#type, INPUT_MOUSE);
            let mouse = unsafe { input.Anonymous.mi };
            assert_eq!(
                (mouse.dwFlags, mouse.mouseData as i32, mouse.dwExtraInfo),
                (flags, delta, TAG)
            );
        }
    }

    impl Desktop for Device {
        fn cursor(&self) -> Result<Point> {
            let mut p = POINT::default();
            if unsafe { GetCursorPos(&mut p) } == 0 {
                return Err("cursorUnavailable");
            }
            Ok((p.x, p.y))
        }

        fn restore(&mut self, (x, y): Point) -> Result<()> {
            // Tag cursor restoration too, so it cannot look like a takeover.
            let restored = if WATCH.load(Ordering::Acquire) {
                let input = native_event(Event::Move((x, y)))?;
                unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) == 1 }
            } else {
                unsafe { SetCursorPos(x, y) != 0 }
            };
            if !restored {
                return Err("cursorRestoreFailed");
            }
            Ok(())
        }

        fn send(&mut self, events: &[Event]) -> Result<usize> {
            self.buffer.clear();
            for &event in events {
                self.buffer.push(native_event(event)?);
            }
            // The buffer stays alive and unchanged until SendInput returns.
            let count = unsafe {
                SendInput(
                    self.buffer.len() as u32,
                    self.buffer.as_ptr(),
                    size_of::<INPUT>() as i32,
                )
            };
            if count == 0 {
                return Err("sendInputFailed");
            }
            Ok(count as usize)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::rc::Rc;
    use Event::*;
    use Key::*;

    #[derive(Default)]
    struct Recorder<'a> {
        log: Rc<RefCell<Vec<Vec<Event>>>>,
        restores: Vec<Point>,
        limit: Option<usize>,
        interrupt_after_send: Option<&'a AtomicUsize>,
    }

    impl Desktop for Recorder<'_> {
        fn cursor(&self) -> Result<Point> {
            Ok((-500, 12))
        }

        fn restore(&mut self, pos: Point) -> Result<()> {
            self.restores.push(pos);
            Ok(())
        }

        fn send(&mut self, events: &[Event]) -> Result<usize> {
            let count = self.limit.take().unwrap_or(events.len());
            self.log.borrow_mut().push(events[..count].to_vec());
            if let Some(stop) = self.interrupt_after_send.take() {
                stop.fetch_add(1, Ordering::Release);
            }
            Ok(count)
        }
    }

    fn execute(session: &mut Session<'_, Recorder<'_>>, line: &str) -> Value {
        session.response(parse(line).unwrap(), 0)
    }

    #[test]
    fn ndjson_replies_preserve_ids_and_recover_after_bad_input() {
        let (tx, rx) = mpsc::channel();
        let signals = AtomicUsize::new(0);
        let lines = [
            r#"{"id":"1","op":"doctor"}"#,
            "broken",
            r#"{"id":"2","op":"cursor"}"#,
            r#"{"id":"3","op":"move","x":-0.8,"y":10.6}"#,
            r#"{"id":"4","op":"no_such_command"}"#,
            r#"{"id":"5","op":"drag","x1":3}"#,
        ]
        .join("\r\n");
        read_requests(lines.as_bytes(), &tx, &signals).unwrap();
        tx.send(Message::Eof(Ok(()))).unwrap();
        let mut output = Vec::new();
        let desktop = Recorder::default();
        let log = desktop.log.clone();
        run(desktop, rx, &mut output, &signals).unwrap();
        let replies: Vec<Value> = output
            .lines()
            .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
            .collect();
        assert_eq!(
            replies,
            [
                json!({"id":"1","ok":true,"platform":"win32","accessibility":true,
                   "screenRecording":true,"cursor":{"x":-500,"y":12},"version":"1.0.0"}),
                json!({"id":"","ok":false,"error":"invalidCommand"}),
                json!({"id":"2","ok":true,"x":-500,"y":12}),
                json!({"id":"3","ok":true}),
                json!({"id":"4","ok":false,"error":"unknownOperation"}),
                json!({"id":"5","ok":false,"error":"invalidArguments"}),
            ]
        );
        assert_eq!(log.borrow()[0], [Move((-1, 11))]);
        assert!(parse(r#"{"id":2,"op":"hold","key":"a"}"#).is_err());
    }

    #[test]
    fn chunks_count_units_without_splitting_pairs() {
        for (input, lengths) in [
            (String::new(), vec![]),
            ("你好世界 🚀".to_string(), vec![7]),
            ("中".repeat(21), vec![20, 1]),
            ("🚀".repeat(11), vec![20, 2]),
            ("中".repeat(19) + "🚀界", vec![19, 3]),
            ("x".repeat(18) + "🚀" + &"界".repeat(20), vec![20, 20]),
        ] {
            let mut sizes = Vec::new();
            let mut roundtrip = String::new();
            utf16_chunks(&input, |chunk| {
                roundtrip.push_str(&String::from_utf16(chunk).unwrap());
                sizes.push(chunk.len());
                Ok(())
            })
            .unwrap();
            assert_eq!(sizes, lengths);
            assert_eq!(roundtrip, input);
        }
    }

    #[test]
    fn typing_batches_down_and_up_for_every_unit() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(Recorder::default(), &stop);
        let text = "你".repeat(19) + "🚀";
        let line = json!({"id":"7","op":"type","text":text}).to_string();
        assert_eq!(execute(&mut s, &line), json!({"id":"7","ok":true}));
        let log = s.desktop.log.borrow();
        assert_eq!(log.len(), 2);
        assert_eq!(log[0].len(), 38);
        assert_eq!(
            log[1],
            [
                Down(Unicode(0xd83d)),
                Up(Unicode(0xd83d)),
                Down(Unicode(0xde80)),
                Up(Unicode(0xde80))
            ]
        );
        assert!(s.held.is_empty());
    }

    #[test]
    fn virtual_desktop_pixels_roundtrip_with_negative_origins() {
        for (origin, extent) in [(-1920, 4480), (-1440, 2520), (0, 1920), (25, 50)] {
            assert_eq!(normalize(origin, origin, extent), 0);
            assert_eq!(normalize(origin + extent - 1, origin, extent), 65535);
            for pos in origin..origin + extent {
                let abs = normalize(pos, origin, extent);
                assert_eq!(origin + abs * extent / 65536, pos);
            }
        }
        assert_eq!(normalize(i32::MIN, -300, 800), 0);
        assert_eq!(normalize(i32::MAX, -300, 800), 65535);
        assert_eq!(normalize(0, -10, 1), 0);
        assert_eq!(normalize(0, 0, 0), 0);
    }

    #[test]
    fn virtual_keys_cover_printable_keys_navigation_and_aliases() {
        for c in ('a'..='z').chain('0'..='9') {
            assert_eq!(
                virtual_key(&c.to_string()),
                Ok(c.to_ascii_uppercase() as u16)
            );
        }
        for n in 1..=12 {
            assert_eq!(virtual_key(&format!("F{n}")), Ok(0x6f + n));
        }
        for (names, code) in [
            ("enter return", 13),
            ("tab", 9),
            ("space", 32),
            ("esc escape", 27),
            ("backspace", 8),
            ("delete", 46),
            ("up", 38),
            ("down", 40),
            ("left", 37),
            ("right", 39),
            ("home", 36),
            ("end", 35),
            ("pageup", 33),
            ("pagedown", 34),
            ("ctrl control", 17),
            ("shift", 16),
            ("alt option", 18),
            ("win CMD meta super", 91),
            ("; semicolon", 0xba),
            ("= equal", 0xbb),
            (", comma", 0xbc),
            ("- minus", 0xbd),
            (". period", 0xbe),
            ("/ slash", 0xbf),
            ("` grave", 0xc0),
            ("[ leftbracket", 0xdb),
            ("\\ backslash", 0xdc),
            ("] rightbracket", 0xdd),
            ("' quote", 0xde),
        ] {
            for name in names.split_whitespace() {
                assert_eq!(virtual_key(name), Ok(code), "{name}");
            }
        }
        for key in ["", "f0", "f01", "f+1", "f13", "ctrl+c", "🚀"] {
            assert!(virtual_key(key).is_err());
        }
    }

    #[test]
    fn shifted_punctuation_uses_one_shift_and_releases_in_reverse() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(Recorder::default(), &stop);
        execute(&mut s, r#"{"id":"1","op":"press","keys":["ctrl","+"]}"#);
        execute(&mut s, r#"{"id":"2","op":"press","keys":["shift","!"]}"#);
        assert_eq!(
            *s.desktop.log.borrow(),
            [
                vec![
                    Down(Vk(17)),
                    Down(Vk(16)),
                    Down(Vk(0xbb)),
                    Up(Vk(0xbb)),
                    Up(Vk(16)),
                    Up(Vk(17))
                ],
                vec![Down(Vk(16)), Down(Vk(0x31)), Up(Vk(0x31)), Up(Vk(16))],
            ]
        );
        assert!(s.held.is_empty());
    }

    #[test]
    fn chords_validate_before_injection_and_preserve_held_modifiers() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(Recorder::default(), &stop);
        execute(&mut s, r#"{"id":"9","op":"hold","key":"ctrl"}"#);
        execute(&mut s, r#"{"id":"9","op":"hold","key":"control"}"#);
        let bad = execute(
            &mut s,
            r#"{"id":"8","op":"press","keys":["alt","invalid"]}"#,
        );
        assert_eq!(bad, json!({"id":"8","ok":false,"error":"unknownKey"}));
        execute(
            &mut s,
            r#"{"id":"8","op":"press","keys":["ctrl","shift","c"]}"#,
        );
        assert_eq!(s.held, [Vk(17)]);
        execute(&mut s, r#"{"id":"10","op":"release","key":"control"}"#);
        assert!(s.held.is_empty());
        assert_eq!(
            *s.desktop.log.borrow(),
            [
                vec![Down(Vk(17))],
                vec![Down(Vk(16)), Down(Vk(67)), Up(Vk(67)), Up(Vk(16))],
                vec![Up(Vk(17))],
            ]
        );
    }

    #[test]
    fn mouse_operations_restore_only_when_requested() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(Recorder::default(), &stop);
        for line in [
            r#"{"id":"4","op":"click","x":-5,"y":3,"button":"right","count":2,"restoreCursor":true}"#,
            r#"{"id":"5","op":"drag","x1":3,"y1":1,"x2":-20,"y2":2,"durationMs":0}"#,
            r#"{"id":"6","op":"scroll","x":0,"y":9,"dx":20,"dy":-300,"restoreCursor":true}"#,
        ] {
            assert_eq!(execute(&mut s, line)["ok"], true);
        }
        assert_eq!(s.desktop.restores, [(-500, 12); 2]);
        let right = Mouse(Button::Right);
        let left = Mouse(Button::Left);
        assert_eq!(
            s.desktop
                .log
                .borrow()
                .iter()
                .flatten()
                .copied()
                .collect::<Vec<_>>(),
            [
                Move((-5, 3)),
                Down(right),
                Up(right),
                Down(right),
                Up(right),
                Move((3, 1)),
                Down(left),
                Move((-20, 2)),
                Up(left),
                Move((0, 9)),
                Wheel {
                    horizontal: false,
                    delta: -300
                },
                Wheel {
                    horizontal: true,
                    delta: 20
                },
            ]
        );
    }

    #[test]
    fn interruption_stops_drag_and_releases_button() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(
            Recorder {
                interrupt_after_send: Some(&stop),
                ..Default::default()
            },
            &stop,
        );
        let response = execute(
            &mut s,
            r#"{"id":"5","op":"drag","x1":-5,"y1":2,"x2":40,"y2":9,"durationMs":20,"restoreCursor":true}"#,
        );
        assert_eq!(response["error"], "interrupted");
        assert!(s.held.is_empty());
        assert_eq!(s.desktop.log.borrow()[1], [Up(Mouse(Button::Left))]);
        assert_eq!(s.desktop.restores, [(-500, 12)]);
    }

    #[test]
    fn partial_send_releases_only_successfully_inserted_controls() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(
            Recorder {
                limit: Some(1),
                ..Default::default()
            },
            &stop,
        );
        let response = execute(&mut s, r#"{"id":"8","op":"press","keys":["ctrl","c"]}"#);
        assert_eq!(response["ok"], false);
        assert!(s.held.is_empty());
        assert_eq!(
            *s.desktop.log.borrow(),
            [vec![Down(Vk(17))], vec![Up(Vk(17))]]
        );
    }

    #[test]
    fn cancel_escape_and_eof_release_in_reverse_order() {
        for action in ["cancel", "escape", "eof"] {
            let desktop = Recorder::default();
            let log = desktop.log.clone();
            let signals = AtomicUsize::new(0);
            let (tx, rx) = mpsc::channel();
            let lines = r#"{"id":"9","op":"hold","key":"alt"}
{"id":"10","op":"hold","key":"mouse"}
"#;
            read_requests(lines.as_bytes(), &tx, &signals).unwrap();
            match action {
                // Deliver a cancel after the two holds have taken effect.
                "cancel" => tx
                    .send(Message::Request(
                        parse(r#"{"id":"11","op":"cancel_all"}"#).unwrap(),
                        0,
                    ))
                    .unwrap(),
                "escape" => tx.send(Message::Escape).unwrap(),
                _ => (),
            }
            tx.send(Message::Eof(Ok(()))).unwrap();
            let mut output = Vec::new();
            run(desktop, rx, &mut output, &signals).unwrap();
            let replies: Vec<Value> = output
                .lines()
                .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
                .collect();
            assert_eq!(replies[0], json!({"id":"9","ok":true}));
            assert_eq!(replies[1], json!({"id":"10","ok":true}));
            match action {
                "cancel" => assert_eq!(replies[2], json!({"id":"11","ok":true})),
                "escape" => assert_eq!(replies[2], json!({"event":"interrupt","kind":"escape"})),
                _ => assert_eq!(replies.len(), 2),
            }
            assert_eq!(
                *log.borrow(),
                [
                    vec![Down(Vk(18))],
                    vec![Down(Mouse(Button::Left))],
                    vec![Up(Mouse(Button::Left))],
                    vec![Up(Vk(18))],
                ]
            );
        }
    }

    #[test]
    fn piped_cancel_invalidates_queued_input_and_keeps_reply_order() {
        let signals = AtomicUsize::new(0);
        let (tx, rx) = mpsc::channel();
        let lines = br#"{"id":"a","op":"hold","key":"ctrl"}
{"id":"b","op":"drag","x1":0,"y1":0,"x2":4,"y2":4}
{"id":"c","op":"cancel_all"}
{"id":"d","op":"move","x":-20,"y":7}"#;
        read_requests(lines.as_slice(), &tx, &signals).unwrap();
        drop(tx);
        let desktop = Recorder::default();
        let log = desktop.log.clone();
        let mut output = Vec::new();
        run(desktop, rx, &mut output, &signals).unwrap();
        let replies: Vec<Value> = output
            .lines()
            .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
            .collect();
        assert_eq!(
            replies,
            [
                json!({"id":"a","ok":false,"error":"interrupted"}),
                json!({"id":"b","ok":false,"error":"interrupted"}),
                json!({"id":"c","ok":true}),
                json!({"id":"d","ok":true}),
            ]
        );
        assert_eq!(*log.borrow(), [vec![Move((-20, 7))]]);
    }

    #[test]
    fn escape_rejects_stale_work_but_allows_new_requests() {
        let stop = AtomicUsize::new(0);
        let mut s = Session::new(Recorder::default(), &stop);
        stop.fetch_add(1, Ordering::Release);
        let line = r#"{"id":"1","op":"hold","key":"ctrl"}"#;
        assert_eq!(execute(&mut s, line)["error"], "interrupted");
        assert!(s.desktop.log.borrow().is_empty());
        assert_eq!(s.response(parse(line).unwrap(), 1)["ok"], true);
        assert_eq!(s.held, [Vk(17)]);
    }

    #[test]
    fn escape_requires_two_distinct_presses_and_handles_clock_wrap() {
        let mut escape = EscapeTracker::default();
        assert!(!escape.update(true, 0, 0));
        assert!(!escape.update(true, 400, 0));
        assert!(!escape.update(false, 500, 0));
        assert!(!escape.update(true, 600, TAG));
        assert!(!escape.update(false, 620, TAG));
        assert!(escape.update(true, 1000, 0));
        assert!(!escape.update(false, 1100, 0));
        assert!(!escape.update(true, 1200, 0));
        assert!(!escape.update(false, 1500, 0));
        assert!(!escape.update(true, 2201, 0));
        assert!(!escape.update(false, 2201, 0));
        assert!(escape.update(true, 2201, 0));
        assert!(!escape.update(false, 2500, 0));
        assert!(!escape.update(true, u32::MAX - 100, 0));
        assert!(!escape.update(false, u32::MAX, 0));
        assert!(escape.update(true, 250, 0));
    }
}

#[cfg(test)]
mod protocol_tests {
    use super::*;

    #[test]
    fn takeover_ignores_injected_and_disabled_events_and_shares_one_throttle() {
        let mut throttle = Takeover::default();
        let t = Instant::now();
        assert!(!throttle.allow(false, false, 0, t));
        assert!(!throttle.allow(true, true, 0, t));
        assert!(!throttle.allow(true, false, TAG, t));
        assert!(throttle.allow(true, false, 0, t));
        assert!(!throttle.allow(true, false, 0, t + Duration::from_millis(399)));
        assert!(throttle.allow(true, false, 0, t + Duration::from_millis(400)));
        assert_eq!(
            takeover_event(None),
            json!({"event":"user_takeover","kind":"keyboard"})
        );
        assert_eq!(
            takeover_event(Some((-250, 42))),
            json!({"event":"user_takeover","kind":"mouse","x":-250,"y":42})
        );
    }

    #[test]
    fn ax_and_takeover_requests_use_camel_case_and_numeric_ids() {
        let tree = parse(r#"{"id":"1","op":"ax_tree","displayId":88,"ox":-100,"oy":40,"w":100,"h":60,"maxElements":3}"#).unwrap();
        let Command::AxTree {
            target,
            max_elements,
        } = tree.command
        else {
            panic!()
        };
        assert_eq!(target.display_id.as_deref(), Some("88"));
        assert_eq!(
            (target.ox, target.oy, target.w, target.h, max_elements),
            (Some(-100), Some(40), Some(100), Some(60), Some(3))
        );
        let press = parse(r#"{"id":"2","op":"ax_press","elementId":6}"#).unwrap();
        assert!(matches!(
            press.command,
            Command::AxPress {
                snapshot_id: None,
                element_id: 6
            }
        ));
        let set =
            parse(r#"{"id":"3","op":"ax_set_value","snapshotId":12,"elementId":6,"text":"a\n鱼"}"#)
                .unwrap();
        assert!(
            matches!(set.command,Command::AxSetValue {snapshot_id:Some(12),element_id:6,text} if text == "a\n鱼")
        );
        assert!(matches!(
            parse(r#"{"id":"4","op":"takeover_watch","enabled":false}"#)
                .unwrap()
                .command,
            Command::TakeoverWatch { enabled: false }
        ));
        assert!(parse(r#"{"id":"5","op":"takeover_watch"}"#).is_err());
        for line in [
            r#"{"id":"6","op":"ax_press"}"#,
            r#"{"id":"6","op":"ax_set_value","elementId":1}"#,
        ] {
            assert_eq!(
                parse(line).unwrap_err(),
                json!({"id":"6","ok":false,"fallback":true,"error":"invalidArguments"})
            );
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn mixed_ndjson_waits_do_not_block_input_and_errors_keep_ids() {
        let signals = AtomicUsize::new(0);
        let lines = br#"{"id":"wait","op":"screen_wait_settle","timeoutMs":60}
{"id":"cursor","op":"cursor"}
{"id":"press","op":"ax_press","elementId":1}
{"id":"set","op":"ax_set_value","elementId":1,"text":"test"}
{"id":"grab","op":"screen_grab"}
{"id":"stop","op":"screen_watch_stop"}"#;
        let (tx, rx) = mpsc::channel();
        read_requests(lines.as_slice(), &tx, &signals).unwrap();
        drop(tx);
        let mut out = Vec::new();
        run(platform::Device, rx, &mut out, &signals).unwrap();
        let replies: Vec<Value> = out
            .lines()
            .map(|line| serde_json::from_str(&line.unwrap()).unwrap())
            .collect();
        assert_eq!(replies.len(), 6);
        let index = |id: &str| replies.iter().position(|r| r["id"] == id).unwrap();
        assert!(index("cursor") < index("wait"));
        assert_eq!(replies[index("wait")]["changed"], false);
        assert!(replies[index("wait")]["elapsedMs"].as_u64().unwrap() >= 60);
        assert_eq!(replies[index("grab")]["error"], "unsupportedPlatform");
        assert_eq!(replies[index("stop")], json!({"id":"stop","ok":true}));
        for id in ["press", "set"] {
            assert_eq!(
                replies[index(id)],
                json!({"id":id,"ok":false,"fallback":true,"error":"staleSnapshot"})
            );
        }
    }
}
