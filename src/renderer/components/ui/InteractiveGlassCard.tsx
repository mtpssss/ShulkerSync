import {
  forwardRef,
  useCallback,
  useRef,
  type HTMLAttributes,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
  type MotionStyle,
} from 'framer-motion';
import { cn } from '../../lib/utils';

export interface InteractiveGlassCardProps
  extends Omit<
    HTMLAttributes<HTMLDivElement>,
    'onAnimationStart' | 'onDrag' | 'onDragEnd' | 'onDragStart'
  > {
  children: ReactNode;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  variant?: 'default' | 'elevated' | 'strong';
  /** Kept for API compatibility; zero parallax/tilt offset is applied to avoid hover overflow */
  tiltDegree?: number;
  hoverLift?: number;
  hoverScale?: number;
  disableTilt?: boolean;
  selected?: boolean;
}

export const InteractiveGlassCard = forwardRef<HTMLDivElement, InteractiveGlassCardProps>(
  (
    {
      children,
      className,
      padding = 'md',
      variant = 'default',
      selected = false,
      style,
      onPointerMove,
      onPointerEnter,
      onPointerLeave,
      // Cursor-driven 3D perspective tilt (safe bounded tilt, no scale/lift overflow)
      tiltDegree = 4.5,
      hoverLift: _hoverLift,
      hoverScale: _hoverScale,
      disableTilt = false,
      ...props
    },
    forwardedRef,
  ) => {
    const localRef = useRef<HTMLDivElement | null>(null);

    const setRefs = useCallback(
      (node: HTMLDivElement | null) => {
        localRef.current = node;
        if (typeof forwardedRef === 'function') {
          forwardedRef(node);
        } else if (forwardedRef) {
          forwardedRef.current = node;
        }
      },
      [forwardedRef],
    );

    const safeTilt = disableTilt ? 0 : Math.min(Math.max(tiltDegree, 0), 6);
    const rawRotateX = useMotionValue(0);
    const rawRotateY = useMotionValue(0);
    const rawGlowOpacity = useMotionValue(0);
    const mouseX = useMotionValue(-200);
    const mouseY = useMotionValue(-200);

    const rotateX = useSpring(rawRotateX, { stiffness: 260, damping: 24, mass: 0.55 });
    const rotateY = useSpring(rawRotateY, { stiffness: 260, damping: 24, mass: 0.55 });
    const glowOpacity = useSpring(rawGlowOpacity, { stiffness: 320, damping: 32 });

    const spotlightBg = useMotionTemplate`radial-gradient(320px circle at ${mouseX}px ${mouseY}px, var(--glass-spotlight), transparent 72%)`;
    const borderGlowBg = useMotionTemplate`radial-gradient(220px circle at ${mouseX}px ${mouseY}px, rgba(var(--rgb-accent-primary), 0.22), transparent 70%)`;

    const isMotionReduced = () =>
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('reduce-motion');

    const updateTiltFromPointer = (clientX: number, clientY: number, rect: DOMRect) => {
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      mouseX.set(relX);
      mouseY.set(relY);
      if (safeTilt > 0 && rect.width > 0 && rect.height > 0) {
        const nx = (relX / rect.width) * 2 - 1; // -1..1
        const ny = (relY / rect.height) * 2 - 1; // -1..1
        // Cursor-depressed tilt: pressed side tilts slightly away into the screen
        rawRotateX.set(ny * safeTilt);
        rawRotateY.set(-nx * safeTilt);
      }
    };

    const handlePointerEnter = (e: PointerEvent<HTMLDivElement>) => {
      onPointerEnter?.(e);
      if (isMotionReduced()) return;
      const el = localRef.current;
      if (el) {
        updateTiltFromPointer(e.clientX, e.clientY, el.getBoundingClientRect());
      }
      rawGlowOpacity.set(1);
    };

    const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(e);
      if (isMotionReduced()) return;
      const el = localRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      updateTiltFromPointer(e.clientX, e.clientY, rect);
    };

    const handlePointerLeave = (e: PointerEvent<HTMLDivElement>) => {
      onPointerLeave?.(e);
      rawRotateX.set(0);
      rawRotateY.set(0);
      rawGlowOpacity.set(0);
    };

    const paddings = {
      none: '',
      sm: 'p-4',
      md: 'p-5',
      lg: 'p-6',
    };

    const variants = {
      default: 'glass',
      elevated: 'glass-surface',
      strong: 'glass-strong',
    };

    return (
      <motion.div
        ref={setRefs}
        onPointerEnter={handlePointerEnter}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={{
          ...(style as MotionStyle),
          transformPerspective: 950,
          rotateX: safeTilt > 0 ? rotateX : 0,
          rotateY: safeTilt > 0 ? rotateY : 0,
          transformOrigin: 'center center',
        }}
        className={cn(
          'group/glass relative overflow-hidden rounded-2xl will-change-transform transition-[border-color,box-shadow,background-color] duration-200',
          variants[variant],
          paddings[padding],
          'hover:border-[color:var(--glass-border-hover)] hover:shadow-[var(--shadow-glass-hover)]',
          selected && 'border-accent-primary/45 ring-1 ring-accent-primary/25 shadow-glow',
          className,
        )}
        {...props}
      >
        {/* Top specular highlight edge */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[color:var(--color-border-specular)] to-transparent opacity-80"
        />

        {/* Cursor-tracking local illumination / darkening (zero translation) */}
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 rounded-2xl"
          style={{
            opacity: glowOpacity,
            background: spotlightBg,
          }}
        />

        {/* Cursor-tracking reactive border shell glow */}
        <motion.div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 rounded-2xl p-px"
          style={{
            opacity: glowOpacity,
            background: borderGlowBg,
            WebkitMask:
              'linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)',
            WebkitMaskComposite: 'xor',
            maskComposite: 'exclude',
          }}
        />

        {/* Card content */}
        <div className="relative z-10 flex h-full w-full flex-col">{children}</div>
      </motion.div>
    );
  },
);

InteractiveGlassCard.displayName = 'InteractiveGlassCard';
