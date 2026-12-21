use super::{screen::Target, Result};
use serde_json::Value;

#[cfg(any(windows, test))]
use super::screen::Rect;
#[cfg(any(windows, test))]
use serde_json::json;

// A handle is never exposed on the wire. IDs index the latest table only.
// Retain enough identity to reject a reused HWND or a changed control type.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Handle {
    pub hwnd: usize,
    pub root: usize,
    pub pid: u32,
    pub control_id: i32,
    pub kind: Kind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    #[cfg(any(windows, test))]
    Button(&'static str),
    Edit,
    #[cfg(any(windows, test))]
    Other(&'static str),
}

#[derive(Default)]
pub struct Store {
    id: u64,
    handles: Vec<Handle>,
}

impl Store {
    fn invalidate(&mut self) {
        self.id += 1;
        self.handles.clear();
    }

    pub fn tree(&mut self, target: Target, limit: usize) -> Result<Value> {
        // Invalidate before discovery, even when the next read fails.
        self.invalidate();
        target.validate()?;
        #[cfg(windows)]
        {
            let tree = crate::win32::read_tree(&target, limit)?;
            self.handles = tree.handles;
            Ok(json!({"snapshotId":self.id,"app":tree.app,"pid":tree.pid,
                "windowTitle":tree.title,"elements":tree.elements,
                "textSummary":tree.summary,"coordSpace":"norm1000"}))
        }
        #[cfg(not(windows))]
        {
            let _ = limit;
            Err("unsupportedPlatform")
        }
    }

    fn lookup(&self, snapshot: Option<u64>, id: usize) -> Result<Handle> {
        if snapshot.is_some_and(|n| n != self.id) {
            return Err("staleSnapshot");
        }
        self.handles
            .get(id.checked_sub(1).ok_or("staleSnapshot")?)
            .copied()
            .ok_or("staleSnapshot")
    }

    pub fn act(&self, snapshot: Option<u64>, id: usize, text: Option<&str>) -> Result<Value> {
        let handle = self.lookup(snapshot, id)?;
        if let Some(text) = text {
            if handle.kind != Kind::Edit || text.contains('\0') {
                return Err("axNotSettable");
            }
        }
        #[cfg(windows)]
        {
            crate::win32::act(handle, text)?;
            Ok(json!({"usedBackground":true}))
        }
        #[cfg(not(windows))]
        Err("unsupportedPlatform")
    }
}

#[cfg(any(windows, test))]
pub fn classify(class: &str, style: i32) -> Option<Kind> {
    // Only standard, writable Edit controls are eligible. Never read their
    // current contents, including when constructing labels or the summary.
    const ES_PASSWORD: i32 = 0x0020;
    const ES_READONLY: i32 = 0x0800;
    match class {
        "edit" if style & (ES_PASSWORD | ES_READONLY) == 0 => Some(Kind::Edit),
        "button" => match style & 0x0f {
            7 => None, // BS_GROUPBOX
            2 | 3 | 5 | 6 => Some(Kind::Button("AXCheckBox")),
            4 | 9 => Some(Kind::Button("AXRadioButton")),
            _ => Some(Kind::Button("AXButton")),
        },
        "combobox" => Some(Kind::Other("AXComboBox")),
        "listbox" | "syslistview32" => Some(Kind::Other("AXList")),
        "systabcontrol32" => Some(Kind::Other("AXTab")),
        "msctls_trackbar32" => Some(Kind::Other("AXSlider")),
        "syslink" => Some(Kind::Other("AXLink")),
        _ => None,
    }
}

#[cfg(any(windows, test))]
pub fn normalized(bounds: Rect, rect: Rect) -> Option<[f64; 6]> {
    fn axis(a: i32, size: i32, p: i32, len: i32) -> Option<(f64, f64)> {
        if size <= 0 || len <= 0 {
            return None;
        }
        let start = f64::from(p) - f64::from(a);
        let end = (start + f64::from(len)).min(f64::from(size));
        let start = start.max(0.0);
        let scale = 1000.0 / f64::from(size);
        (end > start).then_some((start * scale, (end - start) * scale))
    }
    let (x, w) = axis(bounds.x, bounds.w, rect.x, rect.w)?;
    let (y, h) = axis(bounds.y, bounds.h, rect.y, rect.h)?;
    Some([x, y, w, h, x + w / 2.0, y + h / 2.0])
}

#[cfg(any(windows, test))]
pub fn element(id: usize, kind: Kind, label: &str, [x, y, w, h, cx, cy]: [f64; 6]) -> Value {
    let (role, actions): (_, &[&str]) = match kind {
        Kind::Button(role) => (role, &["AXPress"]),
        Kind::Edit => ("AXTextField", &["AXSetValue"]),
        Kind::Other(role) => (role, &[]),
    };
    json!({"id":id,"role":role,"label":label.chars().take(200).collect::<String>(),
           "x":x,"y":y,"w":w,"h":h,"cx":cx,"cy":cy,"actions":actions})
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clips_to_monitor_before_normalizing_even_with_negative_origins() {
        let bounds = Rect {
            x: -2000,
            y: -100,
            w: 2000,
            h: 1000,
        };
        let control = Rect {
            x: -2100,
            y: 800,
            w: 300,
            h: 400,
        };
        assert_eq!(
            normalized(bounds, control),
            Some([0., 900., 100., 100., 50., 950.])
        );
        assert_eq!(
            normalized(bounds, bounds),
            Some([0., 0., 1000., 1000., 500., 500.])
        );
        for x in [0, i32::MAX, -2300, i32::MIN] {
            assert_eq!(normalized(bounds, Rect { x, ..control }), None);
        }
        assert_eq!(normalized(bounds, Rect { h: 0, ..control }), None);
    }

    #[test]
    fn skips_password_readonly_custom_edits_and_group_boxes() {
        assert_eq!(classify("edit", 0x5000_0020), None);
        assert_eq!(classify("edit", 0x0800), None);
        assert_eq!(classify("richedit50w", 0), None);
        assert_eq!(classify("button", 7), None);
        assert_eq!(classify("edit", 0x004), Some(Kind::Edit));
        assert_eq!(classify("button", 3), Some(Kind::Button("AXCheckBox")));
        assert_eq!(classify("combobox", 0), Some(Kind::Other("AXComboBox")));
    }

    #[test]
    fn elements_serialize_actions_and_public_geometry_only() {
        let rect = [5., 10., 20., 40., 15., 30.];
        let button = element(1, Kind::Button("AXButton"), "保存\n\"file\"", rect);
        assert_eq!(
            button,
            json!({"id":1,"role":"AXButton","label":"保存\n\"file\"",
            "actions":["AXPress"],"x":5.0,"y":10.0,"w":20.0,"h":40.0,"cx":15.0,"cy":30.0})
        );
        assert!(!button.to_string().contains('\n'));
        let edit = element(2, Kind::Edit, &"🚀".repeat(205), rect);
        assert_eq!(edit["actions"], json!(["AXSetValue"]));
        assert_eq!(edit["label"].as_str().unwrap().chars().count(), 200);
        assert_eq!(
            element(3, Kind::Other("AXList"), "", rect)["actions"],
            json!([])
        );
    }

    #[test]
    fn snapshot_lookup_is_one_based_and_invalidated_even_on_failed_refresh() {
        let mut store = Store::default();
        let handle = Handle {
            hwnd: 123,
            root: 456,
            pid: 4,
            control_id: 8,
            kind: Kind::Button("AXButton"),
        };
        store.invalidate();
        store.handles.push(handle);
        assert_eq!(store.lookup(Some(1), 1), Ok(handle));
        assert_eq!(store.lookup(None, 1), Ok(handle));
        for id in [0, 2, usize::MAX] {
            assert_eq!(store.lookup(None, id), Err("staleSnapshot"));
        }
        assert_eq!(store.act(Some(1), 1, Some("secret")), Err("axNotSettable"));
        let invalid = Target {
            w: Some(0),
            ..Default::default()
        };
        assert_eq!(store.tree(invalid, 48), Err("invalidArguments"));
        assert_eq!(store.lookup(None, 1), Err("staleSnapshot"));
        store.handles.push(Handle {
            kind: Kind::Edit,
            ..handle
        });
        assert_eq!(store.lookup(Some(1), 1), Err("staleSnapshot"));
        assert_eq!(store.lookup(Some(2), 1).unwrap().kind, Kind::Edit);
        assert_eq!(store.act(None, 1, Some("a\0b")), Err("axNotSettable"));
    }
}
