import { useState, useRef, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { X, ChevronRight } from 'lucide-react';
import { Portal } from './Portal';

// ========================================
// Dropdown Menu
// ========================================

export interface DropdownMenuItem {
  label: string;
  onClick: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  shortcut?: string;
  type?: 'item' | 'separator' | 'label';
  children?: DropdownMenuItem[]; // For submenus
}

interface DropdownMenuProps {
  trigger: ReactNode;
  items: DropdownMenuItem[];
  align?: 'start' | 'end' | 'center';
  side?: 'top' | 'bottom' | 'left' | 'right';
  sideOffset?: number;
  closeOnSelect?: boolean;
  className?: string;
}

export function DropdownMenu({
  trigger,
  items,
  align = 'start',
  side = 'bottom',
  sideOffset = 4,
  closeOnSelect = true,
  className,
}: DropdownMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        if (contentRef.current && !contentRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (!open) return;
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const renderItems = (items: DropdownMenuItem[], level = 0) => (
    <div role="menu" className="py-1" aria-level={level + 1}>
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={index} className="dropdown-separator" role="separator" />;
        }
        if (item.type === 'label') {
          return (
            <div key={index} className="dropdown-label" role="heading">
              {item.label}
            </div>
          );
        }

        const hasSubmenu = item.children && item.children.length > 0;

        return (
          <div key={index} className="relative" role="none">
            <button
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                if (!item.disabled) {
                  item.onClick();
                  if (closeOnSelect && !hasSubmenu) setOpen(false);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  if (!item.disabled) {
                    item.onClick();
                    if (closeOnSelect && !hasSubmenu) setOpen(false);
                  }
                }
                if (e.key === 'ArrowRight' && hasSubmenu) {
                  e.preventDefault();
                  // Focus submenu
                }
              }}
              disabled={item.disabled}
              className={cn(
                'dropdown-item w-full flex items-center gap-2 px-3 py-2 text-sm',
                'transition-colors',
                'focus-visible:outline-none focus-visible:bg-bg-tertiary',
                item.danger && 'text-semantic-error hover:bg-semantic-error/10',
                item.disabled && 'opacity-50 cursor-not-allowed'
              )}
              aria-haspopup={hasSubmenu ? 'menu' : false}
              aria-expanded={hasSubmenu ? open : undefined}
            >
              {item.icon && <span className="flex-shrink-0 w-4 h-4">{item.icon}</span>}
              <span className="flex-1 text-left truncate">{item.label}</span>
              {item.shortcut && (
                <span className="text-xs text-text-muted font-mono">{item.shortcut}</span>
              )}
              {hasSubmenu && <ChevronRight className="w-4 h-4 text-text-muted" />}
            </button>

            {hasSubmenu && (
              <div className="absolute left-full top-0 ml-1 glass-strong rounded-xl border border-border-primary shadow-xl py-1 min-w-[180px] animate-in z-[100]">
                {renderItems(item.children!, level + 1)}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  const sideClasses = {
    bottom: 'bottom-full mb-2',
    top: 'top-full mt-2',
    left: 'left-full ml-2',
    right: 'right-full mr-2',
  };

  const alignClasses = {
    start: 'left-0',
    end: 'right-0',
    center: 'left-1/2 -translate-x-1/2',
  };

  return (
    <div className="relative inline-flex" ref={triggerRef}>
      {typeof trigger === 'function' ? trigger({ open, onClick: () => setOpen(!open), ref: triggerRef }) : (
        <button
          ref={triggerRef}
          onClick={() => setOpen(!open)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="focus-visible:outline-none"
        >
          {trigger}
        </button>
      )}

      {open && (
        <Portal>
          <div
            ref={contentRef}
            className={cn(
              'fixed z-popover glass-strong rounded-xl border border-border-primary shadow-xl',
              'animate-in',
              'min-w-[180px] max-w-[320px]',
              sideClasses[side],
              alignClasses[align],
              className
            )}
            role="menu"
            style={{
              // Position will be calculated by Portal
            }}
          >
            {renderItems(items)}
          </div>
        </Portal>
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
      className="fixed z-tooltip glass-strong rounded-xl border border-border-primary shadow-xl py-1 min-w-[180px] animate-in"
      style={{ left: x, top: y }}
      role="menu"
    >
      {items.map((item, index) => {
        if (item.type === 'separator') {
          return <div key={index} className="dropdown-separator" role="separator" />;
        }
        return (
          <button
            key={index}
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              if (!item.disabled) {
                item.onClick();
                onClose();
              }
            }}
            disabled={item.disabled}
            className={cn(
              'dropdown-item w-full flex items-center gap-2 px-3 py-2 text-sm',
              'transition-colors',
              'focus-visible:outline-none focus-visible:bg-bg-tertiary',
              item.danger && 'text-semantic-error hover:bg-semantic-error/10',
              item.disabled && 'opacity-50 cursor-not-allowed'
            )}
          >
            {item.icon && <span className="flex-shrink-0 w-4 h-4">{item.icon}</span>}
            <span className="flex-1 text-left truncate">{item.label}</span>
            {item.shortcut && <span className="text-xs text-text-muted font-mono">{item.shortcut}</span>}
          </button>
        );
      })}
    </div>,
    document.body
  );
}

// ========================================
// Avatar (for user menu)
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
  const sizes = {
    xs: 'w-6 h-6 text-xs',
    sm: 'w-8 h-8 text-sm',
    md: 'w-10 h-10 text-base',
    lg: 'w-12 h-12 text-lg',
    xl: 'w-16 h-16 text-xl',
  };

  const statusSizes = {
    xs: 'w-1.5 h-1.5',
    sm: 'w-2 h-2',
    md: 'w-2.5 h-2.5',
    lg: 'w-3 h-3',
    xl: 'w-4 h-4',
  };

  const statusColors = {
    online: 'bg-semantic-success',
    away: 'bg-semantic-warning',
    busy: 'bg-semantic-error',
    offline: 'bg-text-muted',
  };

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map(part => part[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <div className={cn('relative inline-flex', className)}>
      {src ? (
        <img
          src={src}
          alt={alt || name || 'Avatar'}
          className={cn('rounded-full object-cover', sizes[size])}
        />
      ) : (
        <div
          className={cn(
            'rounded-full bg-accent-primary/10 flex items-center justify-center font-medium text-accent-primary',
            sizes[size]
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
            statusColors[status]
          )}
          aria-label={status}
        />
      )}
    </div>
  );
}