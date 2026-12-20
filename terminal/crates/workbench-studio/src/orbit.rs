//! Two bodies on a closed orbit, and the picture of it in Braille dots.
//!
//! The state at a step follows from the run's conditions and nothing else
//! (`kepler/1`: Kepler's equation solved for that moment), so a view that was
//! away computes the same state as one that was not, and no step is ever
//! caught up on. Nothing here keeps time, reads a clock or knows a pane.

use std::f64::consts::{PI, TAU};

use theorem_workbench_core::studio::{StudioCase, StudioRun};

/// The solver this module is, as a run names it.
pub const SOLVER: &str = "kepler/1";

/// One astronomical unit a day, in kilometres a second.
const AU_A_DAY: f64 = 149_597_870.7 / 86_400.0;

/// The eccentric anomaly at mean anomaly `mean`, for `0 <= e < 1`.
fn eccentric_anomaly(mean: f64, e: f64) -> f64 {
    let mean = mean.rem_euclid(TAU);
    // The orbit is the same either side of its long axis: solve the half the
    // iteration is sure to settle in.
    let (half, mirrored) = if mean > PI {
        (TAU - mean, true)
    } else {
        (mean, false)
    };
    if half == 0.0 {
        return 0.0;
    }
    let mut at = half + 0.85 * e;
    for _ in 0..32 {
        let off = at - e * at.sin() - half;
        let next = at - off / (1.0 - e * at.cos());
        let moved = (next - at).abs();
        at = next.clamp(0.0, PI);
        if moved < 1e-15 {
            break;
        }
    }
    if mirrored { TAU - at } else { at }
}

/// One of the two bodies at a moment, in the plane of the orbit, seen from
/// their common centre.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Body {
    /// In astronomical units; the closest approach lies along `x`.
    pub at: [f64; 2],
    /// From the common centre.
    pub distance_au: f64,
    pub speed_km_s: f64,
}

/// A case at a moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct State {
    /// Between the two bodies, in astronomical units.
    pub distance_au: f64,
    /// The primary, then its companion.
    pub bodies: [Body; 2],
}

/// Which way round each body goes, seen from the common centre: the two are
/// always opposite each other, the heavier one nearer the centre.
fn shares(case: &StudioCase) -> [f64; 2] {
    let [primary, companion] = case.masses;
    let both = primary + companion;
    [-companion / both, primary / both]
}

/// The state of `case`, `day` days after its first closest approach.
#[must_use]
pub fn state(case: &StudioCase, day: f64) -> State {
    let (a, e) = (case.semimajor_axis_au, case.eccentricity);
    // Whole periods are dropped first, so a long run loses no precision.
    let mean = TAU * (day.rem_euclid(case.period_days) / case.period_days);
    let (sin, cos) = eccentric_anomaly(mean, e).sin_cos();
    let distance_au = a * (1.0 - e * cos);
    let at = [a * (cos - e), a * (1.0 - e * e).sqrt() * sin];
    // Of the one body seen from the other.
    let speed = TAU * a / case.period_days * ((1.0 + e * cos) / (1.0 - e * cos)).sqrt() * AU_A_DAY;
    let bodies = shares(case).map(|share| Body {
        at: at.map(|v| v * share),
        distance_au: distance_au * share.abs(),
        speed_km_s: speed * share.abs(),
    });
    State {
        distance_au,
        bodies,
    }
}

#[must_use]
pub fn closest_au(case: &StudioCase) -> f64 {
    case.semimajor_axis_au * (1.0 - case.eccentricity)
}

#[must_use]
pub fn farthest_au(case: &StudioCase) -> f64 {
    case.semimajor_axis_au * (1.0 + case.eccentricity)
}

/// The day `step` stands for.
#[must_use]
pub fn day(run: &StudioRun, step: u64) -> f64 {
    step as f64 * run.step_days
}

/// Where a view looks from. It belongs to the view: the run never sees it.
/// Whole steps, so turning back returns to exactly the same picture.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Camera {
    /// Round the centre, in steps of five degrees.
    pub turn: i16,
    /// Away from looking straight down on the orbit, in steps of five degrees.
    pub tilt: i16,
    pub zoom: i16,
}

const DEGREES: i16 = 5;
const TILT_MOST: i16 = 90 / DEGREES;
const ZOOM: std::ops::RangeInclusive<i16> = -6..=12;

impl Default for Camera {
    fn default() -> Self {
        Self {
            turn: 5,
            tilt: 10,
            zoom: 0,
        }
    }
}

impl Camera {
    /// The camera after being moved; every value stays one it can have.
    #[must_use]
    pub fn moved(self, turn: i16, tilt: i16, zoom: i16) -> Self {
        Self {
            turn: (self.turn.saturating_add(turn)).rem_euclid(360 / DEGREES),
            tilt: (self.tilt.saturating_add(tilt)).clamp(0, TILT_MOST),
            zoom: (self.zoom.saturating_add(zoom)).clamp(*ZOOM.start(), *ZOOM.end()),
        }
    }

    #[must_use]
    pub fn turn_degrees(self) -> i16 {
        self.turn * DEGREES
    }

    #[must_use]
    pub fn tilt_degrees(self) -> i16 {
        self.tilt * DEGREES
    }

    fn magnification(self) -> f64 {
        1.25_f64.powi(i32::from(self.zoom))
    }

    /// Across, up and towards the viewer, for a point of the orbit's plane.
    fn project(self, at: [f64; 2]) -> [f64; 3] {
        let (sin, cos) = f64::from(self.turn_degrees()).to_radians().sin_cos();
        let (lean, flat) = f64::from(self.tilt_degrees()).to_radians().sin_cos();
        let across = at[0] * cos - at[1] * sin;
        let away = at[0] * sin + at[1] * cos;
        [across, away * flat, -away * lean]
    }
}

/// What one cell of a picture shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Cell {
    #[default]
    Empty,
    /// Dots of the two paths, as a Braille pattern's low byte. `near`: some of
    /// them lie on the viewer's side of the centre.
    Path { dots: u8, near: bool },
    /// 0 is the primary, 1 its companion.
    Body(usize),
}

/// A picture of one case, `cols` by `rows` cells, left to right and down.
#[derive(Clone, Debug, PartialEq)]
pub struct Picture {
    pub cols: u16,
    pub rows: u16,
    pub cells: Vec<Cell>,
}

/// The size pictures of one run share, so that they can be compared.
#[must_use]
pub fn reach_au(cases: &[StudioCase]) -> f64 {
    cases
        .iter()
        .map(|case| farthest_au(case) * shares(case).map(f64::abs).into_iter().fold(0.0, f64::max))
        .fold(0.0, f64::max)
}

/// The bit of a Braille pattern for a dot, by column then row.
const DOTS: [[u8; 4]; 2] = [[0x01, 0x02, 0x04, 0x40], [0x08, 0x10, 0x20, 0x80]];

/// Draws `case` at `state`. `reach` is the distance from the centre that must
/// fit at no zoom, `cell` the size of a cell in pixels: a dot is half as wide
/// and a quarter as high, whatever that makes its shape.
#[must_use]
pub fn picture(
    case: &StudioCase,
    state: &State,
    camera: Camera,
    reach: f64,
    cols: u16,
    rows: u16,
    cell: (f64, f64),
) -> Picture {
    let mut cells = vec![Cell::Empty; usize::from(cols) * usize::from(rows)];
    let (wide, high) = (
        f64::from(cols) * cell.0.max(1.0),
        f64::from(rows) * cell.1.max(1.0),
    );
    let pixels = 0.46 * wide.min(high) / reach.max(f64::MIN_POSITIVE) * camera.magnification();
    let dot = (cell.0.max(1.0) / 2.0, cell.1.max(1.0) / 4.0);
    // The cell a projected point is in, and the dot within it.
    let place = |[across, up, _]: [f64; 3]| {
        // On the line between two dots, rounding must not be what decides.
        let dot_at = |pixel: f64, size: f64| (pixel / size + 1e-6).floor();
        let x = dot_at(wide / 2.0 + across * pixels, dot.0);
        let y = dot_at(high / 2.0 - up * pixels, dot.1);
        let inside = x >= 0.0 && y >= 0.0 && x < f64::from(cols) * 2.0 && y < f64::from(rows) * 4.0;
        inside.then(|| {
            let (x, y) = (x as usize, y as usize);
            (y / 4 * usize::from(cols) + x / 2, DOTS[x % 2][y % 4])
        })
    };

    let (a, e) = (case.semimajor_axis_au, case.eccentricity);
    let flat = (1.0 - e * e).sqrt();
    for share in shares(case) {
        // Dots close enough together to make a line at this size.
        let round = TAU * a * share.abs() * pixels / dot.0.min(dot.1);
        let count = (round * 1.5).clamp(48.0, 6000.0) as u32;
        for n in 0..count {
            let (sin, cos) = (TAU * f64::from(n) / f64::from(count)).sin_cos();
            let point = camera.project([a * (cos - e) * share, a * flat * sin * share]);
            if let Some((at, bit)) = place(point) {
                let here = point[2] >= 0.0;
                cells[at] = match cells[at] {
                    Cell::Path { dots, near } => Cell::Path {
                        dots: dots | bit,
                        near: near || here,
                    },
                    _ => Cell::Path {
                        dots: bit,
                        near: here,
                    },
                };
            }
        }
    }
    // The bodies over the paths they run on, the nearer one last.
    let mut bodies: Vec<(usize, [f64; 3])> = state
        .bodies
        .iter()
        .enumerate()
        .map(|(which, body)| (which, camera.project(body.at)))
        .collect();
    bodies.sort_by(|a, b| a.1[2].total_cmp(&b.1[2]));
    for (which, point) in bodies {
        if let Some((at, _)) = place(point) {
            cells[at] = Cell::Body(which);
        }
    }
    Picture { cols, rows, cells }
}

/// The character for a path's dots.
#[must_use]
pub fn braille(dots: u8) -> char {
    char::from_u32(0x2800 + u32::from(dots)).unwrap_or(' ')
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The five published cases: eccentricity, closest and farthest.
    const ORBITS: [(&str, f64, f64, f64); 5] = [
        ("O-01", 0.00, 1.00, 1.00),
        ("O-02", 0.18, 0.82, 1.18),
        ("O-03", 0.36, 0.64, 1.36),
        ("O-04", 0.54, 0.46, 1.54),
        ("O-05", 0.72, 0.28, 1.72),
    ];
    const PERIOD: f64 = 365.25;

    fn case(name: &str, e: f64) -> StudioCase {
        StudioCase {
            name: name.to_owned(),
            semimajor_axis_au: 1.0,
            eccentricity: e,
            period_days: PERIOD,
            masses: [0.6, 0.4],
        }
    }

    fn cases() -> Vec<StudioCase> {
        ORBITS.iter().map(|(name, e, ..)| case(name, *e)).collect()
    }

    #[test]
    fn the_five_cases_pass_where_the_table_says() {
        for (name, e, closest, farthest) in ORBITS {
            let c = case(name, e);
            for round in [0.0, 1.0, 400.0] {
                let near = state(&c, round * PERIOD).distance_au;
                let far = state(&c, (round + 0.5) * PERIOD).distance_au;
                assert!((near - closest).abs() < 1e-9, "{name}: {near}");
                assert!((far - farthest).abs() < 1e-9, "{name}: {far}");
            }
            // Between them it is never nearer or farther than those.
            for step in 0..1461 {
                let d = state(&c, f64::from(step) * 0.25).distance_au;
                assert!(d >= closest - 1e-9 && d <= farthest + 1e-9, "{name}: {d}");
            }
        }
    }

    /// The equation solved another way: halving the interval it must lie in.
    fn halved(mean: f64, e: f64) -> f64 {
        let (mut low, mut high) = (0.0, TAU);
        for _ in 0..80 {
            let mid = (low + high) / 2.0;
            if mid - e * mid.sin() < mean {
                low = mid;
            } else {
                high = mid;
            }
        }
        (low + high) / 2.0
    }

    #[test]
    fn the_solver_agrees_with_a_slower_one_everywhere() {
        for e in [0.0, 0.18, 0.36, 0.54, 0.72, 0.9, 0.99, 0.999] {
            for n in 0..2000 {
                let mean = TAU * f64::from(n) / 2000.0;
                let (quick, slow) = (eccentric_anomaly(mean, e), halved(mean, e));
                let off = ((1.0 - e * quick.cos()) - (1.0 - e * slow.cos())).abs();
                assert!(off < 1e-9, "e {e}, mean {mean}: {quick} and {slow}");
            }
        }
    }

    #[test]
    fn the_bodies_move_as_the_speeds_say_and_stay_balanced() {
        let c = case("O-04", 0.54);
        for step in 0..365 {
            let day = f64::from(step) + 0.3;
            let now = state(&c, day);
            let [primary, companion] = now.bodies;
            for axis in 0..2 {
                let centre = 0.6 * primary.at[axis] + 0.4 * companion.at[axis];
                assert!(centre.abs() < 1e-12, "day {day}: {centre}");
            }
            let apart = (primary.at[0] - companion.at[0]).hypot(primary.at[1] - companion.at[1]);
            assert!((apart - now.distance_au).abs() < 1e-12);
            // The speed is how far the body really gets in a short while.
            let (before, after) = (state(&c, day - 1e-3), state(&c, day + 1e-3));
            for which in 0..2 {
                let (a, b) = (before.bodies[which].at, after.bodies[which].at);
                let measured = (b[0] - a[0]).hypot(b[1] - a[1]) / 2e-3 * AU_A_DAY;
                let said = now.bodies[which].speed_km_s;
                assert!((measured - said).abs() < 1e-3, "{measured} and {said}");
            }
        }
        // Round a circle of one unit in a year: the Earth's own speed.
        let whole = state(&case("O-01", 0.0), 10.0).bodies;
        assert!((whole[0].speed_km_s + whole[1].speed_km_s - 29.785).abs() < 1e-2);
    }

    const CELL: (f64, f64) = (8.0, 16.0);

    fn drawn(camera: Camera, cols: u16, rows: u16, cell: (f64, f64)) -> Picture {
        let cases = cases();
        let c = &cases[0];
        picture(
            c,
            &state(c, 0.0),
            camera,
            reach_au(&cases),
            cols,
            rows,
            cell,
        )
    }

    /// The cells a picture uses, as left, right, top and bottom.
    fn extent(p: &Picture) -> (usize, usize, usize, usize) {
        let mut out = (usize::MAX, 0, usize::MAX, 0);
        for (i, cell) in p.cells.iter().enumerate() {
            if *cell != Cell::Empty {
                let (x, y) = (i % usize::from(p.cols), i / usize::from(p.cols));
                out = (out.0.min(x), out.1.max(x), out.2.min(y), out.3.max(y));
            }
        }
        out
    }

    #[test]
    fn a_circle_is_round_whatever_the_shape_of_a_cell() {
        let down = Camera {
            turn: 0,
            tilt: 0,
            zoom: 0,
        };
        for cell in [(8.0, 16.0), (9.0, 20.0), (10.0, 10.0)] {
            let (left, right, top, bottom) = extent(&drawn(down, 80, 40, cell));
            let wide = (right - left + 1) as f64 * cell.0;
            let high = (bottom - top + 1) as f64 * cell.1;
            assert!(
                (wide - high).abs() <= 2.0 * cell.0.max(cell.1),
                "{cell:?}: {wide} by {high}"
            );
        }
    }

    #[test]
    fn the_camera_turns_tilts_and_comes_back() {
        let home = Camera::default();
        let there = home.moved(7, 0, 3);
        assert_ne!(drawn(home, 40, 20, CELL), drawn(there, 40, 20, CELL));
        assert_eq!(there.moved(-7, 0, -3), home);
        assert_eq!(home.moved(72, 0, 0), home, "all the way round");
        assert_eq!(home.moved(0, 100, 0).tilt_degrees(), 90);
        assert_eq!(home.moved(0, -100, 0).tilt_degrees(), 0);
        // Edge on, the orbit is a line.
        let (_, _, top, bottom) = extent(&drawn(home.moved(0, 100, 0), 40, 20, CELL));
        assert!(bottom - top <= 1, "{top} to {bottom}");
    }

    #[test]
    fn the_nearer_body_covers_the_other() {
        // Edge on and turned so that the line through both points at the
        // viewer: they fall in one cell.
        let cases = cases();
        let c = &cases[0];
        for (turn, front) in [(90 / DEGREES, 0), (270 / DEGREES, 1)] {
            let camera = Camera {
                turn,
                tilt: TILT_MOST,
                zoom: 0,
            };
            let p = picture(c, &state(c, 0.0), camera, reach_au(&cases), 40, 20, CELL);
            let bodies: Vec<_> = p
                .cells
                .iter()
                .filter_map(|cell| match cell {
                    Cell::Body(which) => Some(*which),
                    _ => None,
                })
                .collect();
            assert_eq!(bodies, [front], "turned {turn}");
        }
    }

    #[test]
    fn every_case_fits_at_the_size_they_share() {
        let cases = cases();
        let reach = reach_au(&cases);
        assert!((reach - 1.72 * 0.6).abs() < 1e-12);
        for c in &cases {
            let now = state(c, 60.0);
            let p = picture(c, &now, Camera::default(), reach, 16, 8, CELL);
            let bodies = p.cells.iter().filter(|c| matches!(c, Cell::Body(_)));
            assert_eq!(bodies.count(), 2, "{}", c.name);
        }
    }

    #[test]
    fn a_picture_of_no_size_is_empty() {
        assert!(drawn(Camera::default(), 0, 5, CELL).cells.is_empty());
        assert!(drawn(Camera::default(), 5, 0, CELL).cells.is_empty());
    }
}
