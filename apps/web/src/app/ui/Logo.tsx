import styles from './Logo.module.css';

/* The CODR mark: four square tiles C · O · D · R — Petrol, Orange, Petrol, Petrol (docs/design-decisions.md §1.4; same as the landing
   page). The letters are decoration: the mark is one image named «CODR». `tone="dark"` is for Petrol surfaces (the sidebar). */
export default function Logo({ tone = 'light', size = 'md' }: { tone?: 'light' | 'dark'; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <span className={styles.logo} data-tone={tone} data-size={size} role="img" aria-label="CODR">
      {['C', 'O', 'D', 'R'].map((letter) => (
        <span key={letter} aria-hidden="true">
          {letter}
        </span>
      ))}
    </span>
  );
}
