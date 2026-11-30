import { useT } from '../../i18n';
import { formatClock, formatDay, formatNumber } from '../../i18n/format';
import styles from './charts.module.css';

/* Two small charts drawn as plain SVG (no chart library). They draw only the numbers they are given — the server's real counts — and
   every figure is also in text (a label, a legend, a hidden table), so nothing depends on colour or on seeing the picture. */

/** one bucket: `at` is its end instant; `hourly` buckets are labelled with the clock time, the others with the day */
export type Point = { at: string; approved: number };

const W = 560;
const H = 160;
const PAD = { top: 12, bottom: 6 };

/** Approvals per day as an area under a line. An empty window is not drawn at all (the caller shows words instead). */
export function AreaChart({ points, label, hourly = false }: { points: Point[]; label: string; hourly?: boolean }) {
  const { t, locale } = useT();
  const when = (iso: string) => (hourly ? formatClock(locale, iso) : formatDay(locale, iso));
  const max = Math.max(1, ...points.map((p) => p.approved));
  const step = points.length > 1 ? W / (points.length - 1) : W;
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)} ${y(p.approved).toFixed(1)}`).join(' ');
  const area = `${line} L${((points.length - 1) * step).toFixed(1)} ${H} L0 ${H} Z`;
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <figure className={styles.figure}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={styles.area} preserveAspectRatio="none">
        {[0.5, 1].map((f) => (
          <line key={f} x1="0" x2={W} y1={y(max * f)} y2={y(max * f)} className={styles.grid} />
        ))}
        <path d={area} className={styles.areaFill} />
        <path d={line} className={styles.areaLine} vectorEffect="non-scaling-stroke" />
      </svg>
      {first && last ? (
        <figcaption className={styles.axis}>
          <bdi>{when(first.at)}</bdi>
          <bdi>{t('dash.chartPeak', { count: formatNumber(locale, max) })}</bdi>
          <bdi>{when(last.at)}</bdi>
        </figcaption>
      ) : null}
      <table className={styles.srOnly}>
        <caption>{label}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.at}>
              <th scope="row">{when(p.at)}</th>
              <td>{formatNumber(locale, p.approved)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

export type Slice = { key: string; label: string; value: number; color: string };

/** A ring split by the given counts, with the total in the middle and a legend that repeats every number. */
export function DonutChart({ slices, label, center }: { slices: Slice[]; label: string; center: string }) {
  const { locale } = useT();
  const total = slices.reduce((n, s) => n + s.value, 0);
  const R = 15.9155; // circumference 100, so a stroke length is a percentage
  const drawn = slices
    .filter((s) => s.value > 0)
    .map((s) => ({ ...s, length: (s.value / total) * 100 }))
    .map((s, i, all) => ({ ...s, start: all.slice(0, i).reduce((n, p) => n + p.length, 0) }));
  return (
    <div className={styles.donut}>
      <svg viewBox="0 0 42 42" role="img" aria-label={label} className={styles.ring}>
        <circle cx="21" cy="21" r={R} className={styles.track} />
        {drawn.map((s) => (
          <circle key={s.key} cx="21" cy="21" r={R} className={styles.slice} stroke={s.color} strokeDasharray={`${s.length} ${100 - s.length}`} strokeDashoffset={25 - s.start} />
        ))}
        <text x="21" y="22.5" textAnchor="middle" className={styles.centerText}>
          {center}
        </text>
      </svg>
      <ul className={styles.legend}>
        {slices.map((s) => (
          <li key={s.key}>
            <span className={styles.dot} style={{ background: s.color }} aria-hidden="true" />
            <span>{s.label}</span>
            <strong>{formatNumber(locale, s.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
