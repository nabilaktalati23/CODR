import type { ComponentProps } from 'react';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n';
import Badge, { type BadgeTone } from '../Badge/Badge';

/* The task states of the product: To do → In progress → In review → Done (README §2). «In review» is the Orange "needs the PM now" state;
   «Done» is only reachable through the manager's approval. Release / client-decision states are added with their screens (P4–P5). */
export const TASK_STATUSES = ['todo', 'inProgress', 'inReview', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const STATUS_TONE: Record<TaskStatus, BadgeTone> = {
  todo: 'neutral',
  inProgress: 'info',
  inReview: 'orange',
  done: 'ok',
};

const STATUS_LABEL: Record<TaskStatus, MessageKey> = {
  todo: 'status.todo',
  inProgress: 'status.inProgress',
  inReview: 'status.inReview',
  done: 'status.done',
};

export type StatusBadgeProps = Omit<ComponentProps<'span'>, 'className' | 'children'> & {
  status: TaskStatus;
};

/* A Badge whose text and colour come from the status itself (translated), so the same state always looks the same everywhere. */
export default function StatusBadge({ status, ...rest }: StatusBadgeProps) {
  const { t } = useT();
  return (
    <Badge {...rest} tone={STATUS_TONE[status]} data-status={status}>
      {t(STATUS_LABEL[status])}
    </Badge>
  );
}
