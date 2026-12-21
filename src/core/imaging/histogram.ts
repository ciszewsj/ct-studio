import type { Histogram } from './volume';

/**
 * Intensity histogram. For integer data with a modest range the bin width is 1
 * (exact HU bins); otherwise the range is split into at most `maxBins` bins.
 */
export function computeHistogram(data: ArrayLike<number>, range: [number, number], integral: boolean, maxBins = 4096): Histogram {
  const [min, max] = range;
  const span = max - min;
  let binWidth: number;
  if (span <= 0) binWidth = 1;
  else if (integral && span + 1 <= maxBins) binWidth = 1;
  else binWidth = integral ? Math.ceil((span + 1) / maxBins) : span / maxBins;
  const nBins = Math.max(1, Math.min(maxBins, Math.floor(span / binWidth) + 1));
  const counts = new Uint32Array(nBins);
  const inv = 1 / binWidth;
  const last = nBins - 1;
  for (let i = 0; i < data.length; i++) {
    let b = Math.floor((data[i] - min) * inv);
    if (b > last) b = last;
    else if (b < 0) b = 0;
    counts[b]++;
  }
  return { min, binWidth, counts };
}

/** Value at the given quantile (0..1) estimated from the histogram (bin centre). */
export function histogramQuantile(h: Histogram, q: number): number {
  let total = 0;
  for (let i = 0; i < h.counts.length; i++) total += h.counts[i];
  if (total === 0) return h.min;
  const target = q * total;
  let acc = 0;
  for (let i = 0; i < h.counts.length; i++) {
    acc += h.counts[i];
    if (acc >= target) return h.min + (i + 0.5) * h.binWidth;
  }
  return h.min + (h.counts.length - 0.5) * h.binWidth;
}
