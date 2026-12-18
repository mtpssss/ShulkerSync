import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type FocusEventHandler,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { cn } from '../../lib/utils';
import { X, Loader2, ChevronDown, Check } from 'lucide-react';

// ========================================
// Input
// ========================================

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  clearable?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  (
    {
      className,
      label,
      helperText,
      error,
      leftIcon,
      rightIcon,
      clearable,
      loading,
      fullWidth = true,
      id: providedId,
      value,
      onChange,
      onBlur,
      type,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const helperId = `${id}-helper`;
    const errorId = `${id}-error`;

    const handleClear = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const input = e.currentTarget.parentElement?.querySelector<HTMLInputElement>('input');
      if (!input || !onChange) return;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    return (
      <div className={cn(fullWidth ? 'w-full max-w-full' : 'inline-block', className)}>
        {label && (
          <label htmlFor={id} className="label">
            {label}
          </label>
        )}
        <div className="relative flex items-center">
          {leftIcon && (
            <div className="pointer-events-none absolute left-0 top-0 flex h-10 w-10 items-center justify-center text-text-muted">
              {leftIcon}
            </div>
          )}
          <input
            ref={ref}
            id={id}
            type={type}
            className={cn(
              'input',
              type === 'color' && 'h-10 w-16 cursor-pointer p-1',
              leftIcon && '!pl-10',
              (rightIcon || clearable || loading) && '!pr-10',
              error && 'input-error'
            )}
            aria-describedby={error ? errorId : helperText ? helperId : undefined}
            aria-invalid={!!error}
            value={value}
            onChange={onChange}
            onBlur={onBlur}
            {...props}
          />
          {loading && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-accent-primary">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          )}
          {clearable && value && !loading && (
            <button
              type="button"
              onClick={handleClear}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary transition-colors"
              aria-label="Clear"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          {rightIcon && !loading && !clearable && (
            <div className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none">
              {rightIcon}
            </div>
          )}
        </div>
        {error && (
          <p id={errorId} className="error-text" role="alert">
            <X className="w-3 h-3" />
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="helper-text">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';

// ========================================
// Textarea
// ========================================

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string;
  fullWidth?: boolean;
  minRows?: number;
  maxRows?: number;
  resize?: 'none' | 'y' | 'x' | 'both';
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  (
    {
      className,
      label,
      helperText,
      error,
      fullWidth = true,
      minRows = 3,
      maxRows = 10,
      resize = 'y',
      id: providedId,
      ...props
    },
    ref
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const helperId = `${id}-helper`;
    const errorId = `${id}-error`;

    return (
      <div className={cn('w-full', fullWidth && 'max-w-full')}>
        {label && (
          <label htmlFor={id} className="label">
            {label}
          </label>
        )}
        <textarea
          ref={ref}
          id={id}
          className={cn(
            'textarea',
            error && 'input-error',
            resize === 'none' && 'resize-none',
            resize === 'y' && 'resize-y',
            resize === 'x' && 'resize-x',
            resize === 'both' && 'resize'
          )}
          style={{
            minHeight: `${minRows * 1.5}rem`,
            maxHeight: `${maxRows * 1.5}rem`,
          }}
          aria-describedby={error ? errorId : helperText ? helperId : undefined}
          aria-invalid={!!error}
          {...props}
        />
        {error && (
          <p id={errorId} className="error-text" role="alert">
            <X className="w-3 h-3" />
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="helper-text">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Textarea.displayName = 'Textarea';

// ========================================
// Select
// ========================================

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  icon?: React.ReactNode;
}

interface PopoverPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
}

function calculatePopoverPosition(anchor: HTMLElement, openAboveThreshold = 220): PopoverPosition {
  const bounds = anchor.getBoundingClientRect();
  const margin = 8;
  const width = Math.min(bounds.width, Math.max(0, window.innerWidth - margin * 2));
  const left = Math.max(margin, Math.min(bounds.left, window.innerWidth - width - margin));
  const above = Math.max(0, bounds.top - margin - 4);
  const below = Math.max(0, window.innerHeight - bounds.bottom - margin - 4);
  const shouldOpenAbove = below < openAboveThreshold && above > below;
  const maxHeight = Math.max(80, Math.min(280, shouldOpenAbove ? above : below));
  const top = shouldOpenAbove
    ? Math.max(margin, bounds.top - maxHeight - 4)
    : Math.min(bounds.bottom + 4, window.innerHeight - maxHeight - margin);
  return { top, left, width, maxHeight };
}

export interface SelectChangeEvent {
  target: { value: string };
}

export interface SelectProps {
  id?: string;
  label?: string;
  helperText?: string;
  error?: string;
  options: SelectOption[];
  placeholder?: string;
  fullWidth?: boolean;
  searchable?: boolean;
  clearable?: boolean;
  name?: string;
  value?: string | number;
  defaultValue?: string | number;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  title?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  onChange?: (event: SelectChangeEvent) => void;
  onBlur?: FocusEventHandler<HTMLButtonElement>;
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(
  (
    {
      className,
      label,
      helperText,
      error,
      options,
      placeholder,
      fullWidth = true,
      clearable = false,
      id: providedId,
      value,
      defaultValue,
      onChange,
      onBlur,
      name,
      disabled,
      required,
      title,
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
    },
    forwardedRef
  ) => {
    const generatedId = useId();
    const id = providedId || generatedId;
    const helperId = `${id}-helper`;
    const errorId = `${id}-error`;
    const buttonRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const [open, setOpen] = useState(false);
    const [highlightedIndex, setHighlightedIndex] = useState(-1);
    const [position, setPosition] = useState<PopoverPosition | null>(null);
    const firstEnabledValue = options.find(option => !option.disabled)?.value ?? '';
    const selectedValue = value !== undefined
      ? String(value)
      : defaultValue !== undefined
        ? String(defaultValue)
        : placeholder
          ? ''
          : firstEnabledValue;
    const selectedOption = options.find(option => option.value === selectedValue);
    const listboxId = `${id}-listbox`;

    const setButtonRef = useCallback((element: HTMLButtonElement | null) => {
      buttonRef.current = element;
    }, []);
    useImperativeHandle(forwardedRef, () => buttonRef.current!, []);

    const updatePosition = useCallback(() => {
      if (!buttonRef.current) return;
      setPosition(calculatePopoverPosition(buttonRef.current, Math.min(220, options.length * 40)));
    }, [options.length]);

    useEffect(() => {
      if (!open) return;
      updatePosition();
      const handlePointerDown = (event: PointerEvent) => {
        const target = event.target as Node;
        if (!buttonRef.current?.contains(target) && !menuRef.current?.contains(target)) {
          setOpen(false);
        }
      };
      document.addEventListener('pointerdown', handlePointerDown);
      window.addEventListener('resize', updatePosition);
      window.addEventListener('scroll', updatePosition, true);
      return () => {
        document.removeEventListener('pointerdown', handlePointerDown);
        window.removeEventListener('resize', updatePosition);
        window.removeEventListener('scroll', updatePosition, true);
      };
    }, [open, updatePosition]);

    useEffect(() => {
      if (open) {
        setHighlightedIndex(options.findIndex(option => option.value === selectedValue && !option.disabled));
      }
    }, [open, options, selectedValue]);

    const selectOption = (option: SelectOption) => {
      if (option.disabled) return;
      onChange?.({ target: { value: option.value } });
      setOpen(false);
      buttonRef.current?.focus();
    };

    const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
      const enabledIndices = options.flatMap((option, index) => option.disabled ? [] : [index]);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!open) {
          setHighlightedIndex(options.findIndex(option => option.value === selectedValue && !option.disabled));
          setOpen(true);
          return;
        }
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        setHighlightedIndex(current => {
          const currentPosition = enabledIndices.indexOf(current);
          const nextPosition = currentPosition < 0
            ? (direction > 0 ? 0 : enabledIndices.length - 1)
            : (currentPosition + direction + enabledIndices.length) % enabledIndices.length;
          return enabledIndices[nextPosition] ?? -1;
        });
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (open && highlightedIndex >= 0) selectOption(options[highlightedIndex]);
        else setOpen(true);
      } else if (event.key === 'Escape' && open) {
        event.preventDefault();
        setOpen(false);
      }
    };

    return (
      <div className={cn(fullWidth ? 'w-full max-w-full' : 'inline-block', className)}>
        {label && (
          <label htmlFor={id} className="label">
            {label}
          </label>
        )}
        <div className="relative">
          <button
            ref={setButtonRef}
            type="button"
            id={id}
            className={cn(
              'select-trigger w-full',
              clearable && selectedValue && 'pr-16',
              error && 'input-error'
            )}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={listboxId}
            aria-activedescendant={open && highlightedIndex >= 0 ? `${id}-option-${highlightedIndex}` : undefined}
            aria-describedby={error ? errorId : helperText ? helperId : undefined}
            aria-invalid={!!error}
            aria-required={required}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            disabled={disabled}
            title={title}
            onClick={() => setOpen(current => !current)}
            onKeyDown={handleKeyDown}
            onBlur={onBlur}
          >
            <span className={cn('min-w-0 flex-1 truncate text-left', !selectedOption && 'text-text-muted')}>
              {selectedOption?.label || placeholder || 'Select an option'}
            </span>
            <ChevronDown className={cn('h-4 w-4 flex-shrink-0 text-text-muted transition-transform duration-150', open && 'rotate-180')} />
          </button>
          {name && <input type="hidden" name={name} value={selectedValue} />}
          {clearable && selectedValue && (
            <button
              type="button"
              className="absolute right-9 top-1/2 -translate-y-1/2 rounded-md p-1 text-text-muted hover:text-text-primary"
              aria-label="Clear selection"
              onClick={() => onChange?.({ target: { value: '' } })}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {open && position && (
          <Portal>
            <div
              ref={menuRef}
              id={listboxId}
              role="listbox"
              aria-labelledby={label ? id : ariaLabelledBy}
              className="fixed z-popover overflow-y-auto rounded-xl border border-border-primary bg-bg-elevated/95 p-1 shadow-xl backdrop-blur-xl animate-in"
              style={{ top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}
            >
              {options.map((option, index) => {
                const selected = option.value === selectedValue;
                return (
                  <button
                    key={option.value}
                    id={`${id}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={option.disabled}
                    className={cn(
                      'flex min-h-10 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-150',
                      selected ? 'bg-accent-primary/10 text-accent-primary' : 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary',
                      option.disabled && 'cursor-not-allowed opacity-50'
                    )}
                    onMouseEnter={() => setHighlightedIndex(index)}
                    onClick={() => selectOption(option)}
                  >
                    {option.icon && <span className="flex-shrink-0">{option.icon}</span>}
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {selected && <Check className="h-4 w-4 flex-shrink-0" />}
                  </button>
                );
              })}
            </div>
          </Portal>
        )}
        {error && (
          <p id={errorId} className="error-text" role="alert">
            <X className="w-3 h-3" />
            {error}
          </p>
        )}
        {helperText && !error && (
          <p id={helperId} className="helper-text">
            {helperText}
          </p>
        )}
      </div>
    );
  }
);

Select.displayName = 'Select';

// ========================================
// Searchable Select (Combobox)
// ========================================

import { Portal } from './Portal';
import { X as XIcon, Loader2 as LoaderIcon } from 'lucide-react';

interface ComboboxProps extends Omit<SelectProps, 'searchable' | 'onChange' | 'onBlur' | 'value'> {
  value?: string;
  onChange?: (event: SelectChangeEvent) => void;
  onBlur?: FocusEventHandler<HTMLInputElement>;
  onSearch?: (query: string) => void;
  loading?: boolean;
  noResultsText?: string;
}

export function Combobox({
  label,
  helperText,
  error,
  options,
  placeholder = 'Search...',
  fullWidth = true,
  clearable = false,
  value,
  onChange,
  onBlur,
  onSearch,
  loading,
  noResultsText = 'No results found',
  className,
  id: providedId,
  disabled,
}: ComboboxProps) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [position, setPosition] = useState<PopoverPosition | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const generatedId = useId();
  const id = providedId || generatedId;

  const filteredOptions = useMemo(() => {
    if (!searchQuery) return options;
    return options.filter(
      opt =>
        opt.label.toLowerCase().includes(searchQuery.toLowerCase()) ||
        opt.value.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [options, searchQuery]);

  const updatePosition = useCallback(() => {
    if (inputRef.current) setPosition(calculatePopoverPosition(inputRef.current));
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (inputRef.current && !inputRef.current.contains(event.target as Node)) {
        if (listRef.current && !listRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [open, searchQuery]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setHighlightedIndex(prev => Math.min(prev + 1, filteredOptions.length - 1));
        break;
      case 'ArrowUp':
        e.preventDefault();
        setHighlightedIndex(prev => Math.max(prev - 1, -1));
        break;
      case 'Enter':
        e.preventDefault();
        if (highlightedIndex >= 0) {
          const option = filteredOptions[highlightedIndex];
          onChange?.({ target: { value: option.value } });
          setSearchQuery(option.label);
          setOpen(false);
        }
        break;
      case 'Escape':
        setOpen(false);
        break;
    }
  };

  const handleSelect = (option: SelectOption) => {
    onChange?.({ target: { value: option.value } });
    setSearchQuery(option.label);
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleClear = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onChange?.({ target: { value: '' } });
    setSearchQuery('');
  };

  const displayValue = options.find(o => o.value === value)?.label || searchQuery;

  return (
    <div className={cn('w-full', fullWidth && 'max-w-full')}>
      {label && (
        <label htmlFor={id} className="label">
          {label}
        </label>
      )}
      <div className="relative">
        <input
          ref={inputRef}
          type="text"
          id={id}
          className={cn('input', error && 'input-error', className)}
          value={displayValue}
          onChange={e => {
            const query = e.target.value;
            setSearchQuery(query);
            onSearch?.(query);
            if (!open) setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={onBlur}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-activedescendant={highlightedIndex >= 0 ? `${id}-option-${highlightedIndex}` : undefined}
          aria-describedby={error ? `${id}-error` : helperText ? `${id}-helper` : undefined}
          aria-invalid={!!error}
        />
        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {loading && <LoaderIcon className="w-4 h-4 animate-spin text-accent-primary" />}
          {clearable && value && (
            <button
              type="button"
              onClick={handleClear}
              className="text-text-muted hover:text-text-primary transition-colors"
              aria-label="Clear"
            >
              <XIcon className="w-4 h-4" />
            </button>
          )}
          <ChevronDown className={cn('w-4 h-4 text-text-muted transition-transform', open && 'rotate-180')} />
        </div>
      </div>

      {open && position && (
        <Portal>
          <div
            ref={listRef}
            id={`${id}-listbox`}
            role="listbox"
            className="fixed z-popover glass-strong rounded-xl border border-border-primary shadow-xl overflow-auto animate-in"
            style={{ top: position.top, left: position.left, width: position.width, maxHeight: position.maxHeight }}
          >
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-4 text-center text-text-muted text-sm">
                {loading ? 'Loading...' : noResultsText}
              </div>
            ) : (
              filteredOptions.map((option, index) => (
                <button
                  key={option.value}
                  id={`${id}-option-${index}`}
                  role="option"
                  aria-selected={index === highlightedIndex}
                  onClick={() => handleSelect(option)}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  disabled={option.disabled}
                  className={cn(
                    'w-full flex items-center gap-2 px-3 py-2 text-sm text-left',
                    'hover:bg-bg-tertiary transition-colors',
                    'focus-visible:outline-none focus-visible:bg-bg-tertiary',
                    index === highlightedIndex && 'bg-bg-tertiary',
                    option.disabled && 'opacity-50 cursor-not-allowed'
                  )}
                >
                  {option.icon && <span className="flex-shrink-0">{option.icon}</span>}
                  <span className="flex-1 truncate">{option.label}</span>
                </button>
              ))
            )}
          </div>
        </Portal>
      )}

      {error && (
        <p id={`${id}-error`} className="error-text" role="alert">
          <X className="w-3 h-3" />
          {error}
        </p>
      )}
      {helperText && !error && (
        <p id={`${id}-helper`} className="helper-text">
          {helperText}
        </p>
      )}
    </div>
  );
}

// ========================================
// Checkbox
// ========================================

export interface CheckboxProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  description?: string;
  indeterminate?: boolean;
}

export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, description, indeterminate, id: providedId, ...props }, ref) => {
    const generatedId = useId();
    const id = providedId || generatedId;

    return (
      <div className="flex items-start gap-3">
        <div className="relative flex items-center justify-center mt-0.5">
          <input
            ref={ref}
            type="checkbox"
            id={id}
            className="peer checkbox h-4 w-4"
            aria-checked={indeterminate ? 'mixed' : props.checked}
            {...props}
          />
          {indeterminate && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-2.5 h-0.5 bg-white rounded" />
            </div>
          )}
        </div>
        {(label || description) && (
          <div className="min-w-0">
            {label && (
              <label htmlFor={id} className="font-medium text-text-primary cursor-pointer select-none">
                {label}
              </label>
            )}
            {description && (
              <p className="text-xs text-text-muted mt-0.5">{description}</p>
            )}
          </div>
        )}
      </div>
    );
  }
);

Checkbox.displayName = 'Checkbox';

// ========================================
// Switch
// ========================================

export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const Switch = forwardRef<HTMLInputElement, SwitchProps>(
  ({ className, label, description, size = 'md', id: providedId, ...props }, ref) => {
    const generatedId = useId();
    const id = providedId || generatedId;

    const sizes = {
      sm: 'w-9 h-5 p-0.5',
      md: 'w-11 h-6 p-0.5',
      lg: 'w-14 h-7 p-0.5',
    };

    const thumbSizes = {
      sm: 'w-3.5 h-3.5',
      md: 'w-4.5 h-4.5',
      lg: 'w-5.5 h-5.5',
    };

    const translateSizes = {
      sm: 'translate-x-4',
      md: 'translate-x-5',
      lg: 'translate-x-7',
    };

    return (
      <div className="flex items-center gap-3">
        <button
          role="switch"
          type="button"
          className={cn(
            'relative inline-flex flex-shrink-0 items-center rounded-full border transition-all duration-150 active:scale-[0.96]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/70 focus-visible:ring-offset-2 focus-visible:ring-offset-bg-primary',
            'disabled:opacity-50 disabled:cursor-not-allowed',
            props.checked
              ? 'bg-accent-primary border-accent-primary shadow-glow'
              : 'bg-bg-tertiary/80 border-border-secondary',
            sizes[size],
            className
          )}
          aria-checked={props.checked}
          aria-disabled={props.disabled}
          onClick={() => !props.disabled && props.onChange?.({ target: { checked: !props.checked } } as React.ChangeEvent<HTMLInputElement>)}
        >
          <span
            className={cn(
              'pointer-events-none inline-block rounded-full shadow-sm transform transition-transform duration-150',
              props.checked ? 'bg-text-inverse' : 'bg-text-primary/80',
              thumbSizes[size],
              props.checked && translateSizes[size]
            )}
          />
        </button>
        {(label || description) && (
          <div className="min-w-0">
            {label && (
              <label htmlFor={id} className="font-medium text-text-primary cursor-pointer select-none">
                {label}
              </label>
            )}
            {description && (
              <p className="text-xs text-text-muted mt-0.5">{description}</p>
            )}
          </div>
        )}
        <input
          ref={ref}
          type="checkbox"
          id={id}
          className="sr-only"
          aria-hidden="true"
          {...props}
        />
      </div>
    );
  }
);

Switch.displayName = 'Switch';

// ========================================
// Radio Group
// ========================================

export interface RadioOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
  icon?: React.ReactNode;
}

export interface RadioGroupProps {
  options: RadioOption[];
  value: string;
  onChange: (value: string) => void;
  name: string;
  label?: string;
  description?: string;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}

export function RadioGroup({
  options,
  value,
  onChange,
  name,
  label,
  description,
  orientation = 'vertical',
  className,
}: RadioGroupProps) {
  return (
    <div className={cn('space-y-2', orientation === 'horizontal' && 'flex flex-wrap gap-4', className)}>
      {(label || description) && (
        <div className="pb-2">
          {label && <p className="label">{label}</p>}
          {description && <p className="helper-text mt-1">{description}</p>}
        </div>
      )}
      <div role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              'flex items-center gap-3 cursor-pointer select-none',
              'transition-colors',
              orientation === 'horizontal' && 'whitespace-nowrap'
            )}
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              disabled={option.disabled}
              className={cn(
                'radio h-4 w-4',
                'text-accent-primary border-border-primary',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
                'disabled:opacity-50 disabled:cursor-not-allowed'
              )}
            />
            <div className="flex flex-col">
              <span className={cn(
                'font-medium',
                option.disabled ? 'text-text-muted' : 'text-text-primary'
              )}>
                {option.icon && <span className="mr-2">{option.icon}</span>}
                {option.label}
              </span>
              {option.description && (
                <span className="text-xs text-text-muted">{option.description}</span>
              )}
            </div>
          </label>
        ))}
      </div>
    </div>
  );
}