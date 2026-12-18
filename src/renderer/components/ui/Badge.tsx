import { forwardRef, type HTMLAttributes } from 'react';
import { cn } from '../../lib/utils';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'primary' | 'secondary' | 'success' | 'warning' | 'error' | 'info' | 'neutral';
  size?: 'sm' | 'md' | 'lg';
  dot?: boolean;
  dotColor?: string;
}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(
  ({ className, variant = 'neutral', size = 'md', dot, dotColor, children, ...props }, ref) => {
    const variants = {
      primary: 'bg-accent-primary/10 text-accent-primary border border-accent-primary/20',
      secondary: 'bg-bg-tertiary text-text-secondary border border-border-primary',
      success: 'bg-semantic-success/10 text-semantic-success border border-semantic-success/20',
      warning: 'bg-semantic-warning/10 text-semantic-warning border border-semantic-warning/20',
      error: 'bg-semantic-error/10 text-semantic-error border border-semantic-error/20',
      info: 'bg-semantic-info/10 text-semantic-info border border-semantic-info/20',
      neutral: 'bg-bg-tertiary text-text-secondary border border-border-primary',
    };

    const sizes = {
      sm: 'px-2 py-0.5 text-xs gap-1',
      md: 'px-2.5 py-0.5 text-xs gap-1.5',
      lg: 'px-3 py-1 text-sm gap-2',
    };

    return (
      <span
        ref={ref}
        className={cn(
          'inline-flex items-center font-medium rounded-full border',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {dot && (
          <span
            className="w-1.5 h-1.5 rounded-full flex-shrink-0"
            style={{ backgroundColor: dotColor || 'currentColor' }}
          />
        )}
        {children}
      </span>
    );
  }
);

Badge.displayName = 'Badge';

// ========================================
// Status Badge (for server states)
// ========================================

import { type ServerState, type SyncStatus } from '../../lib/types';

interface StatusBadgeProps {
  state?: ServerState;
  syncStatus?: SyncStatus;
  size?: 'sm' | 'md';
  showLabel?: boolean;
  className?: string;
}

const STATE_CONFIG: Record<ServerState, { label: string; color: string; bg: string; icon: React.ReactNode }> = {
  stopped: { label: 'Stopped', color: 'text-text-muted', bg: 'bg-text-muted/10', icon: '⏹️' },
  starting: { label: 'Starting', color: 'text-semantic-warning', bg: 'bg-semantic-warning/10', icon: '⏳' },
  running: { label: 'Running', color: 'text-semantic-success', bg: 'bg-semantic-success/10', icon: '▶️' },
  stopping: { label: 'Stopping', color: 'text-semantic-warning', bg: 'bg-semantic-warning/10', icon: '⏸️' },
  error: { label: 'Error', color: 'text-semantic-error', bg: 'bg-semantic-error/10', icon: '❌' },
  syncing: { label: 'Syncing', color: 'text-semantic-info', bg: 'bg-semantic-info/10', icon: '🔄' },
  updating: { label: 'Updating', color: 'text-semantic-info', bg: 'bg-semantic-info/10', icon: '📦' },
  backing_up: { label: 'Backing up', color: 'text-semantic-info', bg: 'bg-semantic-info/10', icon: '💾' },
  restoring: { label: 'Restoring', color: 'text-semantic-info', bg: 'bg-semantic-info/10', icon: '📥' },
};

const SYNC_CONFIG: Record<SyncStatus, { label: string; color: string; bg: string }> = {
  idle: { label: 'Idle', color: 'text-text-muted', bg: 'bg-text-muted/10' },
  syncing: { label: 'Syncing', color: 'text-semantic-info', bg: 'bg-semantic-info/10' },
  success: { label: 'Synced', color: 'text-semantic-success', bg: 'bg-semantic-success/10' },
  error: { label: 'Error', color: 'text-semantic-error', bg: 'bg-semantic-error/10' },
  conflict: { label: 'Conflict', color: 'text-semantic-warning', bg: 'bg-semantic-warning/10' },
};

export function StatusBadge({ state, syncStatus, size = 'md', showLabel = true, className }: StatusBadgeProps) {
  const sizes = {
    sm: 'px-2 py-0.5 text-xs gap-1',
    md: 'px-2.5 py-0.5 text-xs gap-1.5',
  };

  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      {state && (
        <span className={cn(
          'inline-flex items-center font-medium rounded-full border',
          STATE_CONFIG[state].bg,
          STATE_CONFIG[state].color,
          'border-current/20',
          sizes[size]
        )}>
          {showLabel && <span>{STATE_CONFIG[state].label}</span>}
        </span>
      )}
      {syncStatus && syncStatus !== 'idle' && (
        <span className={cn(
          'inline-flex items-center font-medium rounded-full border',
          SYNC_CONFIG[syncStatus].bg,
          SYNC_CONFIG[syncStatus].color,
          'border-current/20',
          sizes[size]
        )}>
          {showLabel && <span>Sync: {SYNC_CONFIG[syncStatus].label}</span>}
        </span>
      )}
    </div>
  );
}

// ========================================
// Dot Indicator
// ========================================

interface DotIndicatorProps {
  color?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  pulse?: boolean;
  className?: string;
  title?: string;
}

export function DotIndicator({ color = 'currentColor', size = 'md', pulse = false, className, title }: DotIndicatorProps) {
  const sizes = {
    xs: 'w-1.5 h-1.5',
    sm: 'w-2 h-2',
    md: 'w-2.5 h-2.5',
    lg: 'w-3 h-3',
  };

  return (
    <span
      className={cn(
        'inline-block rounded-full',
        sizes[size],
        pulse && 'animate-pulse-soft',
        className
      )}
      style={{ backgroundColor: color }}
      title={title}
    />
  );
}