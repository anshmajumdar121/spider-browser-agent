// sidepanel/components/glass/GlassInput.tsx
import { forwardRef, type InputHTMLAttributes } from 'react';

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export const GlassInput = forwardRef<HTMLInputElement, Props>(function GlassInput(
  { label, hint, error, className = '', ...rest },
  ref,
) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <label className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-600 dark:text-ink-300">
          {label}
        </label>
      )}
      <input
        ref={ref}
        className={[
          'glass h-10 rounded-xl px-3.5 text-sm text-ink-900 dark:text-ink-50',
          'placeholder:text-ink-400 dark:placeholder:text-ink-500',
          'focus:outline-none focus:ring-2 focus:ring-amber-400/50',
          'disabled:opacity-50',
          error ? 'ring-2 ring-red-400/60' : '',
          className,
        ].join(' ')}
        {...rest}
      />
      {(hint || error) && (
        <p className={`text-[11px] ${error ? 'text-red-600 dark:text-red-400' : 'text-ink-500'}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
});
