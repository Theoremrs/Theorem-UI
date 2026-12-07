//! The Fractal Explorer's model: its parameters and the escape-time field they
//! compute.
//!
//! The field is a real computation, not a picture: for each sample point the kernel
//! iterates `z -> z^2 + c` in fixed point ([`crate::fixed`]) until `|z|^2` passes 4 or
//! the iteration limit is reached, and records the count. The palette is applied
//! afterwards, so a palette change reuses the field (the algorithm declares that
//! dependency separation). Every parameter change takes a new `revision`, and a frame
//! names the revision that produced it.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use serde_json::{Value, json};

use crate::fixed::{FRAC, ONE, mul, ratio};

/// The widest view, in fixed point: three units across at zoom level 0.
const SPAN0: i64 = 3 << FRAC;
/// The deepest zoom level. A level halves the span; at 24 a sample step is still
/// hundreds of times the fixed-point resolution for a pane up to a thousand samples wide.
pub const MAX_LEVEL: u8 = 24;
/// The fewest and most iterations a view may ask for.
pub const MIN_ITER: u32 = 16;
pub const MAX_ITER: u32 = 2048;
pub const DEFAULT_ITER: u32 = 128;
/// The number of palettes.
pub const PALETTES: u8 = 3;
/// A pan key moves the view by this fraction of its span.
const PAN_DIVISOR: i64 = 8;
/// The most samples one field holds, so a huge window cannot ask for unbounded work.
pub const MAX_SAMPLES: usize = 400_000;
/// The centre stays within this distance of the origin, where an orbit's arithmetic
/// cannot overflow.
const BOUND: i64 = 4 * ONE;

/// The Julia constant: `-0.8 + 0.156i`.
const JULIA_RE: i64 = ratio(-8, 10);
const JULIA_IM: i64 = ratio(156, 1000);
/// Squared radius at which an orbit is taken to escape.
const ESCAPE: i64 = 4 << FRAC;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Family {
    Mandelbrot,
    Julia,
}

impl Family {
    pub fn name(self) -> &'static str {
        match self {
            Self::Mandelbrot => "Mandelbrot",
            Self::Julia => "Julia",
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::Mandelbrot => "mandelbrot",
            Self::Julia => "julia",
        }
    }

    fn from_key(key: &str) -> Self {
        if key == "julia" {
            Self::Julia
        } else {
            Self::Mandelbrot
        }
    }

    fn other(self) -> Self {
        match self {
            Self::Mandelbrot => Self::Julia,
            Self::Julia => Self::Mandelbrot,
        }
    }

    /// Where the family's view starts: its whole set in sight.
    fn home(self) -> (i64, i64) {
        match self {
            Self::Mandelbrot => (ratio(-1, 2), 0),
            Self::Julia => (0, 0),
        }
    }
}

/// What the person sets, and what a computation depends on besides the pane size
/// (and the palette, which it does not depend on).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Params {
    pub family: Family,
    pub re: i64,
    pub im: i64,
    pub level: u8,
    pub max_iter: u32,
}

impl Params {
    pub fn home(family: Family) -> Self {
        let (re, im) = family.home();
        Self {
            family,
            re,
            im,
            level: 0,
            max_iter: DEFAULT_ITER,
        }
    }

    /// The width of the view, in fixed point.
    pub fn span(&self) -> i64 {
        SPAN0 >> self.level
    }
}

/// A parameter move, from a key or an action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    PanLeft,
    PanRight,
    PanUp,
    PanDown,
    ZoomIn,
    ZoomOut,
    MoreIterations,
    FewerIterations,
    Family,
    Palette,
    Reset,
}

/// The escape counts of a pane's samples, row by row. A count equal to `max_iter` is
/// a point that did not escape.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Field {
    pub width: usize,
    pub height: usize,
    pub max_iter: u32,
    pub counts: Vec<u32>,
}

impl Field {
    /// FNV-1a over the size and every count: the same parameters give the same digest
    /// on every target.
    pub fn digest(&self) -> u64 {
        let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
        let mut feed = |bytes: &[u8]| {
            for b in bytes {
                hash ^= u64::from(*b);
                hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
            }
        };
        feed(&(self.width as u64).to_le_bytes());
        feed(&(self.height as u64).to_le_bytes());
        feed(&self.max_iter.to_le_bytes());
        for count in &self.counts {
            feed(&count.to_le_bytes());
        }
        hash
    }

    /// How many samples did not escape.
    pub fn inside(&self) -> usize {
        self.counts.iter().filter(|c| **c >= self.max_iter).count()
    }
}

/// The iteration count of one orbit. Mandelbrot starts at zero with `c` the sample;
/// Julia starts at the sample with the fixed constant.
fn escape_count(family: Family, sx: i64, sy: i64, max_iter: u32) -> u32 {
    let (mut zr, mut zi, cr, ci) = match family {
        Family::Mandelbrot => (0, 0, sx, sy),
        Family::Julia => (sx, sy, JULIA_RE, JULIA_IM),
    };
    let mut n = 0;
    while n < max_iter {
        let zr2 = mul(zr, zr);
        let zi2 = mul(zi, zi);
        if zr2 + zi2 > ESCAPE {
            break;
        }
        zi = 2 * mul(zr, zi) + ci;
        zr = zr2 - zi2 + cr;
        n += 1;
    }
    n
}

/// Computes the field for `params` over `width` by `height` samples. The sample grid
/// is square: the step is the span over the width, and the view is centred on the
/// parameters' centre. A request past [`MAX_SAMPLES`] is cut to fewer rows (the field's
/// `height` says how many); the panel draws missing rows black.
pub fn compute(params: &Params, width: usize, height: usize) -> Field {
    let width = width.max(1);
    let height = height.max(1).min((MAX_SAMPLES / width).max(1));
    let step = (params.span() / width as i64).max(1);
    let left = params.re - step * width as i64 / 2;
    let top = params.im - step * height as i64 / 2;
    let mut counts = Vec::with_capacity(width * height);
    for row in 0..height as i64 {
        let sy = top + step * row + step / 2;
        for col in 0..width as i64 {
            let sx = left + step * col + step / 2;
            counts.push(escape_count(params.family, sx, sy, params.max_iter));
        }
    }
    Field {
        width,
        height,
        max_iter: params.max_iter,
        counts,
    }
}

/// What a field was computed for: everything it depends on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Key {
    params: Params,
    width: usize,
    height: usize,
}

/// The explorer: parameters, palette, the revision they are at, and the field cached
/// for the size last drawn.
#[derive(Debug)]
pub struct Explorer {
    params: Params,
    palette: u8,
    revision: u64,
    cache: RefCell<Option<(Key, Rc<Field>)>>,
    computations: Cell<u64>,
}

impl Default for Explorer {
    fn default() -> Self {
        Self::new(Params::home(Family::Mandelbrot), 0)
    }
}

impl Explorer {
    pub fn new(params: Params, palette: u8) -> Self {
        Self {
            params,
            palette: palette % PALETTES,
            revision: 0,
            cache: RefCell::new(None),
            computations: Cell::new(0),
        }
    }

    pub fn params(&self) -> &Params {
        &self.params
    }

    pub fn palette(&self) -> u8 {
        self.palette
    }

    /// The parameter revision: it goes up on every change, a palette change included.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// How many fields were computed, for the reuse the palette promises.
    pub fn computations(&self) -> u64 {
        self.computations.get()
    }

    /// Applies a move. Returns whether anything changed.
    pub fn apply(&mut self, mv: Move) -> bool {
        let before = (self.params, self.palette);
        let pan = self.params.span() / PAN_DIVISOR;
        let p = &mut self.params;
        match mv {
            Move::PanLeft => p.re = p.re.saturating_sub(pan),
            Move::PanRight => p.re = p.re.saturating_add(pan),
            Move::PanUp => p.im = p.im.saturating_sub(pan),
            Move::PanDown => p.im = p.im.saturating_add(pan),
            Move::ZoomIn => p.level = (p.level + 1).min(MAX_LEVEL),
            Move::ZoomOut => p.level = p.level.saturating_sub(1),
            Move::MoreIterations => p.max_iter = (p.max_iter * 2).min(MAX_ITER),
            Move::FewerIterations => p.max_iter = (p.max_iter / 2).max(MIN_ITER),
            Move::Family => *p = Params::home(p.family.other()),
            Move::Palette => self.palette = (self.palette + 1) % PALETTES,
            Move::Reset => *p = Params::home(p.family),
        }
        self.params.re = self.params.re.clamp(-BOUND, BOUND);
        self.params.im = self.params.im.clamp(-BOUND, BOUND);
        let changed = before != (self.params, self.palette);
        if changed {
            self.revision += 1;
        }
        changed
    }

    /// The field for a pane of `width` by `height` samples: the cached one when nothing
    /// it depends on changed (a palette change among them), else a new computation.
    pub fn field(&self, width: usize, height: usize) -> Rc<Field> {
        let key = Key {
            params: self.params,
            width,
            height,
        };
        if let Some((cached, field)) = &*self.cache.borrow()
            && *cached == key
        {
            return Rc::clone(field);
        }
        let field = Rc::new(compute(&self.params, width, height));
        self.computations.set(self.computations.get() + 1);
        *self.cache.borrow_mut() = Some((key, Rc::clone(&field)));
        field
    }

    pub fn save(&self) -> Value {
        json!({
            "v": 1,
            "view": "fractal",
            "family": self.params.family.key(),
            // Strings: a JSON number past 2^53 loses bits in a JS reader.
            "re": self.params.re.to_string(),
            "im": self.params.im.to_string(),
            "level": self.params.level,
            "iterations": self.params.max_iter,
            "palette": self.palette,
        })
    }

    /// Restores from saved view state; anything missing or out of range is the family's
    /// home view.
    pub fn restore(state: &Value) -> Self {
        let family = Family::from_key(state.get("family").and_then(Value::as_str).unwrap_or(""));
        let mut params = Params::home(family);
        let number = |key: &str| {
            state
                .get(key)
                .and_then(Value::as_str)
                .and_then(|s| s.parse::<i64>().ok())
        };
        if let (Some(re), Some(im)) = (number("re"), number("im")) {
            params.re = re.clamp(-BOUND, BOUND);
            params.im = im.clamp(-BOUND, BOUND);
        }
        if let Some(level) = state.get("level").and_then(Value::as_u64) {
            params.level = u8::try_from(level).unwrap_or(MAX_LEVEL).min(MAX_LEVEL);
        }
        if let Some(n) = state.get("iterations").and_then(Value::as_u64) {
            params.max_iter = u32::try_from(n)
                .unwrap_or(MAX_ITER)
                .clamp(MIN_ITER, MAX_ITER);
        }
        let palette = state
            .get("palette")
            .and_then(Value::as_u64)
            .map_or(0, |p| (p % u64::from(PALETTES)) as u8);
        Self::new(params, palette)
    }
}

/// The colour of a count under a palette, as RGB. Escaped points run through a
/// triangle-wave cycle; points that did not escape are black. Integer arithmetic only.
pub fn color(palette: u8, count: u32, max_iter: u32) -> (u8, u8, u8) {
    if count >= max_iter {
        return (0, 0, 0);
    }
    let tri = |t: u32| -> u8 {
        let t = t % 256;
        (if t < 128 { t * 2 } else { (255 - t) * 2 }) as u8
    };
    let t = count * 6;
    let (r, g, b) = (tri(t), tri(t + 85), tri(t + 170));
    match palette % PALETTES {
        0 => (r, g, b),
        1 => (r / 3, g / 2, b),
        _ => (r, g / 2, b / 4),
    }
}
