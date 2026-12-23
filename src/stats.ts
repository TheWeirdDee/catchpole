export function median(values: number[]): number {
  if (!values.length || !values.every(Number.isFinite)) throw new Error('Invalid samples');
  const sorted = [...values].sort((a,b) => a-b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[sorted.length - mid - 1]) / 2;
}

export function judge(control: number[], ratios: number[], comparisons = 1, seed=143221, floor=.03) {
  if (!Number.isSafeInteger(comparisons) || comparisons<1 || !Number.isInteger(seed) || !(floor>0&&floor<1)) throw new Error('Invalid protocol');
  if (!ratios.length || ratios.some(v=>!Number.isFinite(v)||!Number.isFinite(Math.exp(v)))) throw new Error('Invalid ratios');
  const noise = Math.expm1(median(control.map(Math.abs)));
  const threshold = Math.max(floor, 2 * noise);
  const effect = Math.expm1(median(ratios));
  let state = seed;
  const samples = Array.from({length: 10000}, () => median(ratios.map(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return ratios[Math.floor(state / 4294967296 * ratios.length)];
  }))).sort((a,b) => a-b);
  const tail = Math.floor(250 / comparisons);
  const low = Math.expm1(samples[tail]);
  const high = Math.expm1(samples[samples.length - 1 - tail]);
  function verdict() {
    if (noise > .1) return 'not-judged';
    if (low > threshold) return 'regression';
    if (high < -threshold) return 'improvement';
    return effect > 0 ? 'refused' : 'no-change';
  }
  return {effect, noise, threshold, low, high, verdict: verdict()};
}
