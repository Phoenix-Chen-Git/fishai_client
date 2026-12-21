// One worker owns all capture resources. The watch and the most recent
// one-off display have independent diff baselines and JPEG caches.
use super::{reply, Command, Request, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    #[serde(default, deserialize_with = "display_id")]
    pub display_id: Option<String>,
    pub ox: Option<i32>,
    pub oy: Option<i32>,
    pub w: Option<i32>,
    pub h: Option<i32>,
}

fn display_id<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<String>, D::Error> {
    match Option::<Value>::deserialize(d)? {
        None => Ok(None),
        Some(Value::String(s)) if !s.is_empty() => Ok(Some(s)),
        Some(Value::Number(n)) if n.is_i64() || n.is_u64() => Ok(Some(n.to_string())),
        _ => Err(serde::de::Error::custom("invalid displayId")),
    }
}

impl Target {
    pub fn has_bounds(&self) -> bool {
        self.ox.is_some() || self.oy.is_some() || self.w.is_some() || self.h.is_some()
    }

    pub fn matches_bounds(&self, r: Rect) -> bool {
        self.ox.is_none_or(|v| v == r.x)
            && self.oy.is_none_or(|v| v == r.y)
            && self.w.is_none_or(|v| v == r.w)
            && self.h.is_none_or(|v| v == r.h)
    }

    pub fn validate(&self) -> Result<()> {
        if self.w.is_some_and(|w| w <= 0) || self.h.is_some_and(|h| h <= 0) {
            return Err("invalidArguments");
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Start {
    #[serde(flatten)]
    target: Target,
    fps: Option<u32>,
    max_width: Option<i32>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Grab {
    #[serde(flatten)]
    target: Target,
    max_width: Option<i32>,
    quality: Option<f64>,
    crop: Option<Crop>,
    only_if_changed_since: Option<u64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Wait {
    since_seq: Option<u64>,
    timeout_ms: Option<u32>,
    settle_ms: Option<u32>,
}

impl Command {
    pub fn is_screen(&self) -> bool {
        matches!(
            self,
            Self::ScreenWatchStart(_)
                | Self::ScreenWatchStop
                | Self::ScreenGrab(_)
                | Self::ScreenWaitSettle(_)
        )
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
struct Crop {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Display {
    pub id: String,
    pub bounds: Rect,
}

impl Rect {
    fn overview(self, max_width: i32) -> (i32, i32) {
        let w = self.w.min(max_width);
        let h = (f64::from(self.h) * f64::from(w) / f64::from(self.w)).round() as i32;
        (w, h.max(1))
    }

    fn crop(self, crop: Crop) -> Result<Self> {
        // Round outwards so a subpixel selection still captures the edge pixel.
        fn axis(origin: i32, extent: i32, a: f64, span: f64) -> Result<(i32, i32)> {
            if !(a >= 0.0 && span > 0.0 && a + span <= 1000.0) {
                return Err("invalidArguments");
            }
            let lo = (a * f64::from(extent) / 1000.0).floor() as i32;
            let hi = ((a + span) * f64::from(extent) / 1000.0).ceil() as i32;
            if hi <= lo {
                return Err("invalidArguments");
            }
            Ok((origin.checked_add(lo).ok_or("invalidArguments")?, hi - lo))
        }
        let (x, w) = axis(self.x, self.w, crop.x, crop.w)?;
        let (y, h) = axis(self.y, self.h, crop.y, crop.h)?;
        Ok(Self { x, y, w, h })
    }
}

// The returned bytes are a top-down 32-bit BGRX DIB. The source keeps its
// bitmap selected and alive until the next sample or the slot is dropped.
pub trait Capture: Default {
    fn resolve(target: &Target) -> Result<Display>;
    fn sample(&mut self, area: Rect, size: (i32, i32)) -> Result<&[u8]>;
    fn jpeg(&self, quality: u32) -> Result<Vec<u8>>;
}

#[cfg(not(windows))]
#[derive(Default)]
pub struct Unsupported;

#[cfg(not(windows))]
impl Capture for Unsupported {
    fn resolve(_: &Target) -> Result<Display> {
        Err("unsupportedPlatform")
    }
    fn sample(&mut self, _: Rect, _: (i32, i32)) -> Result<&[u8]> {
        Err("unsupportedPlatform")
    }
    fn jpeg(&self, _: u32) -> Result<Vec<u8>> {
        Err("unsupportedPlatform")
    }
}

const GRID_W: usize = 256;
const GRID_H: usize = 160;
const GRID_SIZE: usize = GRID_W * GRID_H;

#[derive(Default)]
struct Luma(Vec<u8>);

impl Luma {
    fn update(&mut self, bgrx: &[u8], (w, h): (i32, i32)) -> Result<bool> {
        let (w, h) = (w as usize, h as usize);
        if w == 0 || h == 0 || w.checked_mul(h).and_then(|n| n.checked_mul(4)) != Some(bgrx.len()) {
            return Err("captureFailed");
        }
        let first = self.0.is_empty();
        self.0.resize(GRID_SIZE, 0);
        let mut changes = 0;
        for y in 0..GRID_H {
            let row = ((2 * y + 1) * h / (2 * GRID_H)) * w;
            for x in 0..GRID_W {
                let p = (row + (2 * x + 1) * w / (2 * GRID_W)) * 4;
                let gray = ((29 * u32::from(bgrx[p])
                    + 150 * u32::from(bgrx[p + 1])
                    + 77 * u32::from(bgrx[p + 2])
                    + 128)
                    >> 8) as u8;
                let previous = &mut self.0[y * GRID_W + x];
                changes += usize::from(previous.abs_diff(gray) > 8);
                *previous = gray;
            }
        }
        // Match the macOS gate: more than 0.35% of samples must cross 8 levels.
        Ok(first || changes > GRID_SIZE * 35 / 10_000)
    }
}

struct Jpeg {
    size: (i32, i32),
    quality: u32,
    bytes: Vec<u8>,
}

struct Slot<C> {
    source: C,
    display: Display,
    width: i32,
    luma: Luma,
    seq: u64,
    changed_at_ms: u64,
    captured_at: u64,
    jpeg: Option<Jpeg>,
    valid: bool,
}

fn timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

impl<C: Capture> Slot<C> {
    fn new(display: Display, width: i32) -> Self {
        Self {
            source: C::default(),
            display,
            width,
            luma: Luma::default(),
            seq: 0,
            changed_at_ms: 0,
            captured_at: 0,
            jpeg: None,
            valid: false,
        }
    }

    fn sample(&mut self, sequence: &mut u64) -> Result<()> {
        self.valid = false;
        let bounds = self.display.bounds;
        let size = bounds.overview(self.width);
        let pixels = self.source.sample(bounds, size)?;
        let changed = self.luma.update(pixels, size)?;
        self.captured_at = timestamp();
        if changed {
            *sequence += 1;
            self.seq = *sequence;
            self.changed_at_ms = self.captured_at.max(self.changed_at_ms);
            self.jpeg = None;
        }
        self.valid = true;
        Ok(())
    }

    fn grab(&mut self, grab: Grab) -> Result<Value> {
        let bounds = self.display.bounds;
        let mut value = json!({"seq":self.seq, "capturedAt":self.captured_at,
            "changedAtMs":self.changed_at_ms, "displayId":self.display.id});
        if grab.crop.is_none() && grab.only_if_changed_since.is_some_and(|s| self.seq <= s) {
            value["unchanged"] = json!(true);
            return Ok(value);
        }

        let quality = (grab
            .quality
            .unwrap_or(if grab.crop.is_some() { 0.82 } else { 0.72 })
            * 100.0)
            .round() as u32;
        let size;
        let bytes;
        let data = if let Some(crop) = grab.crop {
            let area = bounds.crop(crop)?;
            size = (area.w, area.h);
            // A crop is an independent native-resolution capture, never an
            // enlargement of the overview or a change to its diff baseline.
            let mut source = C::default();
            source.sample(area, size)?;
            bytes = source.jpeg(quality)?;
            value["crop"] = json!(crop);
            value["capturedAt"] = json!(timestamp());
            &bytes
        } else {
            size = bounds.overview(grab.max_width.unwrap_or(self.width));
            if self
                .jpeg
                .as_ref()
                .is_none_or(|j| (j.size, j.quality) != (size, quality))
            {
                let bytes = if size == bounds.overview(self.width) {
                    self.source.jpeg(quality)?
                } else {
                    let mut source = C::default();
                    source.sample(bounds, size)?;
                    source.jpeg(quality)?
                };
                self.jpeg = Some(Jpeg {
                    size,
                    quality,
                    bytes,
                });
            }
            &self.jpeg.as_ref().unwrap().bytes
        };
        value["origin"] = json!({"x":bounds.x,"y":bounds.y});
        value["displaySize"] = json!({"width":bounds.w,"height":bounds.h});
        value["shotSize"] = json!({"width":size.0,"height":size.1});
        value["coordSpace"] = json!("norm1000");
        value["mimeType"] = json!("image/jpeg");
        value["byteLength"] = json!(data.len());
        value["base64"] = Value::String(STANDARD.encode(data));
        Ok(value)
    }
}

struct Watch<C> {
    slot: Slot<C>,
    period: Duration,
    next: Instant,
}

struct Pending {
    id: String,
    since: u64,
    start: Instant,
    deadline: Instant,
    settle: Duration,
}

struct Observation {
    seq: u64,
    at: Instant,
}

impl Observation {
    fn update(&mut self, seq: u64) {
        if seq > self.seq {
            self.seq = seq;
            self.at = Instant::now();
        }
    }

    fn wake(&self, wait: &Pending) -> Instant {
        if self.seq > wait.since {
            wait.deadline.min(self.at + wait.settle)
        } else {
            wait.deadline
        }
    }
}

struct Screens<C> {
    watch: Option<Watch<C>>,
    cold: Option<Slot<C>>,
    sequence: u64,
    observed: Observation,
}

impl<C: Capture> Screens<C> {
    fn start(&mut self, start: Start) -> Result<Value> {
        let fps = start.fps.unwrap_or(4);
        let width = start.max_width.unwrap_or(896);
        if !(1..=60).contains(&fps) || width <= 0 {
            return Err("invalidArguments");
        }
        start.target.validate()?;
        let mut slot = Slot::<C>::new(C::resolve(&start.target)?, width);
        slot.sample(&mut self.sequence)?;
        self.observed.update(slot.seq);
        let period = Duration::from_nanos(1_000_000_000 / u64::from(fps));
        self.watch = Some(Watch {
            slot,
            period,
            next: Instant::now() + period,
        });
        self.cold = None;
        Ok(json!({"seq":self.sequence,"backend":"gdi"}))
    }

    fn grab(&mut self, grab: Grab) -> Result<Value> {
        if grab.max_width.is_some_and(|w| w <= 0)
            || grab.quality.is_some_and(|q| !(0.0..=1.0).contains(&q))
        {
            return Err("invalidArguments");
        }
        grab.target.validate()?;
        // The bridge normally repeats the watch target on every grab. Reuse
        // the resolved physical monitor, including for an omitted target.
        let display = match &self.watch {
            Some(watch)
                if grab
                    .target
                    .display_id
                    .as_ref()
                    .is_none_or(|id| id == &watch.slot.display.id)
                    && (!grab.target.has_bounds()
                        || grab.target.matches_bounds(watch.slot.display.bounds)) =>
            {
                watch.slot.display.clone()
            }
            _ => C::resolve(&grab.target)?,
        };
        if let Some(watch) = self.watch.as_mut().filter(|w| w.slot.display == display) {
            if !watch.slot.valid {
                watch.slot.sample(&mut self.sequence)?;
                self.observed.update(watch.slot.seq);
            }
            return watch.slot.grab(grab);
        }
        if self.cold.as_ref().is_none_or(|s| s.display != display) {
            self.cold = Some(Slot::new(display, grab.max_width.unwrap_or(896)));
        }
        let slot = self.cold.as_mut().unwrap();
        slot.sample(&mut self.sequence)?;
        if self.watch.is_none() {
            self.observed.update(slot.seq);
        }
        slot.grab(grab)
    }
}

pub fn serve<C: Capture>(
    rx: Receiver<Request>,
    emit: impl Fn(Value) -> io::Result<()>,
) -> io::Result<()> {
    let mut screens = Screens::<C> {
        watch: None,
        cold: None,
        sequence: 0,
        observed: Observation {
            seq: 0,
            at: Instant::now(),
        },
    };
    let mut waits = Vec::<Pending>::new();
    let mut closed = false;
    loop {
        if let Some(watch) = &mut screens.watch {
            if Instant::now() >= watch.next {
                if watch.slot.sample(&mut screens.sequence).is_ok() {
                    screens.observed.update(watch.slot.seq);
                }
                watch.next = Instant::now() + watch.period;
            }
        }
        let now = Instant::now();
        let mut wake = screens.watch.as_ref().map(|w| w.next);
        for i in (0..waits.len()).rev() {
            let due = screens.observed.wake(&waits[i]);
            if now >= due {
                let wait = waits.swap_remove(i);
                let seq = screens.observed.seq;
                emit(reply(
                    wait.id,
                    Ok(json!({"changed":seq>wait.since,"seq":seq,
                    "elapsedMs":now.duration_since(wait.start).as_millis() as u64})),
                ))?;
            } else {
                wake = Some(wake.map_or(due, |t| t.min(due)));
            }
        }
        // With piped stdin, release held input immediately on EOF (in dispatch)
        // but still finish accepted waits using their original deadlines.
        if closed {
            if waits.is_empty() {
                return Ok(());
            }
            std::thread::sleep(wake.unwrap().saturating_duration_since(Instant::now()));
            continue;
        }
        let request = match wake {
            Some(t) => rx.recv_timeout(t.saturating_duration_since(Instant::now())),
            None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        let Request { id, command } = match request {
            Ok(r) => r,
            Err(RecvTimeoutError::Timeout) => continue,
            Err(RecvTimeoutError::Disconnected) => {
                closed = true;
                continue;
            }
        };
        let result = match command {
            Command::ScreenWatchStart(start) => screens.start(start),
            Command::ScreenWatchStop => {
                screens.watch = None;
                screens.cold = None;
                Ok(json!({}))
            }
            Command::ScreenGrab(grab) => screens.grab(grab),
            Command::ScreenWaitSettle(wait) => {
                let start = Instant::now();
                waits.push(Pending {
                    id,
                    start,
                    since: wait.since_seq.unwrap_or(screens.observed.seq),
                    deadline: start + Duration::from_millis(wait.timeout_ms.unwrap_or(900).into()),
                    settle: Duration::from_millis(wait.settle_ms.unwrap_or(110).into()),
                });
                continue;
            }
            _ => Err("unknownOperation"),
        };
        emit(reply(id, result))?;
    }
}

// Electron uses Chromium's PersistentHash (SuperFastHash) over the ASCII
// adapter/target name, falling back to the GDI device name without a path.
// See chromium/src/ui/display/win/display_info.cc.
#[cfg(any(windows, test))]
pub fn chromium_id(name: &str) -> u32 {
    let mut h = name.len() as u32;
    let mut chunks = name.as_bytes().chunks_exact(4);
    let word = |b: &[u8]| u32::from(u16::from_le_bytes([b[0], b[1]]));
    for b in &mut chunks {
        h = h.wrapping_add(word(b));
        h ^= (h << 16) ^ (word(&b[2..]) << 11);
        h = h.wrapping_add(h >> 11);
    }
    let tail = chunks.remainder();
    match tail.len() {
        3 => {
            h = h.wrapping_add(word(tail));
            h ^= (h << 16) ^ (u32::from(tail[2]) << 18);
            h = h.wrapping_add(h >> 11);
        }
        2 => {
            h = h.wrapping_add(word(tail));
            h ^= h << 11;
            h = h.wrapping_add(h >> 17);
        }
        1 => {
            h = h.wrapping_add(u32::from(tail[0]));
            h ^= h << 10;
            h = h.wrapping_add(h >> 1);
        }
        _ => {}
    }
    for (left, right) in [(3, 5), (4, 17), (25, 6)] {
        h ^= h << left;
        h = h.wrapping_add(h >> right);
    }
    h
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse;
    use std::{cell::Cell, sync::mpsc, thread};

    #[test]
    fn luma_gate_matches_threshold_and_ignores_alpha() {
        let mut luma = Luma::default();
        let shape = (256, 160);
        let mut pixels = vec![0; GRID_SIZE * 4];
        assert!(luma.update(&pixels, shape).unwrap());
        assert_eq!(luma.0.len(), 40960);
        assert!(!luma.update(&pixels, shape).unwrap());
        for alpha in pixels.iter_mut().skip(3).step_by(4) {
            *alpha = 255;
        }
        assert!(!luma.update(&pixels, shape).unwrap());
        pixels.fill(8);
        assert!(!luma.update(&pixels, shape).unwrap());
        pixels[..143 * 4].fill(17);
        assert!(!luma.update(&pixels, shape).unwrap());
        pixels[..144 * 4].fill(40);
        assert!(luma.update(&pixels, shape).unwrap());
        assert!(!luma.update(&pixels, shape).unwrap());
        assert!(luma.update(&[0, 0, 255, 0], (1, 1)).unwrap());
        assert!(luma.0.iter().all(|&x| x == 77));
        assert_eq!(luma.update(&[0; 3], (1, 1)), Err("captureFailed"));
        assert_eq!(luma.update(&[], (0, 1)), Err("captureFailed"));
    }

    const DISPLAY: Rect = Rect {
        x: -1920,
        y: 120,
        w: 1920,
        h: 1080,
    };

    #[test]
    fn overview_preserves_aspect_and_crop_rounds_outward_at_native_resolution() {
        assert_eq!(DISPLAY.overview(896), (896, 504));
        assert_eq!(DISPLAY.overview(4096), (1920, 1080));
        assert_eq!(
            Rect {
                w: 600,
                h: 1000,
                ..DISPLAY
            }
            .overview(300),
            (300, 500)
        );
        let crop = Crop {
            x: 250.,
            y: 500.,
            w: 750.,
            h: 500.,
        };
        assert_eq!(
            DISPLAY.crop(crop),
            Ok(Rect {
                x: -1440,
                y: 660,
                w: 1440,
                h: 540
            })
        );
        assert_eq!(
            DISPLAY.crop(Crop {
                x: 999.9,
                y: 999.9,
                w: 0.1,
                h: 0.1
            }),
            Ok(Rect {
                x: -1,
                y: 1199,
                w: 1,
                h: 1
            })
        );
        for bad in [
            Crop { x: -1., ..crop },
            Crop { y: 501., ..crop },
            Crop { w: 0., ..crop },
            Crop { w: 751., ..crop },
            Crop {
                h: f64::NAN,
                ..crop
            },
        ] {
            assert_eq!(DISPLAY.crop(bad), Err("invalidArguments"));
        }
    }

    #[test]
    fn chromium_monitor_ids_cover_all_remainder_lengths() {
        for (name, id) in [
            (r"\\.\DISPLAY1", 2528732444),
            ("1/0/0", 988446397),
            ("12/0/1", 2661032973),
            ("1234/0/5", 2567662047),
            ("22022/-2/142", 1778728186),
        ] {
            assert_eq!(chromium_id(name), id);
        }
    }

    fn start(line: &str) -> Start {
        let Command::ScreenWatchStart(start) = parse(line).unwrap().command else {
            panic!()
        };
        start
    }
    fn grab(line: &str) -> Grab {
        let Command::ScreenGrab(grab) = parse(line).unwrap().command else {
            panic!()
        };
        grab
    }

    #[test]
    fn screen_wire_formats_and_argument_errors() {
        let s = start(
            r#"{"id":"1","op":"screen_watch_start","displayId":"47","ox":-1920,"oy":120,"w":1920,"h":1080,"fps":7,"maxWidth":700}"#,
        );
        assert_eq!(
            (
                s.target.display_id.as_deref(),
                s.target.ox,
                s.target.oy,
                s.fps,
                s.max_width
            ),
            (Some("47"), Some(-1920), Some(120), Some(7), Some(700))
        );
        let g = grab(
            r#"{"id":"2","op":"screen_grab","displayId":-1,"quality":0.5,"maxWidth":720,"onlyIfChangedSince":18446744073709551615}"#,
        );
        assert_eq!(
            (
                g.target.display_id.as_deref(),
                g.quality,
                g.max_width,
                g.only_if_changed_since
            ),
            (Some("-1"), Some(0.5), Some(720), Some(u64::MAX))
        );
        let Command::ScreenWaitSettle(wait) = parse(
            r#"{"id":"3","op":"screen_wait_settle","sinceSeq":11,"timeoutMs":987,"settleMs":70}"#,
        )
        .unwrap()
        .command
        else {
            panic!()
        };
        assert_eq!(
            (wait.since_seq, wait.timeout_ms, wait.settle_ms),
            (Some(11), Some(987), Some(70))
        );
        for bad in [
            r#"{"id":"4","op":"screen_grab","crop":{"x":2}}"#,
            r#"{"id":"4","op":"screen_watch_start","displayId":false}"#,
            r#"{"id":"4","op":"screen_wait_settle","sinceSeq":-1}"#,
        ] {
            assert_eq!(parse(bad).unwrap_err()["error"], "invalidArguments");
        }
    }

    // Synthetic camera: the first sample is black. The next one changes,
    // then all subsequent samples are stable. Never calls a native API.
    #[derive(Default)]
    struct Camera {
        pixels: Vec<u8>,
        samples: usize,
        encodes: Cell<usize>,
    }

    impl Capture for Camera {
        fn resolve(t: &Target) -> Result<Display> {
            Ok(Display {
                id: t.display_id.clone().unwrap_or_else(|| "main".into()),
                bounds: DISPLAY,
            })
        }
        fn sample(&mut self, _: Rect, (w, h): (i32, i32)) -> Result<&[u8]> {
            self.samples += 1;
            self.pixels.resize((w * h * 4) as usize, 0);
            if self.samples >= 2 {
                self.pixels.fill(255);
            }
            Ok(&self.pixels)
        }
        fn jpeg(&self, quality: u32) -> Result<Vec<u8>> {
            self.encodes.set(self.encodes.get() + 1);
            Ok(vec![0xff, 0xd8, quality as u8, self.pixels[0], 0xff, 0xd9])
        }
    }

    fn screens() -> Screens<Camera> {
        Screens {
            watch: None,
            cold: None,
            sequence: 0,
            observed: Observation {
                seq: 0,
                at: Instant::now(),
            },
        }
    }

    #[test]
    fn watched_frames_skip_encoding_cache_by_quality_and_serve_native_crops() {
        let mut s = screens();
        let start = s
            .start(start(r#"{"id":"s","op":"screen_watch_start"}"#))
            .unwrap();
        assert_eq!(start, json!({"backend":"gdi","seq":1}));
        let watch = s.watch.as_ref().unwrap();
        assert_eq!(watch.period, Duration::from_millis(250));
        let gated = s
            .grab(grab(
                r#"{"id":"g","op":"screen_grab","onlyIfChangedSince":1}"#,
            ))
            .unwrap();
        assert_eq!(gated["unchanged"], true);
        assert!(gated.get("base64").is_none());
        assert_eq!(s.watch.as_ref().unwrap().slot.source.encodes.get(), 0);
        let overview = || grab(r#"{"id":"g","op":"screen_grab"}"#);
        let frame = s.grab(overview()).unwrap();
        assert_eq!(frame["origin"], json!({"x":-1920,"y":120}));
        assert_eq!(frame["displaySize"], json!({"width":1920,"height":1080}));
        assert_eq!(frame["shotSize"], json!({"width":896,"height":504}));
        assert_eq!(
            frame["base64"],
            STANDARD.encode([255, 216, 72, 0, 255, 217])
        );
        assert_eq!(frame["byteLength"], 6);
        assert_eq!(frame["changedAtMs"], frame["capturedAt"]);
        assert_eq!(s.grab(overview()).unwrap(), frame);
        assert_eq!(s.watch.as_ref().unwrap().slot.source.encodes.get(), 1);
        let jpeg = s
            .grab(grab(r#"{"id":"g","op":"screen_grab","quality":0.9}"#))
            .unwrap();
        assert_ne!(jpeg["base64"], frame["base64"]);
        let crop = s.grab(grab(r#"{"id":"c","op":"screen_grab","maxWidth":32,"onlyIfChangedSince":1,"crop":{"x":0,"y":0,"w":750,"h":500}}"#)).unwrap();
        assert_eq!(crop["shotSize"], json!({"width":1440,"height":540}));
        assert_eq!(crop["crop"]["w"], 750.0);
        assert_eq!(crop["seq"], 1);
        assert_eq!(s.watch.as_ref().unwrap().slot.source.samples, 1);
        assert_eq!(s.watch.as_ref().unwrap().slot.source.encodes.get(), 2);
    }

    #[test]
    fn cold_grabs_diff_and_other_displays_do_not_wake_the_watch() {
        let mut s = screens();
        let request = || grab(r#"{"id":"g","op":"screen_grab","onlyIfChangedSince":1}"#);
        assert_eq!(s.grab(request()).unwrap()["seq"], 1);
        let next = s.grab(request()).unwrap();
        assert_eq!(next["seq"], 2);
        assert_eq!(
            next["base64"],
            STANDARD.encode([255, 216, 72, 255, 255, 217])
        );
        let same = s
            .grab(grab(
                r#"{"id":"g","op":"screen_grab","onlyIfChangedSince":2}"#,
            ))
            .unwrap();
        assert_eq!(same["unchanged"], true);
        let start = || start(r#"{"id":"s","op":"screen_watch_start","displayId":"secondary"}"#);
        assert_eq!(s.start(start()).unwrap()["seq"], 3);
        let other = s
            .grab(grab(
                r#"{"id":"g","op":"screen_grab","displayId":"another"}"#,
            ))
            .unwrap();
        assert_eq!(other["seq"], 4);
        assert_eq!(s.observed.seq, 3);
        assert_eq!(s.grab(request()).unwrap()["seq"], 3);
        assert_eq!(s.start(start()).unwrap()["seq"], 5);
    }

    #[test]
    fn validates_fps_quality_bounds_and_width_before_capture() {
        let mut s = screens();
        for line in [
            r#"{"id":"s","op":"screen_watch_start","fps":0}"#,
            r#"{"id":"s","op":"screen_watch_start","fps":61}"#,
            r#"{"id":"s","op":"screen_watch_start","maxWidth":0}"#,
        ] {
            assert_eq!(s.start(start(line)), Err("invalidArguments"));
        }
        for line in [
            r#"{"id":"s","op":"screen_grab","quality":1.01}"#,
            r#"{"id":"s","op":"screen_grab","h":-2}"#,
            r#"{"id":"s","op":"screen_grab","maxWidth":0}"#,
        ] {
            assert_eq!(s.grab(grab(line)), Err("invalidArguments"));
        }
        assert_eq!(s.sequence, 0);
    }

    #[test]
    fn worker_serves_grabs_during_wait_and_reports_change_then_timeout() {
        let (tx, rx) = mpsc::channel();
        let (out, values) = mpsc::channel();
        let worker = thread::spawn(move || {
            serve::<Camera>(rx, |v| {
                out.send(v).unwrap();
                Ok(())
            })
        });
        let send = |s| tx.send(parse(s).unwrap()).unwrap();
        let receive = || values.recv_timeout(Duration::from_secs(3)).unwrap();
        send(r#"{"id":"s","op":"screen_watch_start","fps":30}"#);
        send(
            r#"{"id":"wait","op":"screen_wait_settle","sinceSeq":1,"timeoutMs":1500,"settleMs":35}"#,
        );
        send(r#"{"id":"grab","op":"screen_grab"}"#);
        assert_eq!(receive()["id"], "s");
        assert_eq!(receive()["id"], "grab");
        let settled = receive();
        assert_eq!(settled["id"], "wait");
        assert_eq!(settled["changed"], true);
        assert_eq!(settled["seq"], 2);
        assert!(settled["elapsedMs"].as_u64().unwrap() >= 35);
        send(r#"{"id":"wait2","op":"screen_wait_settle","timeoutMs":25}"#);
        let timeout = receive();
        assert_eq!(timeout["changed"], false);
        assert!(timeout["elapsedMs"].as_u64().unwrap() >= 25);
        send(r#"{"id":"stop","op":"screen_watch_stop"}"#);
        send(r#"{"id":"restart","op":"screen_watch_start"}"#);
        assert_eq!(receive(), json!({"id":"stop","ok":true}));
        assert_eq!(receive()["seq"], 3);
        drop(tx);
        worker.join().unwrap().unwrap();
    }
}
