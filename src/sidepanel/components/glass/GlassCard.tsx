// sidepanel/components/glass/GlassCard.tsx
// Foundational Liquid Glass surface. All elevated UI in Spider sits in one
// of these. Two intensities: regular and "strong" (for primary elevation).
//
// We avoid a heavy `<Card>` API. This is just a div with the right classes
// and an optional motion variant — no slots, no headers, no footers.
// Composition stays in the consumer.

import { motion, type HTMLMotionProps } from 'framer-motion';
import { forwardRef } from 'react';

interface GlassCardProps extends HTMLMotionProps<'div'> {
  /** 'strong' is for the primary panel/dialog; default is for nested cards. */
  intensity?: 'regular' | 'strong';
  /** Disable the entrance animation (e.g. for cards inside an already-animated parent). */
  noAnimate?: boolean;
}

export const GlassCard = forwardRef<HTMLDivElement, GlassCardProps>(function GlassCard(
  { intensity = 'regular', noAnimate = false, className = '', children, ...rest },
  ref,
) {
  const base = intensity === 'strong' ? 'glass-strong' : 'glass';

  // Soft rise entrance. The spring is intentional — not the AI-default
  // `transition: all 200ms ease`. This springs into place with overshoot ~0,
  // which feels physical without being bouncy.
  const motionProps = noAnimate
    ? {}
    : {
        initial: { opacity: 0, y: 8, scale: 0.985 },
        animate: { opacity: 1, y: 0, scale: 1 },
        transition: { type: 'spring' as const, stiffness: 380, damping: 32, mass: 0.6 },
      };

  return (
    <motion.div
      ref={ref}
      className={`${base} ${className}`}
      {...motionProps}
      {...rest}
    >
      {children}
    </motion.div>
  );
});
