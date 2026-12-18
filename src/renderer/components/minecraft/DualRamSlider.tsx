import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { motion } from 'framer-motion';
import { isTauri } from '@tauri-apps/api/core';
import { Cpu, AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';
import { getSystemMemory } from '../../lib/minecraftApi';
import type { SystemMemoryInfo } from '../../lib/types';
import { RollingNumber } from '../ui/RollingNumber';

interface DualRamSliderProps {
  minValue: string | undefined;
  maxValue: string | undefined;
  onChange: (nextMin: string, nextMax: string) => void;
  disabled?: boolean;
}

const MIN_RAM_GB = 0.5;
const MIN_THUMB_GAP_GB = 0.5;

function snapHalfGb(gb: number, minBound: number, maxBound: number): number {
  const snapped = Math.round(gb * 2) / 2;
  return Math.min(maxBound, Math.max(minBound, snapped));
}

function parseRamToGb(value: string | undefined, fallback: number, maxCap: number): number {
  const num = Number.parseFloat(value ?? '');
  if (!Number.isFinite(num) || num <= 0) return snapHalfGb(fallback, MIN_RAM_GB, maxCap);
  const rawGb = value?.trim().toUpperCase().endsWith('M') ? num / 1024 : num;
  return snapHalfGb(rawGb, MIN_RAM_GB, maxCap);
}

/** Format GB into valid JVM -Xms / -Xmx flag value ("4G" for whole GB, "2560M" for half GB) */
function gbToJvmString(gb: number): string {
  const snapped = Math.round(gb * 2) / 2;
  if (Number.isInteger(snapped)) {
    return `${snapped}G`;
  }
  return `${Math.round(snapped * 1024)}M`;
}

function formatGbLabel(gb: number): string {
  const rounded = Math.round(gb * 2) / 2;
  return Number.isInteger(rounded) ? `${rounded} GB` : `${rounded.toFixed(1)} GB`;
}

export function DualRamSlider({ minValue, maxValue, onChange, disabled }: DualRamSliderProps) {
  const [sysMem, setSysMem] = useState<SystemMemoryInfo>({
    totalMb: 16384,
    availableMb: 12288,
    totalGb: 16,
    recommendedMaxGb: 14,
  });

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    getSystemMemory()
      .then(info => {
        if (active && info.totalGb >= 2) {
          setSysMem(info);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const sliderMax = Math.max(2, Math.min(64, sysMem.totalGb));

  const committedMin = parseRamToGb(minValue, 1, sliderMax - MIN_THUMB_GAP_GB);
  const committedMax = Math.max(
    committedMin + MIN_THUMB_GAP_GB,
    parseRamToGb(maxValue, Math.min(4, sliderMax), sliderMax)
  );

  // Continuous unquantized values while dragging for 60-120fps fluid motion
  const [activeThumb, setActiveThumb] = useState<'min' | 'max' | null>(null);
  const [dragValues, setDragValues] = useState<{ min: number; max: number }>({
    min: committedMin,
    max: committedMax,
  });

  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ min: number; max: number }>({
    min: committedMin,
    max: committedMax,
  });

  // Sync external prop updates when not actively dragging
  useEffect(() => {
    if (activeThumb === null) {
      dragRef.current = { min: committedMin, max: committedMax };
      setDragValues({ min: committedMin, max: committedMax });
    }
  }, [committedMin, committedMax, activeThumb]);

  // Clamp if stored config exceeds detected host RAM
  useEffect(() => {
    const rawMin = parseRamToGb(minValue, 1, 128);
    const rawMax = parseRamToGb(maxValue, 4, 128);
    if (rawMax > sliderMax || rawMin > sliderMax - MIN_THUMB_GAP_GB) {
      const clampedMax = snapHalfGb(Math.min(rawMax, sliderMax), 1, sliderMax);
      const clampedMin = snapHalfGb(
        Math.min(rawMin, clampedMax - MIN_THUMB_GAP_GB),
        MIN_RAM_GB,
        clampedMax - MIN_THUMB_GAP_GB
      );
      onChange(gbToJvmString(clampedMin), gbToJvmString(clampedMax));
    }
  }, [sliderMax]);

  const clientXToRawGb = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el) return committedMin;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return committedMin;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return MIN_RAM_GB + ratio * (sliderMax - MIN_RAM_GB);
    },
    [committedMin, sliderMax]
  );

  const updateDragForThumb = useCallback(
    (thumb: 'min' | 'max', rawGb: number, emitLive: boolean) => {
      const current = dragRef.current;
      let nextMin = current.min;
      let nextMax = current.max;

      if (thumb === 'min') {
        const upperLimit = Math.max(MIN_RAM_GB, current.max - MIN_THUMB_GAP_GB);
        nextMin = Math.max(MIN_RAM_GB, Math.min(upperLimit, rawGb));
      } else {
        const lowerLimit = Math.min(sliderMax, current.min + MIN_THUMB_GAP_GB);
        nextMax = Math.min(sliderMax, Math.max(lowerLimit, rawGb));
      }

      dragRef.current = { min: nextMin, max: nextMax };
      setDragValues({ min: nextMin, max: nextMax });

      if (emitLive) {
        const snappedMin = snapHalfGb(nextMin, MIN_RAM_GB, sliderMax - MIN_THUMB_GAP_GB);
        const snappedMax = snapHalfGb(
          Math.max(snappedMin + MIN_THUMB_GAP_GB, nextMax),
          snappedMin + MIN_THUMB_GAP_GB,
          sliderMax
        );
        const minStr = gbToJvmString(snappedMin);
        const maxStr = gbToJvmString(snappedMax);
        if (minStr !== minValue || maxStr !== maxValue) {
          onChange(minStr, maxStr);
        }
      }
    },
    [minValue, maxValue, onChange, sliderMax]
  );

  const commitSnappedValues = useCallback(() => {
    const current = dragRef.current;
    const snappedMin = snapHalfGb(current.min, MIN_RAM_GB, sliderMax - MIN_THUMB_GAP_GB);
    const snappedMax = snapHalfGb(
      Math.max(snappedMin + MIN_THUMB_GAP_GB, current.max),
      snappedMin + MIN_THUMB_GAP_GB,
      sliderMax
    );
    dragRef.current = { min: snappedMin, max: snappedMax };
    setDragValues({ min: snappedMin, max: snappedMax });
    onChange(gbToJvmString(snappedMin), gbToJvmString(snappedMax));
  }, [onChange, sliderMax]);

  const handleTrackPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const rawGb = clientXToRawGb(e.clientX);
    const distMin = Math.abs(rawGb - dragRef.current.min);
    const distMax = Math.abs(rawGb - dragRef.current.max);
    const chosen: 'min' | 'max' =
      distMin < distMax
        ? 'min'
        : distMax < distMin
          ? 'max'
          : rawGb < dragRef.current.min
            ? 'min'
            : 'max';

    e.currentTarget.setPointerCapture(e.pointerId);
    setActiveThumb(chosen);
    updateDragForThumb(chosen, rawGb, true);
  };

  const handleTrackPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!activeThumb || disabled) return;
    const rawGb = clientXToRawGb(e.clientX);
    updateDragForThumb(activeThumb, rawGb, true);
  };

  const handleTrackPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!activeThumb) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActiveThumb(null);
    commitSnappedValues();
  };

  const handleThumbKeyDown = (thumb: 'min' | 'max', e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const step = e.shiftKey ? 1 : 0.5;
    let delta = 0;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') delta = -step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') delta = step;
    else return;

    e.preventDefault();
    if (thumb === 'min') {
      const next = snapHalfGb(
        committedMin + delta,
        MIN_RAM_GB,
        committedMax - MIN_THUMB_GAP_GB
      );
      onChange(gbToJvmString(next), gbToJvmString(committedMax));
    } else {
      const next = snapHalfGb(
        committedMax + delta,
        committedMin + MIN_THUMB_GAP_GB,
        sliderMax
      );
      onChange(gbToJvmString(committedMin), gbToJvmString(next));
    }
  };

  const visualMin = activeThumb ? dragValues.min : committedMin;
  const visualMax = activeThumb ? dragValues.max : committedMax;

  const span = Math.max(0.5, sliderMax - MIN_RAM_GB);
  const minPercent = ((visualMin - MIN_RAM_GB) / span) * 100;
  const maxPercent = ((visualMax - MIN_RAM_GB) / span) * 100;
  const recommendedPercent =
    ((Math.min(sysMem.recommendedMaxGb, sliderMax) - MIN_RAM_GB) / span) * 100;

  const displayMinSnap = snapHalfGb(visualMin, MIN_RAM_GB, sliderMax - MIN_THUMB_GAP_GB);
  const displayMaxSnap = snapHalfGb(
    Math.max(displayMinSnap + MIN_THUMB_GAP_GB, visualMax),
    displayMinSnap + MIN_THUMB_GAP_GB,
    sliderMax
  );
  const isAboveRecommended = displayMaxSnap > sysMem.recommendedMaxGb;
  const isDragging = activeThumb !== null;

  const presets = [
    { label: '1 – 2 GB', min: 1, max: 2 },
    { label: '2 – 4 GB', min: 2, max: 4 },
    { label: '2 – 6 GB', min: 2, max: 6 },
    { label: '4 – 8 GB', min: 4, max: 8 },
    { label: '6 – 12 GB', min: 6, max: 12 },
  ].filter(p => p.max <= sliderMax);

  return (
    <div className="space-y-4 rounded-2xl border border-border-primary bg-bg-tertiary/35 p-5 backdrop-blur-md">
      {/* Header & Live JVM Flags */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-border-primary bg-bg-tertiary/80">
            <Cpu className="h-4 w-4 text-text-primary" />
          </div>
          <div>
            <span className="block text-sm font-semibold text-text-primary">
              JVM Memory Allocation
            </span>
            <span className="block font-mono text-[11px] text-text-muted tabular-nums">
              <RollingNumber value={formatGbLabel(displayMinSnap)} /> min →{' '}
              <RollingNumber value={formatGbLabel(displayMaxSnap)} /> max
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <motion.span
            layout
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className={cn(
              'inline-flex items-center overflow-hidden rounded-lg border px-2.5 py-1 transition-colors',
              activeThumb === 'min'
                ? 'border-accent-primary bg-accent-primary text-text-inverse shadow-glow'
                : 'border-border-secondary bg-bg-secondary/80 text-text-primary'
            )}
          >
            <RollingNumber prefix="-Xms" value={gbToJvmString(displayMinSnap)} />
          </motion.span>
          <span className="text-text-muted">—</span>
          <motion.span
            layout
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className={cn(
              'inline-flex items-center overflow-hidden rounded-lg border px-2.5 py-1 transition-colors',
              activeThumb === 'max'
                ? 'border-accent-primary bg-accent-primary text-text-inverse shadow-glow'
                : 'border-border-secondary bg-bg-secondary/80 text-text-primary'
            )}
          >
            <RollingNumber prefix="-Xmx" value={gbToJvmString(displayMaxSnap)} />
          </motion.span>
        </div>
      </div>

      {/* Interactive Pointer-Captured Track */}
      <div className="px-2.5 py-1">
        <div
          ref={trackRef}
          onPointerDown={handleTrackPointerDown}
          onPointerMove={handleTrackPointerMove}
          onPointerUp={handleTrackPointerUp}
          onPointerCancel={handleTrackPointerUp}
          className={cn(
            'relative flex h-9 select-none items-center touch-none',
            disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
          )}
        >
          {/* Frosted Track Rail (h-2.5) */}
          <div className="relative h-2.5 w-full overflow-hidden rounded-full border border-border-primary bg-bg-primary/75 shadow-inner">
            {/* Recommended safe limit marker */}
            {sysMem.recommendedMaxGb < sliderMax && (
              <div
                className="absolute bottom-0 top-0 w-0.5 bg-semantic-warning/55"
                style={{ left: `${recommendedPercent}%` }}
                title={`Recommended safe limit: ${sysMem.recommendedMaxGb} GB`}
              />
            )}

            {/* Glowing Monochrome Active Range Fill — NO CSS transition while dragging! */}
            <div
              className={cn(
                'absolute bottom-0 top-0 rounded-full bg-accent-primary shadow-[var(--shadow-accent-glow)]',
                !isDragging && 'transition-[left,width] duration-180 ease-snappy'
              )}
              style={{
                left: `${minPercent}%`,
                width: `${Math.max(0, maxPercent - minPercent)}%`,
              }}
            />
          </div>

          {/* Min Thumb */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="Minimum RAM (-Xms) in GB"
            aria-valuemin={MIN_RAM_GB}
            aria-valuemax={displayMaxSnap - MIN_THUMB_GAP_GB}
            aria-valuenow={displayMinSnap}
            onKeyDown={e => handleThumbKeyDown('min', e)}
            className={cn(
              'group/thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 focus-visible:outline-none',
              !isDragging && 'transition-[left] duration-180 ease-snappy',
              activeThumb === 'min' ? 'z-30' : 'z-20'
            )}
            style={{ left: `${minPercent}%` }}
          >
            <div
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-full border backdrop-blur-md transition-[transform,box-shadow] duration-140',
                'border-border-secondary bg-bg-elevated/90 shadow-md',
                activeThumb === 'min'
                  ? 'scale-115 border-accent-primary ring-4 ring-accent-primary/25 shadow-glow'
                  : 'hover:scale-110 hover:border-accent-primary hover:ring-4 hover:ring-accent-primary/15'
              )}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-accent-primary" />
            </div>
          </div>

          {/* Max Thumb */}
          <div
            role="slider"
            tabIndex={disabled ? -1 : 0}
            aria-label="Maximum RAM (-Xmx) in GB"
            aria-valuemin={displayMinSnap + MIN_THUMB_GAP_GB}
            aria-valuemax={sliderMax}
            aria-valuenow={displayMaxSnap}
            onKeyDown={e => handleThumbKeyDown('max', e)}
            className={cn(
              'group/thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 focus-visible:outline-none',
              !isDragging && 'transition-[left] duration-180 ease-snappy',
              activeThumb === 'max' ? 'z-30' : 'z-25'
            )}
            style={{ left: `${maxPercent}%` }}
          >
            <div
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-full border backdrop-blur-md transition-[transform,box-shadow] duration-140',
                'border-border-secondary bg-bg-elevated/90 shadow-md',
                activeThumb === 'max'
                  ? 'scale-115 border-accent-primary ring-4 ring-accent-primary/25 shadow-glow'
                  : 'hover:scale-110 hover:border-accent-primary hover:ring-4 hover:ring-accent-primary/15'
              )}
            >
              <span className="h-2.5 w-2.5 rounded-full bg-accent-primary" />
            </div>
          </div>
        </div>
      </div>

      {/* Scale & Host Memory Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-text-muted tabular-nums">
        <span>0.5 GB</span>
        <span>
          Host RAM: <strong className="text-text-primary"><RollingNumber value={sysMem.totalGb} suffix=" GB" /></strong>
          {' · '}
          Free: <strong className="text-text-secondary"><RollingNumber value={sysMem.availableMb / 1024} decimals={1} suffix=" GB" /></strong>
        </span>
        <span><RollingNumber value={sliderMax} suffix=" GB" /></span>
      </div>

      {/* Presets */}
      {presets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <span className="mr-1 font-mono text-[10px] uppercase tracking-widest text-text-muted">
            Presets
          </span>
          {presets.map(preset => {
            const active =
              Math.abs(displayMinSnap - preset.min) < 0.01 &&
              Math.abs(displayMaxSnap - preset.max) < 0.01;
            return (
              <button
                key={preset.label}
                type="button"
                disabled={disabled}
                onClick={() =>
                  onChange(gbToJvmString(preset.min), gbToJvmString(preset.max))
                }
                className={cn(
                  'rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-all active:scale-[0.97]',
                  active
                    ? 'border-accent-primary bg-accent-primary text-text-inverse font-semibold shadow-glow'
                    : 'border-border-primary bg-bg-secondary/65 text-text-secondary hover:border-border-secondary hover:text-text-primary'
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      )}

      {isAboveRecommended && (
        <p className="flex items-center gap-2 rounded-lg border border-semantic-warning/25 bg-semantic-warning/10 px-3 py-2 text-xs text-semantic-warning">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          Allocating above {sysMem.recommendedMaxGb} GB may leave insufficient memory for your OS.
        </p>
      )}
    </div>
  );
}
