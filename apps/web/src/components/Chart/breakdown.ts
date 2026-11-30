export type SegmentTone = 'petrol' | 'orange' | 'ok' | 'warn' | 'bad' | 'info' | 'muted';

export type Segment = {
  id: string;
  /** Always shown in the legend: the colour is never the only way to tell the parts apart. */
  label: string;
  value: number;
  tone?: SegmentTone;
};

export const TONE_VAR: Record<SegmentTone, string> = {
  petrol: 'var(--petrol)',
  orange: 'var(--orange)',
  ok: 'var(--ok)',
  warn: 'var(--warn-text)', // --warn (#B8860B) is only 2.7:1 on the Concrete track; the darker text shade reaches 3:1
  bad: 'var(--bad)',
  info: 'var(--info)',
  muted: 'var(--muted)',
};

/* Fallback order when the caller gives no tone: dark first, then the product colours, so neighbours always differ. */
const ORDER: SegmentTone[] = ['petrol', 'info', 'ok', 'warn', 'bad', 'orange', 'muted'];

export type Part = Segment & { tone: SegmentTone; fraction: number };

/** Negative / NaN values count as 0. Fractions are of the total of all segments (0 when the total is 0). */
export function toParts(segments: Segment[]): { parts: Part[]; total: number } {
  const clean = segments.map((s) => ({ ...s, value: Number.isFinite(s.value) && s.value > 0 ? s.value : 0 }));
  const total = clean.reduce((sum, s) => sum + s.value, 0);
  const parts = clean.map((s, i) => ({
    ...s,
    tone: s.tone ?? ORDER[i % ORDER.length] ?? 'petrol',
    fraction: total > 0 ? s.value / total : 0,
  }));
  return { parts, total };
}
