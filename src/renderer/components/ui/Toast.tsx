import type { Notification } from '../../lib/types';
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react';
import { cn } from '../../lib/utils';
import { useUIStore } from '../../lib/store';

// ========================================
// Toast Component
// ========================================

interface ToastProps {
  notification: Notification;
  onClose: (id: string) => void;
}

const ICONS: Record<Notification['type'], React.ReactNode> = {
  success: <CheckCircle className="w-5 h-5 text-semantic-success" />,
  error: <AlertCircle className="w-5 h-5 text-semantic-error" />,
  warning: <AlertTriangle className="w-5 h-5 text-semantic-warning" />,
  info: <Info className="w-5 h-5 text-semantic-info" />,
};

const BORDER_COLORS: Record<Notification['type'], string> = {
  success: 'border-l-semantic-success',
  error: 'border-l-semantic-error',
  warning: 'border-l-semantic-warning',
  info: 'border-l-semantic-info',
};

export function Toast({ notification, onClose }: ToastProps) {
  const Icon = ICONS[notification.type];
  const borderColor = BORDER_COLORS[notification.type];

  return (
    <div
      className={cn(
        'toast flex items-start gap-3',
        borderColor,
        'animate-slide-right'
      )}
      role="alert"
      aria-live="polite"
    >
      <div className="flex-shrink-0 mt-0.5">{Icon}</div>
      <div className="flex-1 min-w-0">
        {notification.title && (
          <p className="font-medium text-text-primary">{notification.title}</p>
        )}
        {notification.message && (
          <p className="text-sm text-text-secondary mt-0.5">{notification.message}</p>
        )}
        {notification.action && (
          <button
            onClick={() => {
              notification.action?.onClick();
              onClose(notification.id);
            }}
            className="mt-2 text-sm font-medium text-accent-primary hover:underline"
          >
            {notification.action.label}
          </button>
        )}
      </div>
      <button
        onClick={() => onClose(notification.id)}
        className="flex-shrink-0 p-1 text-text-muted hover:text-text-primary transition-colors rounded hover:bg-bg-tertiary"
        aria-label="Dismiss"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

// ========================================
// Toast Container
// ========================================

import { AnimatePresence } from 'framer-motion';

interface ToastContainerProps {
  position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'top-center' | 'bottom-center';
  maxToasts?: number;
  gap?: number;
}

const POSITIONS: Record<string, string> = {
  'top-right': 'top-4 right-4',
  'top-left': 'top-4 left-4',
  'bottom-right': 'bottom-4 right-4',
  'bottom-left': 'bottom-4 left-4',
  'top-center': 'top-4 left-1/2 -translate-x-1/2',
  'bottom-center': 'bottom-4 left-1/2 -translate-x-1/2',
};

export function ToastContainer({
  position = 'top-right',
  maxToasts = 5,
  gap = 8,
}: ToastContainerProps) {
  const { toasts, removeToast } = useUIStore();

  const visibleToasts = toasts.slice(0, maxToasts);

  return (
    <div
      className={cn(
        'fixed z-toast flex flex-col',
        POSITIONS[position],
        'pointer-events-none'
      )}
      style={{ gap: `${gap}px` }}
    >
      <AnimatePresence>
        {visibleToasts.map((toast) => (
          <div
            key={toast.id}
            className="pointer-events-auto w-full max-w-md"
          >
            <Toast notification={toast} onClose={removeToast} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}

// ========================================
// Toast Hook (for easy usage)
// ========================================

export function useToast() {
  const addToast = useUIStore(state => state.addToast);
  const removeToast = useUIStore(state => state.removeToast);

  const toast = {
    success: (title: string, message?: string, options?: Partial<Notification>) =>
      addToast({ type: 'success', title, message, ...options }),
    error: (title: string, message?: string, options?: Partial<Notification>) =>
      addToast({ type: 'error', title, message, ...options }),
    warning: (title: string, message?: string, options?: Partial<Notification>) =>
      addToast({ type: 'warning', title, message, ...options }),
    info: (title: string, message?: string, options?: Partial<Notification>) =>
      addToast({ type: 'info', title, message, ...options }),
    custom: (notification: Omit<Notification, 'id' | 'createdAt'>) =>
      addToast(notification),
    dismiss: (id: string) => removeToast(id),
  };

  return { ...toast, addToast, removeToast };
}

// ========================================
// Sonner-style Toast (Alternative)
// ========================================

/*
// If you prefer sonner-style toasts, install sonner and use:
import { Toaster, toast } from 'sonner';

// In your app root:
<Toaster
  position="top-right"
  theme="dark"
  className="toaster-group"
  toastOptions={{
    classNames: {
      toast: 'glass-strong border border-border-primary',
      title: 'text-text-primary',
      description: 'text-text-secondary',
      closeButton: 'text-text-muted',
      actionButton: 'bg-accent-primary text-text-inverse',
    },
  }}
/>
*/