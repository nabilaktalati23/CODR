import type { ComponentProps, MouseEvent } from 'react';
import type { ButtonLook } from './Button';
import styles from './Button.module.css';

export type ButtonLinkProps = Omit<ComponentProps<'a'>, 'className'> &
  ButtonLook & {
    /** A disabled link keeps its look but is not focusable and ignores clicks (`aria-disabled`). */
    disabled?: boolean;
  };

/* A link that looks like a Button, for navigation. The router's <Link> is wired in with the shell (F7). */
export default function ButtonLink({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  iconEnd,
  disabled = false,
  onClick,
  children,
  ...rest
}: ButtonLinkProps) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  return (
    <a
      {...rest}
      className={styles.root}
      data-variant={variant}
      data-size={size}
      data-full-width={fullWidth}
      data-disabled={disabled}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : rest.tabIndex}
      onClick={handleClick}
    >
      {children}
      {iconEnd ? (
        <span className={styles.icon} aria-hidden="true">
          {iconEnd}
        </span>
      ) : null}
    </a>
  );
}
