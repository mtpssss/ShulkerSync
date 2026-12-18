import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from '../../lib/utils';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'success';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  fullWidth?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      loading = false,
      leftIcon,
      rightIcon,
      fullWidth = false,
      disabled,
      children,
      ...props
    },
    ref
  ) => {
    const baseStyles = 'inline-flex items-center justify-center font-medium rounded-xl transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]';

    const variants = {
      primary: 'btn-primary',
      secondary: 'btn-secondary',
      ghost: 'btn-ghost',
      danger: 'btn-danger',
      outline: 'btn-outline',
      success: 'btn bg-semantic-success/10 text-semantic-success border border-semantic-success/20 hover:bg-semantic-success/20 hover:border-semantic-success/40',
    };

    const sizes = {
      sm: 'btn-sm',
      md: 'px-4 text-sm gap-2 h-10',
      lg: 'btn-lg',
      icon: 'btn-icon',
    };

    const width = fullWidth ? 'w-full' : '';

    return (
      <button
        ref={ref}
        className={cn(baseStyles, variants[variant], sizes[size], width, className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading ? (
          <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24">
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="3"
              fill="none"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        ) : leftIcon ? (
          <span className="flex-shrink-0">{leftIcon}</span>
        ) : null}
        {children}
        {!loading && rightIcon && <span className="flex-shrink-0">{rightIcon}</span>}
      </button>
    );
  }
);

Button.displayName = 'Button';

// ========================================
// Icon Button
// ========================================

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'ghost' | 'primary' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
  'aria-label': string;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, variant = 'ghost', size = 'md', children, 'aria-label': ariaLabel, ...props }, ref) => {
    const variants = {
      ghost: 'bg-transparent text-text-muted hover:text-text-primary hover:bg-bg-tertiary',
      primary: 'bg-accent-primary/10 text-accent-primary hover:bg-accent-primary/20',
      danger: 'bg-semantic-error/10 text-semantic-error hover:bg-semantic-error/20',
    };

    const sizes = {
      sm: 'p-1.5',
      md: 'p-2',
      lg: 'p-2.5',
    };

    return (
      <button
        ref={ref}
        className={cn(
          'inline-flex items-center justify-center rounded-lg transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          variants[variant],
          sizes[size],
          className
        )}
        aria-label={ariaLabel}
        {...props}
      >
        {children}
      </button>
    );
  }
);

IconButton.displayName = 'IconButton';

// ========================================
// Split Button
// ========================================

import { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import { Portal } from './Portal';

interface SplitButtonProps {
  children: ReactNode;
  leftIcon?: ReactNode;
  variant?: 'primary' | 'secondary' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  menuItems: Array<{
    label: string;
    onClick: () => void;
    icon?: ReactNode;
    danger?: boolean;
    disabled?: boolean;
    shortcut?: string;
  }>;
  disabled?: boolean;
  className?: string;
}

export function SplitButton({
  children,
  leftIcon,
  variant = 'primary',
  size = 'md',
  menuItems,
  disabled,
  className,
}: SplitButtonProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (buttonRef.current && !buttonRef.current.contains(event.target as Node)) {
        if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const variants = {
    primary: 'btn-primary',
    secondary: 'btn-secondary',
    danger: 'btn-danger',
  };

  const sizes = {
    sm: 'btn-sm',
    md: 'px-4 py-2 text-sm gap-2',
    lg: 'btn-lg',
  };

  return (
    <div className={cn('relative inline-flex', className)}>
      <button
        ref={buttonRef}
        className={cn(
          'inline-flex items-center justify-center font-medium rounded-xl transition-all duration-200',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          variants[variant],
          sizes[size]
        )}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        {leftIcon && <span className="flex-shrink-0">{leftIcon}</span>}
        {children}
      </button>
      <button
        className={cn(
          'inline-flex items-center justify-center px-2',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          variants[variant].replace('rounded-xl', 'rounded-r-xl'),
          sizes[size]
        )}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
      >
        <ChevronDown className={cn('w-4 h-4 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <Portal>
          <div
            ref={menuRef}
            className="fixed z-popover glass-strong rounded-xl border border-border-primary shadow-xl py-1 min-w-[180px] animate-in"
            style={{
              top: buttonRef.current?.getBoundingClientRect().bottom,
              left: buttonRef.current?.getBoundingClientRect().left,
            }}
          >
            {menuItems.map((item, index) => (
              <button
                key={index}
                onClick={() => {
                  item.onClick();
                  setOpen(false);
                }}
                disabled={item.disabled}
                className={cn(
                  'w-full flex items-center gap-2 px-3 py-2 text-sm',
                  'hover:bg-bg-tertiary transition-colors',
                  'focus-visible:outline-none focus-visible:bg-bg-tertiary',
                  item.danger ? 'text-semantic-error' : 'text-text-secondary'
                )}
              >
                {item.icon && <span className="flex-shrink-0">{item.icon}</span>}
                <span className="flex-1 text-left">{item.label}</span>
                {item.shortcut && (
                  <span className="text-xs text-text-muted font-mono">{item.shortcut}</span>
                )}
              </button>
            ))}
          </div>
        </Portal>
      )}
    </div>
  );
}

// ========================================
// Toggle Button
// ========================================

interface ToggleButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'aria-pressed'> {
  pressed: boolean;
  onChange: (pressed: boolean) => void;
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md' | 'lg' | 'icon';
}

export function ToggleButton({
  pressed,
  onChange,
  children,
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ToggleButtonProps) {
  const variants = {
    primary: 'bg-bg-tertiary/70 text-text-secondary border border-border-primary hover:text-text-primary data-[pressed=true]:bg-accent-primary data-[pressed=true]:text-text-inverse data-[pressed=true]:border-accent-primary data-[pressed=true]:shadow-glow',
    secondary: 'bg-bg-tertiary/60 text-text-secondary border border-border-primary hover:bg-bg-elevated hover:text-text-primary data-[pressed=true]:bg-accent-primary data-[pressed=true]:text-text-inverse data-[pressed=true]:border-accent-primary data-[pressed=true]:shadow-glow',
    ghost: 'bg-transparent text-text-muted hover:text-text-primary hover:bg-bg-tertiary/60 data-[pressed=true]:bg-accent-primary data-[pressed=true]:text-text-inverse data-[pressed=true]:shadow-glow',
  };

  const sizes = {
    sm: 'px-3 h-[34px] text-xs gap-1.5',
    md: 'px-4 h-10 text-sm gap-2',
    lg: 'px-5 h-11 text-base gap-2',
    icon: 'h-9 w-9 p-0',
  };

  return (
    <button
      type="button"
      data-pressed={pressed}
      className={cn(
        'inline-flex items-center justify-center font-medium rounded-lg transition-all duration-150 active:scale-[0.97]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/70',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className
      )}
      aria-pressed={pressed}
      onClick={() => onChange(!pressed)}
      {...props}
    >
      {children}
    </button>
  );
}