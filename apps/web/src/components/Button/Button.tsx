import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'outline' | 'ghost';
export type ButtonSize = 'md' | 'lg';

export interface ButtonLook {
  /** primary = Orange fill with an Ink label (never white: white on Orange is 2.87:1); outline/ghost = Petrol. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  /** Decorative icon after the label (hidden from assistive technology; the label carries the meaning). */
  iconEnd?: ReactNode;
}

export type ButtonProps = Omit<ComponentProps<'button'>, 'className'> &
  ButtonLook & {
    /** Busy: announced (`aria-busy`), clicks and form submits are ignored, but the button stays focusable (no focus loss). */
    loading?: boolean;
  };

/* The consumer owns the busy label: switch `children` to e.g. t('...sending') while `loading`. */
export default function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  loading = false,
  iconEnd,
  type = 'button',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (loading) {
      event.preventDefault(); // also stops the implicit form submit
      return;
    }
    onClick?.(event);
  };

  return (
    <button
      {...rest}
      type={type}
      className={styles.root}
      data-variant={variant}
      data-size={size}
      data-full-width={fullWidth}
      data-loading={loading}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={handleClick}
    >
      {children}
      {iconEnd ? (
        <span className={styles.icon} aria-hidden="true">
          {iconEnd}
        </span>
      ) : null}
    </button>
  );
}
