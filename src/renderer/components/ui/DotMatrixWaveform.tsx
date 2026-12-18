import { useEffect, useRef } from 'react';
import { cn } from '../../lib/utils';
import type { ServerState } from '../../lib/types';

export interface WaveformEventSignal {
  type: 'join' | 'leave';
  seq: number;
}

interface DotMatrixWaveformProps {
  active?: boolean;
  state?: ServerState;
  tps?: number;
  eventSignal?: WaveformEventSignal | null;
  columns?: number;
  rows?: number;
  intensity?: number;
  centerLabel?: string;
  className?: string;
  height?: number;
}

/**
 * Event-reactive OpenCode-inspired dot-matrix waveform visualizer.
 * - Speed scales dynamically with server TPS
 * - Player join: subtle green tint + radial ripple expanding from center
 * - Player leave: subtle red tint + radial ripple expanding from center
 * - Startup: smooth ignition sweep across columns
 * - Stopped: muted gray idle pulse
 * - Optional centerLabel for Server Management telemetry load display
 */
export function DotMatrixWaveform({
  active = true,
  state,
  tps = 20,
  eventSignal = null,
  columns = 24,
  rows = 5,
  intensity = 0.72,
  className,
  height = 24,
}: DotMatrixWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const resolvedState: ServerState = state ?? (active ? 'running' : 'stopped');

  const propsRef = useRef({
    resolvedState,
    tps,
    intensity,
    columns,
    rows,
  });
  propsRef.current = { resolvedState, tps, intensity, columns, rows };

  const rippleRef = useRef<{
    type: 'join' | 'leave' | null;
    progress: number;
    lastSeq: number;
  }>({ type: null, progress: 1, lastSeq: 0 });

  const ignitionRef = useRef<{ progress: number; prevState: ServerState }>({
    progress: resolvedState === 'running' ? 1 : 0,
    prevState: resolvedState,
  });

  useEffect(() => {
    if (eventSignal && eventSignal.seq !== rippleRef.current.lastSeq) {
      rippleRef.current = {
        type: eventSignal.type,
        progress: 0,
        lastSeq: eventSignal.seq,
      };
    }
  }, [eventSignal]);

  useEffect(() => {
    const prev = ignitionRef.current.prevState;
    if (
      (resolvedState === 'starting' && prev !== 'starting') ||
      (resolvedState === 'running' && prev === 'stopped')
    ) {
      ignitionRef.current.progress = 0;
    }
    ignitionRef.current.prevState = resolvedState;
  }, [resolvedState]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = Math.random() * Math.PI * 2;
    let lastTs = performance.now();
    let smoothAmp = resolvedState === 'running' ? intensity : 0.14;

    const render = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;

      const {
        resolvedState: curState,
        tps: curTps,
        intensity: targetIntensity,
        columns: cols,
        rows: rws,
      } = propsRef.current;

      const isRunning = curState === 'running';
      const isStarting = curState === 'starting' || curState === 'syncing';
      const isStopped = curState === 'stopped' || curState === 'stopping';
      const isError = curState === 'error';

      // Advance startup ignition sweep
      if (isStarting || isRunning) {
        ignitionRef.current.progress = Math.min(1, ignitionRef.current.progress + dt * 1.15);
      } else {
        ignitionRef.current.progress = Math.max(0, ignitionRef.current.progress - dt * 1.8);
      }

      // Advance join/leave ripple
      if (rippleRef.current.type && rippleRef.current.progress < 1) {
        rippleRef.current.progress = Math.min(1, rippleRef.current.progress + dt * 0.85);
        if (rippleRef.current.progress >= 1) {
          rippleRef.current.type = null;
        }
      }

      // Speed scales dynamically with TPS (normalized around 20 TPS)
      const tpsRatio = Math.max(0.25, Math.min(1.6, (curTps || 20) / 20));
      const speed = isRunning
        ? 4.0 * tpsRatio
        : isStarting
          ? 2.6
          : isError
            ? 1.5
            : 0.7;

      const targetAmp = isRunning
        ? Math.max(0.32, Math.min(1, targetIntensity))
        : isStarting
          ? 0.52
          : isError
            ? 0.35
            : 0.15;

      smoothAmp += (targetAmp - smoothAmp) * Math.min(1, dt * 6);
      phase += dt * speed;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(40, rect.width || cols * 5);
      const cssH = Math.max(14, rect.height || height);
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const isDark = document.documentElement.classList.contains('dark');
      const baseRgb: [number, number, number] = isStopped
        ? isDark
          ? [140, 140, 152]
          : [110, 110, 122]
        : isError
          ? [239, 98, 98]
          : isDark
            ? [255, 255, 255]
            : [14, 14, 20];

      const cellW = cssW / cols;
      const cellH = cssH / rws;
      const dotR = Math.max(1.05, Math.min(cellW, cellH) * 0.28);
      const midRow = (rws - 1) / 2;
      const midCol = (cols - 1) / 2;

      const rippleType = rippleRef.current.type;
      const rippleP = rippleRef.current.progress;
      const rippleFront = rippleP * (midCol + 2.5);
      const rippleFade = rippleType ? 1 - rippleP : 0;

      const ignitionLimit = ignitionRef.current.progress * cols;

      for (let c = 0; c < cols; c++) {
        const normX = c / Math.max(1, cols - 1);
        const envelope = Math.sin(normX * Math.PI);
        const distFromCenterCol = Math.abs(c - midCol);

        // Startup ignition multiplier per column
        const igniteFactor =
          isStarting || (isRunning && ignitionRef.current.progress < 1)
            ? Math.max(0.15, Math.min(1, 1 - (c - ignitionLimit) * 0.35))
            : 1;

        const wave =
          Math.sin(c * 0.44 - phase) * 0.55 +
          Math.sin(c * 0.85 + phase * 0.72) * 0.3 +
          Math.cos(c * 0.23 - phase * 1.35) * 0.15;

        const activeSpan = Math.abs(wave) * envelope * smoothAmp * igniteFactor * (midRow + 0.85);
        const cx = c * cellW + cellW * 0.5;

        // Center-expanding ripple band for player join (green) or leave (red)
        let rippleBoost = 0;
        if (rippleType) {
          const bandDist = Math.abs(distFromCenterCol - rippleFront);
          if (bandDist < 3.2) {
            rippleBoost = (1 - bandDist / 3.2) * rippleFade;
          }
        }

        for (let r = 0; r < rws; r++) {
          const distFromMid = Math.abs(r - midRow);
          const cy = r * cellH + cellH * 0.5;

          const lit = Math.max(0, 1 - distFromMid / Math.max(0.45, activeSpan + 0.35));
          let alpha = isStopped
            ? distFromMid < 0.65
              ? 0.18 + 0.08 * Math.sin(c * 0.35 - phase)
              : 0.06
            : (0.1 + lit * 0.82) * igniteFactor;

          let rCh = baseRgb[0];
          let gCh = baseRgb[1];
          let bCh = baseRgb[2];

          if (rippleBoost > 0.02 && rippleType) {
            const tintRgb: [number, number, number] =
              rippleType === 'join' ? [74, 222, 128] : [248, 113, 113];
            const mix = Math.min(1, rippleBoost * 0.88);
            rCh = Math.round(rCh + (tintRgb[0] - rCh) * mix);
            gCh = Math.round(gCh + (tintRgb[1] - gCh) * mix);
            bCh = Math.round(bCh + (tintRgb[2] - bCh) * mix);
            alpha = Math.min(0.98, alpha + rippleBoost * 0.55);
          }

          ctx.beginPath();
          ctx.arc(
            cx,
            cy,
            dotR * (0.85 + lit * 0.26 + rippleBoost * 0.35),
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = `rgba(${rCh}, ${gCh}, ${bCh}, ${alpha.toFixed(3)})`;
          ctx.fill();

          if (!isStopped && (lit > 0.68 || rippleBoost > 0.35) && isDark) {
            ctx.beginPath();
            ctx.arc(cx, cy, dotR * 1.9, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(${rCh}, ${gCh}, ${bCh}, ${(Math.max(lit, rippleBoost) * 0.14).toFixed(3)})`;
            ctx.fill();
          }
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [height, intensity, resolvedState]);

  return (
    <div
      className={cn('relative inline-flex items-center justify-center select-none pointer-events-none', className)}
      style={{ height }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="block h-full w-full"
      />
    </div>
  );
}
