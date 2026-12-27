//! The Studio panel: the Fractal Explorer drawn to the whole body the root gives it.
//!
//! The panel draws no chrome of its own. Its body is the viewport: every cell of the
//! given rect is a half-block showing two samples of the computed field, and the last
//! row carries the parameter readout over the picture. There is no composer, title bar,
//! tab strip or roster here; tabs and the pane frame belong to the dock.
//!
//! Keys change parameters (arrows pan, `+`/`-` zoom, `[`/`]` iterations, `f` family,
//! `p` palette, `r` reset); the registered actions do the same by name. Nothing here
//! emits an effect: the computation is the panel's own.

use keybinds::{Key, KeyInput, Mods};
use ratatui::buffer::Buffer;
use ratatui::layout::Rect;
use ratatui::style::{Color, Style};
use serde_json::Value;
use theorem_workbench_core::ids::{ActionId, ResourceRef};
use theorem_workbench_core::semantics::{Node, Role};
use theorem_workbench_core::stale::Binding;
use theorem_workbench_core::{Ctx, Panel, PanelMsg, ViewCtx};

use crate::explorer::{Explorer, Move, color};
use crate::fixed::decimal;
use crate::{VIEW, actions};

/// The upper half block: its foreground is the top sample, its background the bottom.
const HALF: &str = "\u{2580}";

#[derive(Debug)]
pub struct StudioPanel {
    explorer: Explorer,
    workspace: String,
}

impl StudioPanel {
    pub fn restore(state: &Value) -> Self {
        Self {
            explorer: Explorer::restore(state),
            workspace: state
                .get("workspace")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned(),
        }
    }

    pub fn explorer(&self) -> &Explorer {
        &self.explorer
    }

    fn resource(&self) -> ResourceRef {
        ResourceRef::Studio {
            workspace: self.workspace.clone(),
            view: VIEW.to_owned(),
        }
    }

    fn on_key(&mut self, key: KeyInput) -> bool {
        if key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT) {
            return false;
        }
        let mv = match key.key() {
            Key::Left => Move::PanLeft,
            Key::Right => Move::PanRight,
            Key::Up => Move::PanUp,
            Key::Down => Move::PanDown,
            Key::Char('+' | '=') => Move::ZoomIn,
            Key::Char('-' | '_') => Move::ZoomOut,
            Key::Char(']') => Move::MoreIterations,
            Key::Char('[') => Move::FewerIterations,
            Key::Char('f') => Move::Family,
            Key::Char('p') => Move::Palette,
            Key::Char('r') => Move::Reset,
            _ => return false,
        };
        self.explorer.apply(mv)
    }

    fn on_action(&mut self, id: &ActionId) -> bool {
        let mv = match id.as_str() {
            actions::PAN_LEFT => Move::PanLeft,
            actions::PAN_RIGHT => Move::PanRight,
            actions::PAN_UP => Move::PanUp,
            actions::PAN_DOWN => Move::PanDown,
            actions::ZOOM_IN => Move::ZoomIn,
            actions::ZOOM_OUT => Move::ZoomOut,
            actions::ITERATIONS_UP => Move::MoreIterations,
            actions::ITERATIONS_DOWN => Move::FewerIterations,
            actions::FAMILY => Move::Family,
            actions::PALETTE => Move::Palette,
            actions::RESET => Move::Reset,
            _ => return false,
        };
        self.explorer.apply(mv)
    }

    /// The readout: what the frame shows and the revision that produced it.
    pub fn readout(&self, width: u16, height: u16) -> String {
        let p = self.explorer.params();
        let digest = self
            .explorer
            .field(usize::from(width), usize::from(height) * 2)
            .digest();
        format!(
            " {} c={},{}i zoom {} iter {} palette {} rev {} fp {:08x} | arrows pan  +/- zoom  [ ] iter  f family  p palette  r reset",
            p.family.name(),
            decimal(p.re),
            decimal(p.im),
            p.level,
            p.max_iter,
            self.explorer.palette(),
            self.explorer.revision(),
            digest >> 32,
        )
    }
}

/// The readout cut to `width` cells on a whole key hint: a hint that does not fit is dropped
/// rather than drawn half ("f f"), so the parameters and `fp` are never followed by a
/// fragment. The parameters themselves are truncated only when the pane is narrower than they.
fn fit_readout(full: &str, width: usize) -> &str {
    // The readout is ASCII; anything else is left to the buffer's own clipping.
    if full.len() <= width || !full.is_ascii() {
        return full;
    }
    let Some(bar) = full.find(" | ") else {
        return &full[..width];
    };
    if width <= bar {
        return &full[..width];
    }
    // Hint segments are separated by two spaces; keep the whole ones that fit.
    let head = &full[..width];
    match head.rfind("  ") {
        Some(end) if end > bar => &full[..end],
        _ => &full[..bar],
    }
}

impl Panel for StudioPanel {
    fn update(&mut self, msg: PanelMsg, cx: &mut Ctx) {
        let changed = match msg {
            PanelMsg::Key(key) => self.on_key(key),
            PanelMsg::Action(id) => self.on_action(&id),
            PanelMsg::Workspace(identity) => {
                self.workspace = identity.workspace;
                false
            }
            _ => false,
        };
        if changed {
            cx.invalidate();
        }
    }

    fn view(&self, area: Rect, buf: &mut Buffer, cx: &ViewCtx) {
        let area = area.intersection(buf.area);
        if area.width == 0 || area.height == 0 {
            return;
        }
        let field = self
            .explorer
            .field(usize::from(area.width), usize::from(area.height) * 2);
        let palette = self.explorer.palette();
        let sample = |col: u16, row: usize| {
            let at = row * field.width + usize::from(col);
            let (r, g, b) = field
                .counts
                .get(at)
                .map_or((0, 0, 0), |n| color(palette, *n, field.max_iter));
            Color::Rgb(r, g, b)
        };
        for y in 0..area.height {
            for x in 0..area.width {
                let top = sample(x, usize::from(y) * 2);
                let bottom = sample(x, usize::from(y) * 2 + 1);
                if let Some(cell) = buf.cell_mut((area.x + x, area.y + y)) {
                    cell.set_symbol(HALF)
                        .set_style(Style::default().fg(top).bg(bottom));
                }
            }
        }
        // The readout sits over the bottom row of the picture.
        let row = area.y + area.height - 1;
        let style = cx.theme.text.patch(cx.theme.bg);
        let width = usize::from(area.width);
        for x in 0..area.width {
            if let Some(cell) = buf.cell_mut((area.x + x, row)) {
                cell.set_symbol(" ").set_style(style);
            }
        }
        buf.set_stringn(
            area.x,
            row,
            fit_readout(&self.readout(area.width, area.height), width),
            width,
            style,
        );
    }

    fn semantics(&self, area: Rect, _cx: &ViewCtx) -> Vec<Node> {
        let mut root = Node::new("studio", Role::Region, "Fractal Explorer", area);
        root.binding = self.resource();
        let mut status = Node::new(
            "studio/status",
            Role::Status,
            "Fractal Explorer parameters",
            Rect::new(
                area.x,
                area.y + area.height.saturating_sub(1),
                area.width,
                area.height.min(1),
            ),
        )
        .with_text(self.readout(area.width, area.height).trim());
        status.binding = self.resource();
        root.children.push(status.id.clone());
        vec![root, status]
    }

    fn serialize(&self) -> Value {
        let mut state = self.explorer.save();
        state["workspace"] = Value::String(self.workspace.clone());
        state
    }

    fn binding(&self) -> Option<Binding> {
        Some(Binding {
            resource: self.resource(),
            revision: None,
            generation: None,
        })
    }

    fn awaiting_confirmation(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::fit_readout;

    const FULL: &str = " Julia c=0,0i rev 7 fp 1e5ce2a5 | arrows pan  +/- zoom  f family";

    #[test]
    fn a_hint_is_kept_whole_or_dropped() {
        assert_eq!(fit_readout(FULL, FULL.len()), FULL);
        assert_eq!(
            fit_readout(FULL, 60),
            " Julia c=0,0i rev 7 fp 1e5ce2a5 | arrows pan  +/- zoom"
        );
        assert_eq!(
            fit_readout(FULL, 50),
            " Julia c=0,0i rev 7 fp 1e5ce2a5 | arrows pan"
        );
        assert_eq!(fit_readout(FULL, 40), " Julia c=0,0i rev 7 fp 1e5ce2a5");
        assert_eq!(fit_readout(FULL, 20), " Julia c=0,0i rev 7 ");
    }
}
