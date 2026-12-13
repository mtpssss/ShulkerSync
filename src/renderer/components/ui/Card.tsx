import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/utils';

// ========================================
// Card
// ========================================

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  variant?: 'default' | 'elevated' | 'outlined' | 'glass';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  hover?: boolean;
  interactive?: boolean;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, variant = 'default', padding = 'md', hover = false, interactive = false, children, ...props }, ref) => {
    const variants = {
      default: 'bg-bg-elevated border border-border-primary',
      elevated: 'bg-bg-elevated shadow-lg border border-border-primary/50',
      outlined: 'bg-transparent border-2 border-border-primary',
      glass: 'glass',
    };

    const paddings = {
      none: '',
      sm: 'p-4',
      md: 'p-5',
      lg: 'p-6',
    };

    const interactiveStyles = interactive
      ? 'cursor-pointer active:scale-[0.98] transition-transform duration-150'
      : '';

    const hoverStyles = hover
      ? 'hover:border-border-secondary hover:shadow-md transition-all duration-300'
      : '';

    return (
      <div
        ref={ref}
        className={cn(
          'rounded-2xl',
          variants[variant],
          paddings[padding],
          interactiveStyles,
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
// Card Header / Title / Description / Content / Footer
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
// Stat Card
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
    <Card
      padding="md"
      hover={!!onClick}
      interactive={!!onClick}
      className={cn('flex items-start gap-4', className)}
      onClick={onClick}
    >
      {icon && (
        <div className="flex-shrink-0 w-12 h-12 rounded-xl bg-accent-primary/10 text-accent-primary flex items-center justify-center">
          {icon}
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-text-muted">{title}</p>
        <p className="text-2xl font-bold text-text-primary mt-1 tabular-nums">{value}</p>
        {trend && (
          <div className="flex items-center gap-1.5 mt-1.5">
            <span className={cn(
              'text-xs font-medium',
              trend.positive !== false ? 'text-semantic-success' : 'text-semantic-error'
            )}>
              {trend.positive !== false ? '↑' : '↓'} {Math.abs(trend.value).toFixed(1)}%
            </span>
            {trend.label && (
              <span className="text-xs text-text-muted">{trend.label}</span>
            )}
          </div>
        )}
        {subtitle && (
          <p className="text-xs text-text-muted mt-1 line-clamp-1">{subtitle}</p>
        )}
      </div>
    </Card>
  );
}

// ========================================
// Server Card
// ========================================

import { Server, Play, Square, RotateCcw, Settings, Trash2, ChevronDown, ChevronUp, ExternalLink } from 'lucide-react';
import { Button, IconButton, ToggleButton } from './Button';
import { Badge } from './Badge';
import { formatUptime, formatBytes, getServerTypeColor, getServerTypeBadge } from '../../lib/utils';
import { SERVER_STATE_LABELS } from '../../lib/types';
import type { ServerConfig, ServerStatus, ServerState } from '../../lib/types';

interface ServerCardProps {
  server: ServerConfig;
  status?: ServerStatus;
  expanded?: boolean;
  onExpand?: (id: string) => void;
  onStart?: (id: string) => void;
  onStop?: (id: string) => void;
  onRestart?: (id: string) => void;
  onSettings?: (id: string) => void;
  onDelete?: (id: string) => void;
  onConsole?: (id: string) => void;
  onLogs?: (id: string) => void;
  onSync?: (id: string) => void;
}

export function ServerCard({
  server,
  status,
  expanded = false,
  onExpand,
  onStart,
  onStop,
  onRestart,
  onSettings,
  onDelete,
  onConsole,
  onLogs,
  onSync,
}: ServerCardProps) {
  const state = status?.state || 'stopped';
  const syncStatus = status?.sync_status || 'idle';
  const isRunning = state === 'running';
  const isStarting = state === 'starting';
  const isStopping = state === 'stopping';
  const canStart = state === 'stopped' || state === 'error';
  const canStop = isRunning;
  const canRestart = isRunning;

  const getStateColor = (s: ServerState) => {
    switch (s) {
      case 'running': return 'text-semantic-success';
      case 'starting': case 'syncing': case 'updating': return 'text-semantic-warning';
      case 'stopping': return 'text-semantic-warning';
      case 'error': return 'text-semantic-error';
      default: return 'text-text-muted';
    }
  };

  const getStateBg = (s: ServerState) => {
    switch (s) {
      case 'running': return 'bg-semantic-success/10 border-semantic-success/20';
      case 'starting': case 'syncing': case 'updating': return 'bg-semantic-warning/10 border-semantic-warning/20';
      case 'stopping': return 'bg-semantic-warning/10 border-semantic-warning/20';
      case 'error': return 'bg-semantic-error/10 border-semantic-error/20';
      default: return 'bg-bg-tertiary border-border-primary';
    }
  };

  return (
    <Card
      variant="default"
      padding="md"
      className="flex flex-col"
    >
      {/* Header */}
      <div className="flex items-start gap-4">
        <div className="flex-shrink-0 w-12 h-12 rounded-xl bg-accent-primary/10 flex items-center justify-center">
          <Server className="w-6 h-6 text-accent-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-text-primary truncate">{server.name}</h3>
            <Badge variant="neutral" className={getServerTypeBadge(server.type)}>{server.type}</Badge>
            <Badge variant="neutral" className="font-mono text-xs">{server.version}</Badge>
          </div>
          <p className="text-sm text-text-muted mt-1 truncate flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-text-muted/50" />
            {server.serverDir}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <span className={cn(
            'badge-dot',
            state === 'running' && 'running',
            state === 'starting' && 'starting',
            state === 'stopping' && 'stopping',
            state === 'error' && 'error',
            state === 'syncing' && 'syncing',
            state === 'stopped' && 'stopped'
          )} />
          <IconButton
            onClick={() => onExpand?.(server.id)}
            aria-label={expanded ? 'Collapse' : 'Expand'}
            size="sm"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </IconButton>
        </div>
      </div>

      {/* Expanded Content */}
      {expanded && (
        <div className="mt-4 space-y-4 animate-in">
          {/* Status Row */}
          <div className="flex flex-wrap items-center gap-3">
            <Badge className={cn(getStateBg(state), getStateColor(state))}>
              {SERVER_STATE_LABELS[state] || state}
            </Badge>
            {syncStatus !== 'idle' && (
              <Badge className={cn(
                syncStatus === 'success' && 'badge-success',
                syncStatus === 'syncing' && 'badge-warning',
                syncStatus === 'error' && 'badge-error',
                syncStatus === 'conflict' && 'badge-warning'
              )}>
                Sync: {syncStatus}
              </Badge>
            )}
            {status?.pid && (
              <Badge variant="neutral" className="font-mono">PID: {status.pid}</Badge>
            )}
          </div>

          {/* Metrics Grid */}
          {isRunning && status && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatCard
                title="Memory"
                value={`${formatBytes(status.metrics?.memoryUsed || 0)} / ${formatBytes(status.metrics?.memoryMax || 0)}`}
                icon={<div className="w-5 h-5 text-blue-400">💾</div>}
              />
              <StatCard
                title="CPU"
                value={`${(status.metrics?.cpuUsage || 0).toFixed(1)}%`}
                icon={<div className="w-5 h-5 text-orange-400">⚡</div>}
              />
              <StatCard
                title="Players"
                value={`${status.players?.length || 0} / ${server.network.maxPlayers}`}
                icon={<div className="w-5 h-5 text-green-400">👥</div>}
              />
              <StatCard
                title="Uptime"
                value={status.startTime ? formatUptime(Math.floor((Date.now() - new Date(status.startTime).getTime()) / 1000)) : 'N/A'}
                icon={<div className="w-5 h-5 text-purple-400">⏱️</div>}
              />
            </div>
          )}

          {/* Git Sync Section */}
          {server.git.enabled && server.git.repoUrl && (
            <div className="border-t border-border-primary pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm">
                  <ExternalLink className="w-4 h-4 text-text-muted" />
                  <span className="text-text-secondary font-mono truncate max-w-[200px]">
                    {server.git.repoUrl.replace(/^https?:\/\//, '').replace(/\.git$/, '')}
                  </span>
                  <Badge variant="neutral" className="font-mono">{server.git.branch}</Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>}
                    onClick={() => onSync?.(server.id)}
                    disabled={syncStatus === 'syncing'}
                  >
                    Pull
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    leftIcon={<svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="19" x2="12" y2="5" /><polyline points="19 12 12 5 5 12" /></svg>}
                    onClick={() => onSync?.(server.id)}
                    disabled={syncStatus === 'syncing'}
                  >
                    Push
                  </Button>
                </div>
              </div>
              {status?.lastSync && (
                <p className="text-xs text-text-muted">
                  Last sync: {new Date(status.lastSync).toLocaleString()}
                </p>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-2 border-t border-border-primary pt-4">
            <Button
              variant="success"
              size="sm"
              leftIcon={<Play className="w-4 h-4" />}
              onClick={() => onStart?.(server.id)}
              disabled={!canStart}
              className="flex-1 min-w-[100px]"
            >
              Start
            </Button>
            <Button
              variant="danger"
              size="sm"
              leftIcon={<Square className="w-4 h-4" />}
              onClick={() => onStop?.(server.id)}
              disabled={!canStop}
              className="flex-1 min-w-[100px]"
            >
              Stop
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<RotateCcw className="w-4 h-4" />}
              onClick={() => onRestart?.(server.id)}
              disabled={!canRestart}
              className="flex-1 min-w-[100px]"
            >
              Restart
            </Button>
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>}
              onClick={() => onConsole?.(server.id)}
              className="flex-1 min-w-[100px]"
            >
              Console
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}