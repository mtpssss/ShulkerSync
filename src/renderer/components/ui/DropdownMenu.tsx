import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { cn } from '../../lib/utils';
import { ChevronRight } from 'lucide-react';

// ========================================
// Dropdown Menu (Portal-positioned above 3D Glass Cards)
// ========================================

export interface DropdownMenuItem {
  label?: string;
  onClick?: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  type?: 'item' | 'separator' | 'label';
  children?: DropdownMenuItem[];
}

interface DropdownMenuProps {
  trigger:
    | ReactNode
    | ((props: {
        open: boolean;
        onClick: (e?: ReactMouseEvent) => void;
        ref: React.Ref<HTMLButtonElement>;
      }) => ReactNode);
  items: DropdownMenuItem[];
  align?: 'start' | 'end' | 'center';
  side?: 'top' | 'bottom' | 'left' | 'right';
  closeOnSelect?: boolean;
  fullWidth?: boolean;
  className?: string;
}

export function DropdownMenu({
  trigger,
  items,
  align = 'end',
  side = 'bottom',
  closeOnSelect = true,
  fullWidth = false,
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; placement: 'top' | 'bottom' }>({
    top: -9999,
    left: -9999,
    placement: 'bottom',
  });
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const updatePosition = useCallback(() => {
    const anchor = triggerRef.current ?? containerRef.current;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const menuEl = contentRef.current;
    const menuWidth = menuEl?.offsetWidth || 210;
    const menuHeight = menuEl?.offsetHeight || Math.min(items.length * 36 + 16, 320);
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 8;

    let placement: 'top' | 'bottom' = side === 'top' ? 'top' : 'bottom';
    if (placement === 'bottom' && rect.bottom + gap + menuHeight > viewportH - 12 && rect.top > menuHeight + gap) {
      placement = 'top';
    } else if (placement === 'top' && rect.top - gap - menuHeight < 12) {
      placement = 'bottom';
    }

    const top =
      placement === 'bottom'
        ? Math.min(rect.bottom + gap, viewportH - menuHeight - 10)
        : Math.max(10, rect.top - menuHeight - gap);

    let left = rect.left;
    if (align === 'end') {
      left = rect.right - menuWidth;
    } else if (align === 'center') {
      left = rect.left + rect.width / 2 - menuWidth / 2;
    }
    left = Math.max(10, Math.min(left, viewportW - menuWidth - 10));

    setCoords({ top, left, placement });
  }, [align, items.length, side]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(raf);
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (contentRef.current?.contains(target)) return;
      setOpen(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    const handleScrollOrResize = () => updatePosition();

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [open, updatePosition]);

  const handleToggle = (e?: ReactMouseEvent) => {
    e?.stopPropagation();
    e?.preventDefault();
    if (!open) {
      updatePosition();
      setOpen(true);
    } else {
      setOpen(false);
    }
  };

  const renderItems = (menuItems: DropdownMenuItem[], level = 0) => (
    <div role="menu" className="py-1.5 px-1.5" aria-level={level + 1}>
      {menuItems.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={index} className="dropdown-separator my-1" role="separator" />;
        }
        if (item.type === 'label') {
          return (
            <div
              key={index}
              className="px-2.5 py-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-text-muted"
              role="heading"
            >
              {item.label}
            </div>
          );
        }

        const hasSubmenu = item.children && item.children.length > 0;

        return (
          <div key={index} className="relative group/sub" role="none">
            <button
              type="button"
              role="menuitem"
              onClick={e => {
                e.stopPropagation();
                if (!item.disabled && item.onClick) {
                  item.onClick();
                  if (closeOnSelect && !hasSubmenu) setOpen(false);
                }
              }}
              disabled={item.disabled}
              className={cn(
                'w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-lg',
                'transition-colors text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/85',
                'focus-visible:outline-none focus-visible:bg-bg-tertiary',
                item.danger &&
                  'text-semantic-error hover:text-semantic-error hover:bg-semantic-error/[0.12]',
                item.disabled && 'opacity-45 cursor-not-allowed pointer-events-none',
              )}
              aria-haspopup={hasSubmenu ? 'menu' : undefined}
            >
              {item.icon && (
                <span className="flex-shrink-0 w-4 h-4 flex items-center justify-center">
                  {item.icon}
                </span>
              )}
              <span className="flex-1 text-left truncate">{item.label}</span>
              {item.shortcut && (
                <span className="text-[11px] text-text-muted font-mono ml-2">{item.shortcut}</span>
              )}
              {hasSubmenu && <ChevronRight className="w-3.5 h-3.5 text-text-muted" />}
            </button>

            {hasSubmenu && (
              <div className="hidden group-hover/sub:block absolute left-full top-0 ml-1.5 glass-strong rounded-xl border border-border-primary shadow-2xl min-w-[180px] z-[1005]">
                {renderItems(item.children!, level + 1)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div
      className={cn('relative', fullWidth ? 'flex w-full' : 'inline-flex')}
      ref={containerRef}
      onClick={e => e.stopPropagation()}
      onMouseDown={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
    >
      {typeof trigger === 'function' ? (
        trigger({ open, onClick: handleToggle, ref: triggerRef })
      ) : (
        <div
          onClick={handleToggle}
          aria-haspopup="menu"
          aria-expanded={open}
          className={cn(
            'cursor-pointer focus-visible:outline-none',
            fullWidth ? 'flex w-full' : 'inline-flex',
          )}
        >
          {trigger}
        </div>
      )}

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                ref={contentRef}
                initial={{
                  opacity: 0,
                  scale: 0.96,
                  y: coords.placement === 'bottom' ? -4 : 4,
                }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{
                  opacity: 0,
                  scale: 0.96,
                  y: coords.placement === 'bottom' ? -4 : 4,
                }}
                transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                onClick={e => e.stopPropagation()}
                onMouseDown={e => e.stopPropagation()}
                onPointerDown={e => e.stopPropagation()}
                className={cn(
                  'cursor-reactive fixed z-[9999] overflow-hidden glass-strong rounded-xl border border-border-secondary shadow-2xl',
                  'min-w-[196px] max-w-[300px]',
                  className,
                )}
                role="menu"
                style={{
                  position: 'fixed',
                  top: coords.top,
                  left: coords.left,
                }}
              >
                {renderItems(items)}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  );
}

// ========================================
// Context Menu (Right-click)
// ========================================

interface ContextMenuProps {
  isOpen: boolean;
  onClose: () => void;
  items: DropdownMenuItem[];
  x: number;
  y: number;
}

export function ContextMenu({ isOpen, onClose, items, x, y }: ContextMenuProps) {
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    function handleClickOutside(event: MouseEvent) {
      if (contentRef.current && !contentRef.current.contains(event.target as Node)) {
        onClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={contentRef}
      className="fixed z-[999] glass-strong rounded-xl border border-border-secondary shadow-2xl py-1.5 px-1.5 min-w-[190px] animate-in"
      style={{ left: x, top: y }}
      role="menu"
    >
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={index} className="dropdown-separator" role="separator" />;
        }
        return (
          <button
            type="button"
            key={index}
            role="menuitem"
            onClick={e => {
              e.stopPropagation();
              if (!item.disabled && item.onClick) {
                item.onClick();
                onClose();
              }
            }}
            disabled={item.disabled}
            className={cn(
              'w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-lg',
              'transition-colors text-text-secondary hover:text-text-primary hover:bg-bg-tertiary/85',
              'focus-visible:outline-none focus-visible:bg-bg-tertiary',
              item.danger && 'text-semantic-error hover:bg-semantic-error/[0.12]',
              item.disabled && 'opacity-50 cursor-not-allowed',
            )}
          >
            {item.icon && <span className="flex-shrink-0 w-4 h-4">{item.icon}</span>}
            <span className="flex-1 text-left truncate">{item.label}</span>
            {item.shortcut && <span className="text-xs text-text-muted font-mono">{item.shortcut}</span>}
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

// ========================================
// Avatar (with Resilient External Image Fallback)
// ========================================

interface AvatarProps {
  src?: string;
  alt?: string;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  status?: 'online' | 'away' | 'busy' | 'offline';
  className?: string;
}

export function Avatar({ src, alt, name, size = 'md', status, className }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const sizes = {
    xs: 'w-6 h-6 text-[10px]',
    sm: 'w-8 h-8 text-xs',
    md: 'w-10 h-10 text-sm',
    lg: 'w-12 h-12 text-base',
    xl: 'w-16 h-16 text-lg',
  };

  const statusSizes = {
    xs: 'w-1.5 h-1.5',
    sm: 'w-2 h-2',
    md: 'w-2.5 h-2.5',
    lg: 'w-3 h-3',
    xl: 'w-3.5 h-3.5',
  };

  const statusColors = {
    online: 'bg-semantic-success',
    away: 'bg-semantic-warning',
    busy: 'bg-semantic-error',
    offline: 'bg-text-muted',
  };

  const getInitials = (value: string) =>
    value
      .replace(/^@/, '')
      .split(/[\s_-]+/)
      .filter(Boolean)
      .map(part => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2) || '?';

  const showImage = Boolean(src && failedSrc !== src);

  return (
    <div className={cn('relative inline-flex shrink-0', className)}>
      {showImage ? (
        <img
          src={src}
          alt={alt || name || 'Avatar'}
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src ?? null)}
          className={cn(
            'rounded-full object-cover border border-border-primary bg-bg-tertiary',
            sizes[size],
          )}
        />
      ) : (
        <div
          className={cn(
            'rounded-full bg-accent-primary/[0.12] border border-border-primary flex items-center justify-center font-mono font-semibold text-text-primary',
            sizes[size],
          )}
        >
          {name ? getInitials(name) : '?'}
        </div>
      )}
      {status && (
        <span
          className={cn(
            'absolute bottom-0 right-0 rounded-full border-2 border-bg-primary',
            statusSizes[size],
            statusColors[status],
          )}
          aria-label={status}
        />
      )}
    </div>
  );
}
