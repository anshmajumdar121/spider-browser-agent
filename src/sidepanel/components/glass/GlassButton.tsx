// sidepanel/components/glass/GlassButton.tsx
// Primary interactive surface. Three variants:
//   - primary:  solid amber, used for the single most important action
//   - secondary: glass, used for everything else
//   - ghost:    transparent, used for icon-only header buttons
//
// All variants share the same spring micro-interaction.

import { motion, type HTMLMotionProps } from 'framer-motion';
import { forwardRef, type ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost';

interface GlassButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: Variant;
  /** Compact mode for icon-in-toolbar usage. */
  size?: 'sm' | 'md';
  children: ReactNode;
}

const variantStyles: Record<Variant, string> = {
  primary: [
    'bg-amber-400 text-ink-900',
    'hover:bg-amber-300 active:bg-amber-500',
    'shadow-[inset_0_1px_0_0_rgba(255,255,255,0.5),0_8px_20px_-6px_rgba(241,168,38,0.55)]',
    'border border-amber-500/30',
  ].join(' '),

  secondary: [
    'glass text-ink-800',
    'hover:bg-[color:var(--glass-fill)] hover:brightness-105',
    'dark:text-ink-100',
  ].join(' '),

  ghost: [
    'bg-transparent text-ink-700 dark:text-ink-200',
    'hover:bg-ink-900/5 dark:hover:bg-white/5',
    'border border-transparent',
  ].join(' '),
};

const sizeStyles: Record<NonNullable<GlassButtonProps['size']>, string> = {
  sm: 'h-8 px-3 text-xs rounded-lg',
  md: 'h-10 px-4 text-sm rounded-xl',
};

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
  { variant = 'secondary', size = 'md', className = '', children, disabled, ...rest },
  ref,
) {
  return (
    <motion.button
      ref={ref}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 600, damping: 28 }}
      className={[
        'font-medium inline-flex items-center justify-center gap-2',
        'transition-[background,box-shadow,color] duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/50 focus-visible:ring-offset-1',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        sizeStyles[size],
        variantStyles[variant],
        className,
      ].join(' ')}
      disabled={disabled}
      {...rest}
    >
      {children}
    </motion.button>
  );
});
