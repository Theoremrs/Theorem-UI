// Authored for session sess-LC-P-09-1 (seed 439041101)
// Prompt: Add a new reusable instrument to this running experiment. It accepts a gradient 
export function measure(gradient) {
  let sumSq = 0;
  for (let i = 0; i < gradient.length; i++) {
    const v = gradient[i];
    sumSq += v * v;
  }
  return sumSq;
}
