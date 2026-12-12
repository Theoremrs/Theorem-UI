// SOURCING: Adapted from CADrs `crates/cadrs_app/src/camera.rs` and
// `crates/cadrs_app/src/ground_grid.rs` at commit `ac77606c3d56cc7627e1b77b8af6b73ee9eb49ec`
// (MIT License, Copyright (c) 2026 Rouan van der Ende; see `spatial/LICENSE-cadrs.md`),
// keeping the Part Studio Z-up camera (`ViewState`, `StandardView`, `Turn`) and 1-2-5
// adaptive grid (`step_for`) free of Bevy ECS so the identical math runs natively and
// in WebAssembly (`SSX10-R03..06`, `SSX10-R22`, `SSX10-A01`, `SSX10-A11`).

use glam::{Mat3, Quat, Vec2, Vec3};
use serde::{Deserialize, Serialize};

pub const CAMERA_DISTANCE: f32 = 20_000.0;
pub const CAMERA_FAR: f32 = 40_000.0;
const DEPTH_PX: f32 = 4000.0;
pub const DEFAULT_SCALE: f32 = 150.0 / 592.0;
pub const ORBIT_DEG_PER_PX: f32 = 0.4;
pub const ZOOM_PER_LINE: f32 = 1.15;
pub const MIN_SCALE: f32 = 1e-4;
pub const MAX_SCALE: f32 = 1e3;
pub const FOCAL_PX: f32 = 1700.0;
pub const MIN_SPACING_PX: f32 = 28.0;

pub fn camera_distance(scale: f32) -> f32 {
    (scale * (CAMERA_DISTANCE / DEFAULT_SCALE))
        .min(CAMERA_DISTANCE)
        .max(scale * DEPTH_PX)
}

pub fn camera_far(scale: f32) -> f32 {
    2.0 * camera_distance(scale)
}

pub fn wrap_degrees(a: f32) -> f32 {
    let mut a = (a + 180.0).rem_euclid(360.0) - 180.0;
    if a <= -180.0 {
        a += 360.0;
    }
    a
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RenderMode {
    #[default]
    Shaded,
    ShadedWithoutEdges,
    ShadedWithHiddenEdges,
    HiddenEdgesRemoved,
    HiddenEdgesVisible,
    Translucent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum StandardView {
    Front,
    Back,
    Left,
    Right,
    Top,
    Bottom,
    Isometric,
    Default,
}

impl StandardView {
    pub fn angles(self) -> (f32, f32) {
        match self {
            StandardView::Front => (0.0, 0.0),
            StandardView::Back => (180.0, 0.0),
            StandardView::Left => (-90.0, 0.0),
            StandardView::Right => (90.0, 0.0),
            StandardView::Top => (0.0, 90.0),
            StandardView::Bottom => (0.0, -90.0),
            // atan(1 / sqrt(2)) = 35.26439 deg: isometric equal foreshortening.
            StandardView::Isometric => (45.0, 35.264_39),
            StandardView::Default => (30.0, 30.0),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    pub axis: Vec3,
    pub angle: f32,
}

impl Turn {
    pub const NONE: Turn = Turn {
        axis: Vec3::Z,
        angle: 0.0,
    };

    pub fn between(a: Quat, b: Quat) -> Turn {
        let q = (b * a.inverse()).normalize();
        let q = if q.w < 0.0 { -q } else { q };
        let (axis, angle) = q.to_axis_angle();
        Turn { axis, angle }
    }

    pub fn part(self, t: f32) -> Quat {
        Quat::from_axis_angle(self.axis, self.angle * t)
    }
}

/// CADrs Z-up Part Studio camera state (`crates/cadrs_app/src/camera.rs`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CadrsViewState {
    pub azimuth: f32,
    pub elevation: f32,
    pub roll: f32,
    pub focus: [f32; 3],
    pub scale: f32,
    pub perspective: bool,
    pub focal: f32,
    #[serde(default)]
    pub render: RenderMode,
}

impl Default for CadrsViewState {
    fn default() -> Self {
        Self::standard(StandardView::Default)
    }
}

impl CadrsViewState {
    pub fn standard(view: StandardView) -> Self {
        let (azimuth, elevation) = view.angles();
        Self {
            azimuth,
            elevation,
            roll: 0.0,
            focus: [0.0, 0.0, 0.0],
            scale: DEFAULT_SCALE,
            perspective: false,
            focal: FOCAL_PX,
            render: RenderMode::Shaded,
        }
    }

    pub fn focus_vec(&self) -> Vec3 {
        Vec3::from_array(self.focus)
    }

    pub fn oriented(self, view: StandardView) -> Self {
        let (azimuth, elevation) = view.angles();
        Self {
            azimuth,
            elevation,
            roll: 0.0,
            ..self
        }
    }

    /// Unit vector from focus toward the camera eye (Z-up: Front = -Y, Right = +X, Top = +Z).
    pub fn back(&self) -> Vec3 {
        let (az, el) = (self.azimuth.to_radians(), self.elevation.to_radians());
        Vec3::new(az.sin() * el.cos(), -az.cos() * el.cos(), el.sin())
    }

    fn level_right(&self) -> Vec3 {
        let az = self.azimuth.to_radians();
        Vec3::new(az.cos(), az.sin(), 0.0)
    }

    pub fn right(&self) -> Vec3 {
        let r0 = self.level_right();
        if self.roll == 0.0 {
            return r0;
        }
        let u0 = self.back().cross(r0);
        let (s, c) = self.roll.to_radians().sin_cos();
        r0 * c + u0 * s
    }

    pub fn up(&self) -> Vec3 {
        self.back().cross(self.right())
    }

    pub fn rotation(&self) -> Quat {
        Quat::from_mat3(&Mat3::from_cols(self.right(), self.up(), self.back()))
    }

    fn with_rotation(self, q: Quat) -> Self {
        let back = (q * Vec3::Z).normalize();
        let right = (q * Vec3::X).normalize();
        let elevation = back.z.clamp(-1.0, 1.0).asin().to_degrees();
        let (azimuth, roll) = if back.z.abs() > 0.99999 {
            let az = right.y.atan2(right.x).to_degrees();
            (az, 0.0)
        } else {
            let az = back.x.atan2(-back.y).to_degrees();
            let v = Self {
                azimuth: az,
                elevation,
                roll: 0.0,
                ..self
            };
            let (r0, u0) = (v.level_right(), v.up());
            (az, right.dot(u0).atan2(right.dot(r0)).to_degrees())
        };
        Self {
            azimuth: wrap_degrees(azimuth),
            elevation,
            roll: wrap_degrees(roll),
            ..self
        }
    }

    /// Free screen-axis rotation (Onshape / CADrs right-drag orbit).
    pub fn rotate_screen(&mut self, yaw: f32, pitch: f32) {
        let q = Quat::from_axis_angle(self.up(), -yaw.to_radians())
            * Quat::from_axis_angle(self.right(), -pitch.to_radians())
            * self.rotation();
        *self = self.with_rotation(q);
    }

    pub fn orbit(&mut self, delta_px: Vec2) {
        self.rotate_screen(delta_px.x * ORBIT_DEG_PER_PX, delta_px.y * ORBIT_DEG_PER_PX);
    }

    /// Upright Z-up turntable orbit without roll (CADrs Alt+right-drag).
    pub fn orbit_turntable(&mut self, delta_px: Vec2) {
        self.azimuth = wrap_degrees(self.azimuth - delta_px.x * ORBIT_DEG_PER_PX);
        self.elevation = (self.elevation + delta_px.y * ORBIT_DEG_PER_PX).clamp(-90.0, 90.0);
        self.roll = 0.0;
    }

    pub fn orbit_about(&mut self, pivot: Vec3, turn: impl FnOnce(&mut Self)) {
        let before = self.rotation();
        let focus = self.focus_vec();
        turn(self);
        let q = self.rotation() * before.inverse();
        self.focus = (pivot + q * (focus - pivot)).to_array();
    }

    pub fn pan(&mut self, delta_px: Vec2) {
        let next = self.focus_vec() - (self.right() * delta_px.x - self.up() * delta_px.y) * self.scale;
        self.focus = next.to_array();
    }

    pub fn zoom_at(&mut self, factor: f32, cursor: Vec2) {
        let before = self.unproject(cursor);
        self.scale = (self.scale / factor).clamp(MIN_SCALE, MAX_SCALE);
        let after = self.unproject(cursor);
        self.focus = (self.focus_vec() + before - after).to_array();
    }

    pub fn eye_distance(&self) -> f32 {
        self.focal * self.scale
    }

    pub fn camera_position(&self) -> Vec3 {
        if self.perspective {
            return self.focus_vec() + self.back() * self.eye_distance();
        }
        self.focus_vec() + self.back() * camera_distance(self.scale)
    }

    pub fn magnification(&self, p: Vec3) -> f32 {
        if !self.perspective {
            return 1.0;
        }
        let eye = self.eye_distance();
        let depth = eye - (p - self.focus_vec()).dot(self.back());
        eye / depth.max(eye * 1e-3)
    }

    /// Screen offset (logical px from viewport center, y down) of world point `p`.
    pub fn project(&self, p: Vec3) -> Vec2 {
        let d = p - self.focus_vec();
        Vec2::new(d.dot(self.right()), -d.dot(self.up())) / self.scale * self.magnification(p)
    }

    /// World point on the focus plane under `offset` (logical px from viewport center, y down).
    pub fn unproject(&self, offset: Vec2) -> Vec3 {
        self.focus_vec() + (self.right() * offset.x - self.up() * offset.y) * self.scale
    }

    /// Pick ray `(origin, direction)` through `offset` (logical px from viewport center, y down).
    pub fn ray(&self, offset: Vec2) -> (Vec3, Vec3) {
        if self.perspective {
            let eye = self.camera_position();
            return (eye, (self.unproject(offset) - eye).normalize());
        }
        (
            self.unproject(offset) + self.back() * camera_distance(self.scale),
            -self.back(),
        )
    }

    pub fn fitted(self, points: &[Vec3], viewport: Vec2, fill: f32) -> Self {
        let Some(first) = points.first() else {
            return self;
        };
        let focus = self.focus_vec();
        let to_plane = |p: Vec3| {
            let d = p - focus;
            Vec2::new(d.dot(self.right()), d.dot(self.up()))
        };
        let (mut lo, mut hi) = (to_plane(*first), to_plane(*first));
        for p in points {
            let q = to_plane(*p);
            lo = lo.min(q);
            hi = hi.max(q);
        }
        let center = (lo + hi) / 2.0;
        let extent = (hi - lo).max(Vec2::splat(1e-3));
        let avail = (viewport * fill.clamp(0.05, 1.0)).max(Vec2::ONE);
        let scale = (extent.x / avail.x)
            .max(extent.y / avail.y)
            .clamp(MIN_SCALE, MAX_SCALE);
        let mut new_focus = focus + self.right() * center.x + self.up() * center.y;
        let depths = points.iter().map(|p| (*p - new_focus).dot(self.back()));
        let (dlo, dhi) = depths.fold((f32::MAX, f32::MIN), |(a, b), d| (a.min(d), b.max(d)));
        new_focus += self.back() * (dlo + dhi) / 2.0;
        let mut out = Self {
            focus: new_focus.to_array(),
            scale,
            ..self
        };
        if self.perspective {
            for _ in 0..6 {
                let (mut plo, mut phi) = (Vec2::splat(f32::MAX), Vec2::splat(f32::MIN));
                for p in points {
                    let q = out.project(*p);
                    plo = plo.min(q);
                    phi = phi.max(q);
                }
                let size = (phi - plo).max(Vec2::splat(1e-3));
                let k = (size.x / avail.x).max(size.y / avail.y);
                let mid = (plo + phi) / 2.0;
                let adj = out.focus_vec() + (out.right() * mid.x - out.up() * mid.y) * out.scale;
                out.focus = adj.to_array();
                out.scale = (out.scale * k).clamp(MIN_SCALE, MAX_SCALE);
            }
        }
        out
    }

    pub fn lerp(&self, to: &Self, t: f32) -> Self {
        let turn = Turn::between(self.rotation(), to.rotation());
        let t = t.clamp(0.0, 1.0);
        let scale = self.scale * (to.scale / self.scale).powf(t);
        Self {
            focus: self.focus_vec().lerp(to.focus_vec(), t).to_array(),
            scale,
            perspective: to.perspective,
            focal: self.focal * (to.focal / self.focal).powf(t),
            render: to.render,
            ..self.with_rotation(turn.part(t) * self.rotation())
        }
    }
}

/// CADrs `ground_grid::step_for`: smallest `{1, 2, 5} * 10^k` step >= `scale * min_spacing_px`.
pub fn step_for_with_spacing(scale: f32, min_spacing_px: f32) -> f32 {
    let want = (scale * min_spacing_px).max(1e-6);
    let decade = 10f32.powf(want.log10().floor());
    [1.0, 2.0, 5.0, 10.0]
        .into_iter()
        .map(|m| m * decade)
        .find(|s| *s >= want * 0.9999)
        .unwrap_or(10.0 * decade)
}

pub fn step_for(scale: f32) -> f32 {
    step_for_with_spacing(scale, MIN_SPACING_PX)
}

/// Lossless right-handed basis conversion (`det = +1`):
/// `right-handed-y-up` (+X right, +Y up, +Z out) <-> `right-handed-z-up` (+X right, +Y into, +Z up).
pub fn convert_basis(point: [f64; 3], from: &str, to: &str) -> [f64; 3] {
    if from == to {
        return point;
    }
    if from == "right-handed-y-up" && to == "right-handed-z-up" {
        return [point[0], -point[2], point[1]];
    }
    [point[0], point[2], -point[1]]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cadrs_step_is_one_two_five_power_of_ten() {
        assert_eq!(step_for(0.1), 5.0);
        assert_eq!(step_for(0.2), 10.0);
        assert_eq!(step_for(0.5), 20.0);
        assert!((step_for(1.0) - 50.0).abs() < 1e-3);
        assert!((step_for(0.01) - 0.5).abs() < 1e-5);
    }

    #[test]
    fn cadrs_zoom_at_preserves_point_under_cursor() {
        let mut view = CadrsViewState::standard(StandardView::Isometric);
        let cursor = Vec2::new(112.0, -64.0);
        let world_before = view.unproject(cursor);
        view.zoom_at(1.75, cursor);
        let world_after = view.unproject(cursor);
        assert!((world_before - world_after).length() < 1e-4);
    }

    #[test]
    fn basis_roundtrip_is_exact() {
        let p = [1.25, -3.5, 8.75];
        let z = convert_basis(p, "right-handed-y-up", "right-handed-z-up");
        let y = convert_basis(z, "right-handed-z-up", "right-handed-y-up");
        assert!((p[0] - y[0]).abs() < 1e-12);
        assert!((p[1] - y[1]).abs() < 1e-12);
        assert!((p[2] - y[2]).abs() < 1e-12);
    }
}
