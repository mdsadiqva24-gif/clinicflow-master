import type { HTMLAttributes } from 'react';
import type { AppointmentStatus } from '../../types';
import { getAppointmentStatusMeta } from '../../utils/status';
import { cn } from '../../utils/cn';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  status: AppointmentStatus;
}

export function Badge({ status, className, ...props }: BadgeProps) {
  const meta = getAppointmentStatusMeta(status);

  return (
    <span
      className={cn(
        'inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-medium border whitespace-nowrap shrink-0',
        meta.className,
        className
      )}
      {...props}
    >
      {meta.label}
    </span>
  );
}
