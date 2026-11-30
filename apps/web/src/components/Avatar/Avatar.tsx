import { useState, type ComponentProps } from 'react';
import { useT } from '../../i18n';
import styles from './Avatar.module.css';
import { hashOf, initialsOf } from './initials';

/* Dark tokens only: white initials on each of them are ≥ 4.5:1 (a test computes it from tokens.css). Orange is never used as an
   avatar fill — an Orange fill always carries an Ink label, and avatars carry white. */
export const AVATAR_TOKENS = ['--p9', '--p8', '--petrol', '--p6', '--p5'] as const;
export const AVATAR_SIZES = ['sm', 'md', 'lg'] as const;
export type AvatarSize = (typeof AVATAR_SIZES)[number];

export type AvatarProps = Omit<ComponentProps<'span'>, 'className' | 'children' | 'role'> & {
  /** The person's name: gives the initials, the colour and the accessible name. */
  name: string;
  /** Optional photo; the initials are shown while it is missing or fails to load. */
  src?: string;
  size?: AvatarSize;
  /** Use when the name is written next to the avatar: hides it from assistive technology so the name is not read twice. */
  decorative?: boolean;
};

export default function Avatar({ name, src, size = 'md', decorative: decorativeProp = false, style, ...rest }: AvatarProps) {
  const { locale } = useT();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const decorative = decorativeProp || name.trim() === ''; // an image without a name would be announced as an unnamed graphic
  const showImage = Boolean(src) && failedSrc !== src;
  const token = AVATAR_TOKENS[hashOf(name) % AVATAR_TOKENS.length];

  return (
    <span
      {...rest}
      className={styles.root}
      data-size={size}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : name}
      aria-hidden={decorative || undefined}
      style={{ ...style, background: `var(${token})` }}
    >
      {showImage ? (
        <img className={styles.image} src={src} alt="" onError={() => setFailedSrc(src ?? null)} />
      ) : (
        <span aria-hidden="true">{initialsOf(name, locale) || '?'}</span>
      )}
    </span>
  );
}
