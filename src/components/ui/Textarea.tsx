import { forwardRef, useId } from 'react';
import type { TextareaHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
  error?: string;
  helperText?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, helperText, id, className, required, rows = 4, ...props },
  ref
) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;
  const errorId = `${textareaId}-error`;
  const helperId = `${textareaId}-helper`;

  return (
    <div className="w-full space-y-1.5">
      <label
        htmlFor={textareaId}
        className="block text-sm font-medium text-slate-800"
      >
        {label}
        {required && (
          <span className="text-rose-600 ml-0.5" aria-hidden="true">
            *
          </span>
        )}
      </label>
      <textarea
        ref={ref}
        id={textareaId}
        rows={rows}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          error ? errorId : helperText ? helperId : undefined
        }
        className={cn(
          'block w-full px-3.5 py-2.5 rounded-lg bg-white text-sm text-slate-900 placeholder:text-slate-400 border transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-[#0F766E]/25 focus:border-[#0F766E] disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed resize-y',
          error
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
            : 'border-[#E2E8F0] hover:border-slate-300',
          className
        )}
        {...props}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-rose-600">
          {error}
        </p>
      ) : (
        helperText && (
          <p id={helperId} className="text-xs text-slate-500">
            {helperText}
          </p>
        )
      )}
    </div>
  );
});
