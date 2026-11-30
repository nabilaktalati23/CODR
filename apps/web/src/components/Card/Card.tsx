import { useId, type ComponentProps, type ReactNode } from 'react';
import styles from './Card.module.css';

export type CardProps = Omit<ComponentProps<'section'>, 'className' | 'title'> & {
  /** Optional heading. */
  title?: ReactNode;
  /** Heading level; pick the one that fits the page outline (the card never decides it). */
  headingLevel?: 2 | 3 | 4;
  /** Flat card: no offset shadow and no orange notch (for cards nested in another card or in dense lists). */
  plain?: boolean;
};

/* A container with the Şantiye notch + flat offset shadow. When it has a title it becomes a named region (aria-labelledby). */
export default function Card({ title, headingLevel = 3, plain = false, id, children, ...rest }: CardProps) {
  const Heading = `h${headingLevel}` as const;
  const uid = useId();
  const headingId = title ? `${uid}-title` : undefined;
  return (
    <section {...rest} id={id} className={styles.root} data-plain={plain || undefined} aria-labelledby={headingId ?? rest['aria-labelledby']}>
      {title ? (
        <Heading id={headingId} className={styles.title}>
          {title}
        </Heading>
      ) : null}
      {children}
    </section>
  );
}
