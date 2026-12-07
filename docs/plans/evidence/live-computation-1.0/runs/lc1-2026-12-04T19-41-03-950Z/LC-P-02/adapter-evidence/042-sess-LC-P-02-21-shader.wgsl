
struct StepParams {
  count: u32,
  alpha: f32,
  _pad0: u32,
  _pad1: u32,
};

@group(0) @binding(0) var<storage, read_write> pos: array<f32>;
@group(0) @binding(1) var<storage, read> coeff: array<f32>;
@group(0) @binding(2) var<storage, read> center: array<f32>;
@group(0) @binding(3) var<uniform> params: StepParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= params.count) {
    return;
  }
  let grad = 2.0 * coeff[i] * (pos[i] - center[i]);
  pos[i] = pos[i] - params.alpha * grad;
}
