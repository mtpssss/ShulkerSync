import { type ReactNode, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';

// ========================================
// Portal
// ========================================

interface PortalProps {
  children: ReactNode;
  containerId?: string;
}

export function Portal({ children, containerId = 'portal-root' }: PortalProps) {
  const [container, setContainer] = useState<HTMLElement | null>(null);

  useEffect(() => {
    let element = document.getElementById(containerId);
    if (!element) {
      element = document.createElement('div');
      element.id = containerId;
      document.body.appendChild(element);
    }
    setContainer(element);

    return () => {
      // Cleanup if we created it
      if (element && element.id === containerId && element.children.length === 0) {
        element.remove();
      }
    };
  }, [containerId]);

  if (!container) return null;

  return createPortal(children, container);
}

// ========================================
// Modal
// ========================================

import { X } from 'lucide-react';
import { Button } from './Button';
import { cn } from '../../lib/utils';
import { Portal as PortalComponent } from './Portal';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
  showCloseButton?: boolean;
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  className?: string;
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  children,
  size = 'md',
  showCloseButton = true,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  className,
}: ModalProps) {
  const [mounted, setMounted] = useState(false);
  const modalId = useId();
  const titleId = `${modalId}-title`;
  const descId = `${modalId}-description`;

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [isOpen, closeOnEscape, onClose]);

  if (!mounted) return null;

  const sizes = {
    sm: 'max-w-sm',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
    full: 'max-w-[90vw]',
  };

  return (
    <PortalComponent>
      <AnimatePresence>
        {isOpen && (
          <div
            className="fixed inset-0 z-modal flex items-center justify-center p-4 sm:p-6"
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            aria-describedby={description ? descId : undefined}
          >
            {/* Frosted Overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 bg-black/55 backdrop-blur-md"
              onClick={closeOnOverlayClick ? onClose : undefined}
              aria-hidden="true"
            />

            {/* Spatial Frosted Modal Panel */}
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                'relative flex max-h-[calc(100dvh-2.5rem)] w-full flex-col overflow-hidden glass-strong rounded-2xl shadow-2xl border border-border-secondary',
                sizes[size],
                className
              )}
            >
              {/* Top specular edge */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[color:var(--color-border-specular)] to-transparent"
              />

              {(title || showCloseButton) && (
                <div className="flex flex-shrink-0 items-start justify-between border-b border-border-primary px-6 py-4">
                  <div className="flex-1 pr-4">
                    {title && (
                      <h2 id={titleId} className="text-lg font-semibold tracking-tight text-text-primary">
                        {title}
                      </h2>
                    )}
                    {description && (
                      <p id={descId} className="mt-1 text-sm text-text-muted">
                        {description}
                      </p>
                    )}
                  </div>
                  {showCloseButton && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={onClose}
                      aria-label="Close"
                      className="h-9 w-9 flex-shrink-0 rounded-lg"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                {children}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </PortalComponent>
  );
}

export namespace Modal {
  export function Footer({ children, className }: { children: ReactNode; className?: string }) {
    return (
      <div className={cn(
        'sticky bottom-0 z-10 flex justify-end gap-3 border-t border-border-primary bg-bg-secondary/85 px-6 py-4 backdrop-blur-xl',
        className
      )}>
        {children}
      </div>
    );
  }
}

// ========================================
// Confirm Dialog
// ========================================

import { AlertTriangle, CheckCircle } from 'lucide-react';

interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary' | 'warning';
  loading?: boolean;
}

export function ConfirmDialog({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  variant = 'primary',
  loading = false,
}: ConfirmDialogProps) {
  const variants = {
    danger: { icon: AlertTriangle, color: 'text-semantic-error', btnVariant: 'danger' as const },
    primary: { icon: CheckCircle, color: 'text-accent-primary', btnVariant: 'primary' as const },
    warning: { icon: AlertTriangle, color: 'text-semantic-warning', btnVariant: 'primary' as const },
  };

  const { icon: Icon, color, btnVariant } = variants[variant];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      size="sm"
      closeOnOverlayClick={!loading}
      closeOnEscape={!loading}
    >
      <div className="space-y-6">
        <div className="flex items-start gap-4">
          <div className={cn('flex-shrink-0 w-10 h-10 rounded-xl flex items-center justify-center', `${color}/10 ${color}`)}>
            <Icon className="w-5 h-5" />
          </div>
          <p className="text-text-secondary mt-0.5">{message}</p>
        </div>

        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {cancelText}
          </Button>
          <Button variant={btnVariant} onClick={onConfirm} loading={loading}>
            {confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ========================================
// Drawer (Side Panel)
// ========================================

interface DrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  children: ReactNode;
  position?: 'left' | 'right';
  size?: 'sm' | 'md' | 'lg' | 'full';
  showCloseButton?: boolean;
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  className?: string;
}

export function Drawer({
  isOpen,
  onClose,
  title,
  description,
  children,
  position = 'right',
  size = 'md',
  showCloseButton = true,
  closeOnOverlayClick = true,
  closeOnEscape = true,
  className,
}: DrawerProps) {
  const [mounted, setMounted] = useState(false);
  const drawerId = useId();
  const titleId = `${drawerId}-title`;
  const descId = `${drawerId}-description`;

  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = '';
    };
  }, [isOpen, closeOnEscape, onClose]);

  if (!mounted || !isOpen) return null;

  const sizes = {
    sm: 'w-80',
    md: 'w-96',
    lg: 'w-[36rem]',
    full: 'w-[90vw] max-w-[48rem]',
  };

  return (
    <PortalComponent>
      <div
        className="fixed inset-0 z-modal flex animate-fade-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
      >
        {/* Overlay */}
        <div
          className="absolute inset-0 bg-black/40 backdrop-blur-sm animate-fade-in flex-1"
          onClick={closeOnOverlayClick ? onClose : undefined}
          aria-hidden="true"
        />

        {/* Drawer Content */}
        <div
          className={cn(
            'relative flex max-h-full flex-col glass-strong border border-border-primary',
            'animate-slide-in',
            sizes[size],
            position === 'left' ? 'rounded-r-2xl' : 'rounded-l-2xl',
            className
          )}
        >
          {(title || showCloseButton) && (
            <div className="flex flex-shrink-0 items-start justify-between border-b border-border-primary px-4 py-3 sm:px-6 sm:py-4">
              <div className="flex-1 pr-4">
                {title && (
                  <h2 id={titleId} className="text-lg font-semibold text-text-primary">
                    {title}
                  </h2>
                )}
                {description && (
                  <p id={descId} className="text-sm text-text-muted mt-1">
                    {description}
                  </p>
                )}
              </div>
              {showCloseButton && (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onClose}
                  aria-label="Close"
                  className="flex-shrink-0"
                >
                  <X className="w-5 h-5" />
                </Button>
              )}
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
            {children}
          </div>
        </div>
      </div>
    </PortalComponent>
  );
}