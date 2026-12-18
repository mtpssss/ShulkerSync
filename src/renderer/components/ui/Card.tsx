import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { InteractiveGlassCard } from './InteractiveGlassCard';
import { RollingNumber } from './RollingNumber';

// ========================================
// Card (Spatial Frosted Glass)
// ========================================

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'outlined' | 'glass';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  hover?: boolean;
  interactive?: boolean;
  /** Enable 3D cursor-press tilt & radial glow */
  tilt?: boolean;
  tiltDegree?: number;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  (
    {
      className,
      variant = 'default',
      padding = 'lg',
      hover = false,
      interactive = false,
      tilt = false,
      tiltDegree = 4,
      children,
      ...props
    },
    ref
  ) => {
    if (tilt || interactive) {
      return (
        <InteractiveGlassCard
          ref={ref}
          padding={padding}
          variant={variant === 'elevated' ? 'elevated' : 'default'}
          tiltDegree={tiltDegree}
          className={cn(interactive && 'cursor-pointer', className)}
          {...props}
        >
          {children}
        </InteractiveGlassCard>
      );
    }

    const variants = {
      default: 'glass',
      elevated: 'glass-surface',
      outlined: 'bg-bg-secondary/40 backdrop-blur-md border border-border-secondary',
      glass: 'glass-strong',
    };

    const paddings = {
      none: '',
      sm: 'p-4',
      md: 'p-5',
      lg: 'p-6',
    };

    const hoverStyles = hover
      ? 'hover:border-[color:var(--glass-border-hover)] hover:shadow-[var(--shadow-glass-hover)]'
      : '';

    return (
      <div
        ref={ref}
        className={cn(
          'cursor-reactive relative overflow-hidden rounded-2xl transition-[border-color,box-shadow] duration-200',
          variants[variant],
          paddings[padding],
          hoverStyles,
          className
        )}
        {...props}
      >
        {children}
      </div>
    );
  }
);

Card.displayName = 'Card';

// ========================================
// Card Sub-components
// ========================================

export const CardHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div ref={ref} className={cn('flex flex-col space-y-1.5', className)} {...props}>
      {children}
    </div>
  )
);
CardHeader.displayName = 'CardHeader';

export const CardTitle = forwardRef<HTMLHeadingElement, HTMLAttributes<HTMLHeadingElement>>(
  ({ className, children, ...props }, ref) => (
    <h3 ref={ref} className={cn('text-lg font-semibold text-text-primary', className)} {...props}>
      {children}
    </h3>
  )
);
CardTitle.displayName = 'CardTitle';

export const CardDescription = forwardRef<HTMLParagraphElement, HTMLAttributes<HTMLParagraphElement>>(
  ({ className, children, ...props }, ref) => (
    <p ref={ref} className={cn('text-sm text-text-muted', className)} {...props}>
      {children}
    </p>
  )
);
CardDescription.displayName = 'CardDescription';

export const CardContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div ref={ref} className={cn('mt-4', className)} {...props}>
      {children}
    </div>
  )
);
CardContent.displayName = 'CardContent';

export const CardFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, children, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('flex items-center justify-end gap-3 mt-4 pt-4 border-t border-border-primary', className)}
      {...props}
    >
      {children}
    </div>
  )
);
CardFooter.displayName = 'CardFooter';

// ========================================
// Stat Card (Interactive 3D Tilt Glass Widget)
// ========================================

interface StatCardProps {
  title: string;
  value: string | number;
  icon?: ReactNode;
  trend?: {
    value: number;
    label?: string;
    positive?: boolean;
  };
  subtitle?: string;
  className?: string;
  onClick?: () => void;
}

export function StatCard({
  title,
  value,
  icon,
  trend,
  subtitle,
  className,
  onClick,
}: StatCardProps) {
  return (
    <InteractiveGlassCard
      padding="md"
      tiltDegree={6}
      hoverLift={-4}
      hoverScale={1.015}
      className={cn(onClick && 'cursor-pointer', className)}
      onClick={onClick}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wider text-text-muted font-mono">
            {title}
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-text-primary tabular-nums">
            <RollingNumber value={value} />
          </p>
          {trend && (
            <div className="mt-1.5 flex items-center gap-1.5">
              <span
                className={cn(
                  'text-xs font-medium tabular-nums',
                  trend.positive !== false ? 'text-semantic-success' : 'text-semantic-error'
                )}
              >
                {trend.positive !== false ? '↑' : '↓'} {Math.abs(trend.value).toFixed(0)}%
              </span>
              {trend.label && <span className="text-xs text-text-muted">{trend.label}</span>}
            </div>
          )}
          {subtitle && <p className="mt-1 line-clamp-1 text-xs text-text-muted">{subtitle}</p>}
        </div>
        {icon && (
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border-primary bg-bg-tertiary/70 text-text-primary">
            {icon}
          </div>
        )}
      </div>
    </InteractiveGlassCard>
  );
}
