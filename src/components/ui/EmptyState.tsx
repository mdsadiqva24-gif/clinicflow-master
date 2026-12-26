import type { ReactNode } from 'react';
import { Button } from './Button';
import { cn } from '../../utils/cn';

export interface EmptyStateAction {
  label: string;
  onClick?: () => void;
  href?: string;
  variant?: 'primary' | 'secondary' | 'outline';
}

export interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description: string;
  action?: EmptyStateAction;
  secondaryAction?: EmptyStateAction;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  className,
}: EmptyStateProps) {
  const renderAction = (item: EmptyStateAction, isPrimary: boolean) => {
    const variant = item.variant ?? (isPrimary ? 'primary' : 'outline');
    if (item.href) {
      return (
        <a
          href={item.href}
          className={cn(
            'inline-flex items-center justify-center h-10 px-4 text-sm font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F766E]',
            variant === 'primary' &&
              'bg-[#0F766E] text-white hover:bg-[#0D9488]',
            variant === 'secondary' &&
              'bg-teal-50 text-teal-900 border border-teal-100 hover:bg-teal-100',
            variant === 'outline' &&
              'bg-white text-slate-700 border border-[#E2E8F0] hover:bg-slate-50 hover:text-slate-900'
          )}
        >
          {item.label}
        </a>
      );
    }

    return (
      <Button variant={variant} onClick={item.onClick}>
        {item.label}
      </Button>
    );
  };

  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center px-6 py-14 rounded-xl bg-white border border-[#E2E8F0] shadow-[0_1px_2px_0_rgb(15_23_42/0.03)]',
        className
      )}
    >
      <div
        className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-[#0F766E] border border-teal-100"
        aria-hidden="true"
      >
        {icon}
      </div>
      <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
        {title}
      </h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-600">
        {description}
      </p>
      {(action || secondaryAction) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {action && renderAction(action, true)}
          {secondaryAction && renderAction(secondaryAction, false)}
        </div>
      )}
    </div>
  );
}
