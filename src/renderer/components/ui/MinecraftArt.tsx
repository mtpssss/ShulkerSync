import { useEffect, useRef } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { cn } from '../../lib/utils';
import { InteractiveGlassCard } from './InteractiveGlassCard';
import { getSystemMemory } from '../../lib/minecraftApi';
import type { SystemMemoryInfo } from '../../lib/types';

// ========================================
// Route-Contextual Reference-Grade Shaded ASCII Artworks
// Volumetric multi-character shading ramp: . : - = + * # % @
// Pure standard ASCII glyphs for strict 1:1 monospace cell alignment.
// ========================================

export type AsciiRouteTheme =
  | 'dashboard'
  | 'servers'
  | 'modpacks'
  | 'friends'
  | 'console'
  | 'sync'
  | 'backups'
  | 'settings'
  | 'onboarding';

export function resolveAsciiThemeFromPath(pathname: string): AsciiRouteTheme {
  if (pathname === '/' || pathname === '') return 'dashboard';
  if (pathname.includes('/sync')) return 'sync';
  if (pathname.includes('/backups')) return 'backups';
  if (pathname.includes('/console') || pathname.includes('/logs')) return 'console';
  if (pathname.startsWith('/modpacks')) return 'modpacks';
  if (pathname.startsWith('/friends')) return 'friends';
  if (pathname.startsWith('/settings')) return 'settings';
  if (pathname.startsWith('/servers')) return 'servers';
  return 'dashboard';
}

// ========================================
// Real-Time 3D Z-Buffer ASCII Sculpture Engine
// Pure 7-bit ASCII luminance ramp for guaranteed 1:1 monospace cell alignment
// across every OS/font (zero broken Unicode widths, true 3D Lambertian lighting).
// ========================================

const ASCII_RAMP = ' .:-=+*#%@';

const ROUTE_LABELS: Record<AsciiRouteTheme, string> = {
  dashboard: 'SHULKER // 3D_VAULT_TESSERACT',
  servers: 'CLUSTER // 3D_BLADE_STACK',
  modpacks: 'MODRINTH // 3D_MODULE_LATTICE',
  friends: 'TOPOLOGY // 3D_ORBITAL_MESH',
  console: 'TELEMETRY // 3D_WAVE_FIELD',
  sync: 'GIT_VAULT // 3D_SYNC_TORUS',
  backups: 'STRATA // 3D_CHRONO_HOURGLASS',
  settings: 'PRECISION // 3D_GYROSCOPE',
  onboarding: 'GATEWAY // 3D_END_CRYSTAL',
};

const ASCII_W = 64;
const ASCII_H = 30;
const ASCII_CELLS = ASCII_W * ASCII_H;

function padAsciiRow(content: string, innerWidth = 42): string {
  const clean = content.replace(/[^\x20-\x7E]/g, ' ').slice(0, innerWidth);
  return `| ${clean.padEnd(innerWidth, ' ')} |`;
}

function buildAsciiBar(ratio: number, width = 16): string {
  const clamped = Math.max(0, Math.min(1, ratio));
  const filled = Math.round(clamped * width);
  return `[${'#'.repeat(filled)}${'.'.repeat(width - filled)}]`;
}

function formatHostTelemetryPanel(info: SystemMemoryInfo | null): string {
  const border = '+--------------------------------------------+';
  const host = (info?.hostname || 'LOCAL-HOST').toUpperCase().slice(0, 18);
  const os = (info?.osName || navigator.platform || 'DESKTOP').slice(0, 22);
  const res = `${window.screen.width}x${window.screen.height}`;
  const cores = info?.cpuCores || navigator.hardwareConcurrency || 4;
  const cpuPct = Math.round(info?.cpuUsagePct ?? 0);
  const cpuShort = (info?.cpuBrand || 'HOST PROCESSOR')
    .replace(/\(R\)|\(TM\)|Processor|CPU|with Radeon.*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 22);

  const totalGb = info ? info.totalMb / 1024 : 16;
  const usedGb = info
    ? ((info.usedMb ?? Math.max(0, info.totalMb - info.availableMb)) / 1024)
    : 0;
  const availGb = info ? info.availableMb / 1024 : totalGb;
  const ramRatio = totalGb > 0 ? usedGb / totalGb : 0;

  return [
    border,
    padAsciiRow(`:: HOST_TELEMETRY // ${host}`),
    border,
    padAsciiRow(`OS   : ${os} (${res})`),
    padAsciiRow(`CPU  : ${cpuShort} (${cores}T)`),
    padAsciiRow(`LOAD : ${buildAsciiBar(cpuPct / 100)} ${String(cpuPct).padStart(3, ' ')}%`),
    padAsciiRow(`RAM  : ${buildAsciiBar(ramRatio)} ${usedGb.toFixed(1)}/${totalGb.toFixed(0)}G`),
    padAsciiRow(`FREE : ${availGb.toFixed(1)} GB AVAILABLE FOR JVM`),
    border,
  ].join('\n');
}

// Reusable scratch buffers (zero GC allocations per frame)
const zBuffer = new Float32Array(ASCII_CELLS);
const lumBuffer = new Float32Array(ASCII_CELLS);

// Pre-normalized directional light pointing from top-left-front
const LIGHT_X = -0.42;
const LIGHT_Y = -0.58;
const LIGHT_Z = 0.70;

function plot3D(
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  cosA: number,
  sinA: number,
  cosB: number,
  sinB: number,
  camDist: number,
  scaleX: number,
  scaleY: number,
) {
  // Rotate around Y (B) then X (A)
  const x1 = x * cosB + z * sinB;
  const z1 = -x * sinB + z * cosB;
  const y2 = y * cosA - z1 * sinA;
  const z2 = y * sinA + z1 * cosA;

  const ooz = 1 / (camDist + z2);
  if (ooz <= 0) return;

  const px = Math.floor(ASCII_W * 0.5 + x1 * scaleX * ooz);
  const py = Math.floor(ASCII_H * 0.5 + y2 * scaleY * ooz);
  if (px < 0 || px >= ASCII_W || py < 0 || py >= ASCII_H) return;

  const idx = py * ASCII_W + px;
  if (ooz <= zBuffer[idx]) return;

  // Rotate normal
  const nx1 = nx * cosB + nz * sinB;
  const nz1 = -nx * sinB + nz * cosB;
  const ny2 = ny * cosA - nz1 * sinA;
  const nz2 = ny * sinA + nz1 * cosA;

  const diffuse = nx1 * LIGHT_X + ny2 * LIGHT_Y + nz2 * LIGHT_Z;
  // Soft ambient + diffuse + subtle rim highlight
  const rim = Math.pow(Math.max(0, 1 - Math.abs(nz2)), 2.2) * 0.28;
  const lum = Math.max(0.08, Math.min(1, 0.24 + Math.max(0, diffuse) * 0.78 + rim));

  zBuffer[idx] = ooz;
  lumBuffer[idx] = lum;
}

function drawBox(
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  step: number,
  cosA: number,
  sinA: number,
  cosB: number,
  sinB: number,
  camDist: number,
  scaleX: number,
  scaleY: number,
) {
  // Front & back faces
  for (let u = -hx; u <= hx; u += step) {
    for (let v = -hy; v <= hy; v += step) {
      plot3D(cx + u, cy + v, cz + hz, 0, 0, 1, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      plot3D(cx + u, cy + v, cz - hz, 0, 0, -1, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
    }
  }
  // Left & right faces
  for (let u = -hz; u <= hz; u += step) {
    for (let v = -hy; v <= hy; v += step) {
      plot3D(cx + hx, cy + v, cz + u, 1, 0, 0, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      plot3D(cx - hx, cy + v, cz + u, -1, 0, 0, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
    }
  }
  // Top & bottom faces
  for (let u = -hx; u <= hx; u += step) {
    for (let v = -hz; v <= hz; v += step) {
      plot3D(cx + u, cy + hy, cz + v, 0, 1, 0, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      plot3D(cx + u, cy - hy, cz + v, 0, -1, 0, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
    }
  }
}

function drawTorus(
  majorR: number,
  minorR: number,
  tiltX: number,
  tiltZ: number,
  cosA: number,
  sinA: number,
  cosB: number,
  sinB: number,
  camDist: number,
  scaleX: number,
  scaleY: number,
) {
  const ctX = Math.cos(tiltX);
  const stX = Math.sin(tiltX);
  const ctZ = Math.cos(tiltZ);
  const stZ = Math.sin(tiltZ);

  for (let theta = 0; theta < Math.PI * 2; theta += 0.14) {
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    for (let phi = 0; phi < Math.PI * 2; phi += 0.065) {
      const cosP = Math.cos(phi);
      const sinP = Math.sin(phi);
      const r = majorR + minorR * cosT;
      let x = r * cosP;
      let y = minorR * sinT;
      let z = r * sinP;

      let nx = cosT * cosP;
      let ny = sinT;
      let nz = cosT * sinP;

      // Local tilt X
      const y1 = y * ctX - z * stX;
      const z1 = y * stX + z * ctX;
      const ny1 = ny * ctX - nz * stX;
      const nz1 = ny * stX + nz * ctX;
      // Local tilt Z
      const x2 = x * ctZ - y1 * stZ;
      const y2 = x * stZ + y1 * ctZ;
      const nx2 = nx * ctZ - ny1 * stZ;
      const ny2 = nx * stZ + ny1 * ctZ;

      plot3D(x2, y2, z1, nx2, ny2, nz1, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
    }
  }
}

function drawSphere(
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  latStep: number,
  lonStep: number,
  cosA: number,
  sinA: number,
  cosB: number,
  sinB: number,
  camDist: number,
  scaleX: number,
  scaleY: number,
) {
  for (let lat = -Math.PI * 0.5; lat <= Math.PI * 0.5; lat += latStep) {
    const cosL = Math.cos(lat);
    const sinL = Math.sin(lat);
    for (let lon = 0; lon < Math.PI * 2; lon += lonStep) {
      const nx = cosL * Math.cos(lon);
      const ny = sinL;
      const nz = cosL * Math.sin(lon);
      plot3D(
        cx + nx * radius,
        cy + ny * radius,
        cz + nz * radius,
        nx,
        ny,
        nz,
        cosA,
        sinA,
        cosB,
        sinB,
        camDist,
        scaleX,
        scaleY,
      );
    }
  }
}

function drawOctahedron(
  radius: number,
  cosA: number,
  sinA: number,
  cosB: number,
  sinB: number,
  camDist: number,
  scaleX: number,
  scaleY: number,
) {
  const step = 0.085;
  const signs = [-1, 1];
  for (const sx of signs) {
    for (const sy of signs) {
      for (const sz of signs) {
        const inv = 1 / Math.sqrt(3);
        const nx = sx * inv;
        const ny = sy * inv;
        const nz = sz * inv;
        for (let u = 0; u <= 1; u += step) {
          for (let v = 0; v <= 1 - u; v += step) {
            const w = 1 - u - v;
            plot3D(
              sx * u * radius,
              sy * v * radius,
              sz * w * radius,
              nx,
              ny,
              nz,
              cosA,
              sinA,
              cosB,
              sinB,
              camDist,
              scaleX,
              scaleY,
            );
          }
        }
      }
    }
  }
}

function render3DAsciiFrame(theme: AsciiRouteTheme, t: number): string {
  zBuffer.fill(0);
  lumBuffer.fill(0);

  const camDist = 5.4;
  const scaleX = 56;
  const scaleY = 27.5; // Compensates for ~2:1 monospace character aspect ratio

  const a = 0.42 + Math.sin(t * 0.45) * 0.18;
  const b = t * 0.55;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const cosB = Math.cos(b);
  const sinB = Math.sin(b);

  switch (theme) {
    case 'dashboard': {
      // Shulker Box (top & bottom shells gently breathing apart) + inner crystal
      const lidLift = 0.16 + Math.sin(t * 1.1) * 0.08;
      drawBox(0, -0.52 - lidLift, 0, 1.05, 0.34, 1.05, 0.11, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawBox(0, 0.58, 0, 1.05, 0.36, 1.05, 0.11, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawOctahedron(0.62, Math.cos(t * 0.8), Math.sin(t * 0.8), Math.cos(-t * 1.1), Math.sin(-t * 1.1), camDist, scaleX, scaleY);
      break;
    }
    case 'servers': {
      // 3 stacked volumetric server rack blades with gentle phase twist
      for (let i = -1; i <= 1; i++) {
        const phaseB = b + i * 0.22;
        drawBox(
          0,
          i * 0.72,
          0,
          1.35,
          0.22,
          0.95,
          0.11,
          cosA,
          sinA,
          Math.cos(phaseB),
          Math.sin(phaseB),
          camDist,
          scaleX,
          scaleY,
        );
      }
      break;
    }
    case 'modpacks': {
      // Interlocking 3D modular cubes cluster
      const offsets: [number, number, number][] = [
        [-0.62, -0.52, -0.35],
        [0.62, -0.52, 0.35],
        [-0.55, 0.56, 0.42],
        [0.58, 0.54, -0.38],
      ];
      for (const [ox, oy, oz] of offsets) {
        drawBox(ox, oy, oz, 0.52, 0.52, 0.52, 0.1, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      }
      break;
    }
    case 'friends': {
      // Orbital mesh sphere + tilted ring + orbiting peer satellites
      drawSphere(0, 0, 0, 0.88, 0.12, 0.12, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawTorus(1.52, 0.11, 0.55, 0.25, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      const satAngle = t * 1.3;
      drawSphere(
        Math.cos(satAngle) * 1.52,
        Math.sin(satAngle) * 0.55,
        Math.sin(satAngle) * 1.52,
        0.26,
        0.24,
        0.24,
        cosA,
        sinA,
        cosB,
        sinB,
        camDist,
        scaleX,
        scaleY,
      );
      break;
    }
    case 'console': {
      // 3D undulating digital terrain wave field
      const tiltA = 0.78;
      const cA = Math.cos(tiltA);
      const sA = Math.sin(tiltA);
      const cB = Math.cos(t * 0.25);
      const sB = Math.sin(t * 0.25);
      for (let gx = -1.75; gx <= 1.75; gx += 0.13) {
        for (let gz = -1.75; gz <= 1.75; gz += 0.13) {
          const dist = Math.sqrt(gx * gx + gz * gz);
          const gy =
            Math.sin(dist * 2.8 - t * 2.1) * 0.36 +
            Math.cos(gx * 1.9 + t * 1.1) * 0.16;
          const dgx = Math.cos(dist * 2.8 - t * 2.1) * (gx / (dist + 0.01));
          const dgz = Math.cos(dist * 2.8 - t * 2.1) * (gz / (dist + 0.01));
          const len = Math.sqrt(dgx * dgx + 1 + dgz * dgz);
          plot3D(gx, gy, gz, -dgx / len, -1 / len, -dgz / len, cA, sA, cB, sB, camDist, scaleX, scaleY);
        }
      }
      break;
    }
    case 'sync': {
      // Classic smooth volumetric 3D Torus (continuous sync loop)
      drawTorus(1.18, 0.46, 0.35, 0, Math.cos(t * 0.52), Math.sin(t * 0.52), cosB, sinB, camDist, scaleX, scaleY);
      break;
    }
    case 'backups': {
      // 3D Chrono Hourglass (double cone + top/bottom rings)
      for (let h = -1.25; h <= 1.25; h += 0.09) {
        const r = Math.max(0.14, Math.abs(h) * 0.88);
        for (let phi = 0; phi < Math.PI * 2; phi += 0.12) {
          const cP = Math.cos(phi);
          const sP = Math.sin(phi);
          plot3D(r * cP, h, r * sP, cP * 0.85, h > 0 ? -0.45 : 0.45, sP * 0.85, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
        }
      }
      drawBox(0, -1.32, 0, 1.15, 0.09, 1.15, 0.14, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawBox(0, 1.32, 0, 1.15, 0.09, 1.15, 0.14, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      break;
    }
    case 'settings': {
      // Triple nested 3D Gyroscope rings + central core
      drawTorus(1.42, 0.14, 0, 0, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawTorus(1.02, 0.13, t * 0.75, 0.6, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawTorus(0.62, 0.11, -t * 0.9, 1.2, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawSphere(0, 0, 0, 0.25, 0.24, 0.24, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      break;
    }
    case 'onboarding':
    default: {
      // Rotating 3D End Crystal Octahedron + twin intersecting orbital rings
      drawOctahedron(1.12, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawTorus(1.58, 0.09, 0.8, 0.35, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      drawTorus(1.58, 0.09, -0.8, -0.35, cosA, sinA, cosB, sinB, camDist, scaleX, scaleY);
      break;
    }
  }

  const rampMax = ASCII_RAMP.length - 1;
  const lines = new Array<string>(ASCII_H);
  for (let y = 0; y < ASCII_H; y++) {
    let row = '';
    const offset = y * ASCII_W;
    for (let x = 0; x < ASCII_W; x++) {
      const lum = lumBuffer[offset + x];
      if (lum <= 0) {
        row += ' ';
      } else {
        const idx = Math.min(rampMax, Math.max(1, Math.round(lum * rampMax)));
        row += ASCII_RAMP[idx];
      }
    }
    lines[y] = row;
  }
  return lines.join('\n');
}

interface FloatingParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  sparkle: boolean;
}

interface ClickRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

// ========================================
// High-FPS (60/120/144/240+ Hz) Uncapped requestAnimationFrame Backdrop
// Features: Real-time 3D Z-buffer ASCII sculptures, ambient cursor aura,
// diagonal light scan, constellation particle links & click shockwave ripples.
// Zero React state updates during animation or pointer tracking!
// ========================================

export function AmbientAsciiBackdrop({
  className,
}: {
  theme?: AsciiRouteTheme;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const primaryWrapRef = useRef<HTMLDivElement>(null);
  const secondaryWrapRef = useRef<HTMLDivElement>(null);
  const primaryPreRef = useRef<HTMLPreElement>(null);
  const telemetryPreRef = useRef<HTMLPreElement>(null);

  // Unified persistent background across all routes (never resets or switches on navigation)
  const unifiedTheme: AsciiRouteTheme = 'dashboard';
  const label = ROUTE_LABELS[unifiedTheme];

  // Poll real host PC telemetry (OS, CPU, RAM) every 5s directly into <pre> without React re-renders
  useEffect(() => {
    let active = true;
    const refreshTelemetry = async () => {
      try {
        const info = isTauri() ? await getSystemMemory() : null;
        if (active && telemetryPreRef.current) {
          telemetryPreRef.current.textContent = formatHostTelemetryPanel(info);
        }
      } catch {
        if (active && telemetryPreRef.current) {
          telemetryPreRef.current.textContent = formatHostTelemetryPanel(null);
        }
      }
    };
    void refreshTelemetry();
    const timer = window.setInterval(() => void refreshTelemetry(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const pointer = {
      targetX: -9999,
      targetY: -9999,
      x: -9999,
      y: -9999,
      active: false,
    };

    const ripples: ClickRipple[] = [];

    const onPointerMove = (e: PointerEvent) => {
      pointer.targetX = e.clientX;
      pointer.targetY = e.clientY;
      pointer.active = true;
    };

    const onPointerDown = (e: PointerEvent) => {
      const isReduced =
        document.documentElement.classList.contains('reduce-motion') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (isReduced) return;
      ripples.push({
        x: e.clientX,
        y: e.clientY,
        radius: 12,
        maxRadius: 340,
        alpha: 0.42,
      });
      if (ripples.length > 5) ripples.shift();
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const particles: FloatingParticle[] = Array.from({ length: 44 }, (_, i) => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      vx: (Math.random() - 0.5) * 18,
      vy: -6 - Math.random() * 15,
      size: 1.1 + Math.random() * 1.8,
      phase: Math.random() * Math.PI * 2,
      sparkle: i % 5 === 0,
    }));

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;
    let lastAsciiFrame = -1;

    const loop = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const isReduced =
        document.documentElement.classList.contains('reduce-motion') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (!isReduced) {
        elapsed += dt;
      }

      const w = window.innerWidth;
      const h = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const lerp = 1 - Math.exp(-13 * dt);
      if (pointer.active) {
        if (pointer.x < -1000) {
          pointer.x = pointer.targetX;
          pointer.y = pointer.targetY;
        } else {
          pointer.x += (pointer.targetX - pointer.x) * lerp;
          pointer.y += (pointer.targetY - pointer.y) * lerp;
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isDark = document.documentElement.classList.contains('dark');
      const dotRgb = isDark ? '255, 255, 255' : '12, 12, 18';

      // 0. Drifting Atmospheric Monochrome Depth Orbs
      const orb1X = w * (0.74 + Math.sin(elapsed * 0.22) * 0.07);
      const orb1Y = h * (0.32 + Math.cos(elapsed * 0.19) * 0.06);
      const orb1 = ctx.createRadialGradient(orb1X, orb1Y, 0, orb1X, orb1Y, Math.max(w, h) * 0.42);
      orb1.addColorStop(0, `rgba(${dotRgb}, ${isDark ? 0.06 : 0.048})`);
      orb1.addColorStop(1, `rgba(${dotRgb}, 0)`);
      ctx.fillStyle = orb1;
      ctx.fillRect(0, 0, w, h);

      const orb2X = w * (0.2 + Math.cos(elapsed * 0.17) * 0.06);
      const orb2Y = h * (0.78 + Math.sin(elapsed * 0.24) * 0.06);
      const orb2 = ctx.createRadialGradient(orb2X, orb2Y, 0, orb2X, orb2Y, Math.max(w, h) * 0.34);
      orb2.addColorStop(0, `rgba(${dotRgb}, ${isDark ? 0.044 : 0.036})`);
      orb2.addColorStop(1, `rgba(${dotRgb}, 0)`);
      ctx.fillStyle = orb2;
      ctx.fillRect(0, 0, w, h);

      // Smooth cursor ambient spotlight behind frosted glass
      if (pointer.active) {
        const aura = ctx.createRadialGradient(
          pointer.x,
          pointer.y,
          0,
          pointer.x,
          pointer.y,
          280,
        );
        aura.addColorStop(0, `rgba(${dotRgb}, ${isDark ? 0.07 : 0.05})`);
        aura.addColorStop(0.5, `rgba(${dotRgb}, ${isDark ? 0.024 : 0.018})`);
        aura.addColorStop(1, `rgba(${dotRgb}, 0)`);
        ctx.fillStyle = aura;
        ctx.fillRect(pointer.x - 280, pointer.y - 280, 560, 560);
      }

      // Advance click shockwave ripples
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.radius += dt * 420;
        rp.alpha = Math.max(0, 0.42 * (1 - rp.radius / rp.maxRadius));
        if (rp.radius >= rp.maxRadius) {
          ripples.splice(i, 1);
        }
      }

      // 1. High-FPS Cursor-Reactive Dot Matrix Field + Diagonal Light Sweep + Click Ripples
      const spacing = 34;
      const cols = Math.ceil(w / spacing) + 1;
      const rows = Math.ceil(h / spacing) + 1;
      const baseGridAlpha = isDark ? 0.044 : 0.052;
      const proximityRadius = 220;
      const proxSq = proximityRadius * proximityRadius;
      const scanPos = ((elapsed * 0.22) % 1.8) - 0.4;

      for (let r = 0; r < rows; r++) {
        const gy = r * spacing;
        const normY = gy / Math.max(1, h);
        for (let c = 0; c < cols; c++) {
          const gx = c * spacing;
          const normX = gx / Math.max(1, w);
          const wave = Math.sin(c * 0.3 + elapsed * 1.25) * Math.cos(r * 0.26 - elapsed * 0.95);
          let alpha = baseGridAlpha + Math.max(0, wave) * (isDark ? 0.042 : 0.036);
          let radius = 0.92;

          const diagDist = Math.abs((normX * 0.65 + normY * 0.35) - scanPos);
          if (diagDist < 0.075) {
            const scanBoost = 1 - diagDist / 0.075;
            alpha += scanBoost * scanBoost * (isDark ? 0.085 : 0.065);
            radius += scanBoost * 0.45;
          }

          if (pointer.active) {
            const dx = gx - pointer.x;
            const dy = gy - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < proxSq) {
              const factor = 1 - Math.sqrt(distSq) / proximityRadius;
              const smoothFactor = factor * factor;
              alpha += smoothFactor * (isDark ? 0.28 : 0.22);
              radius += smoothFactor * 1.75;
            }
          }

          for (let ri = 0; ri < ripples.length; ri++) {
            const rp = ripples[ri];
            const rdx = gx - rp.x;
            const rdy = gy - rp.y;
            const d = Math.sqrt(rdx * rdx + rdy * rdy);
            const band = Math.abs(d - rp.radius);
            if (band < 38) {
              const boost = (1 - band / 38) * rp.alpha;
              alpha += boost * 0.68;
              radius += boost * 2.1;
            }
          }

          ctx.beginPath();
          ctx.arc(gx, gy, radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${dotRgb}, ${Math.min(0.85, alpha).toFixed(3)})`;
          ctx.fill();
        }
      }

      for (let ri = 0; ri < ripples.length; ri++) {
        const rp = ripples[ri];
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${dotRgb}, ${(rp.alpha * 0.28).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }

      // 2. Drifting Ambient Ender Particles + Constellation Links
      const linkDist = 118;
      const linkDistSq = linkDist * linkDist;

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!isReduced) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y < -18) {
            p.y = h + 18;
            p.x = Math.random() * w;
          }
          if (p.x < -18) p.x = w + 18;
          if (p.x > w + 18) p.x = -18;
        }
      }

      ctx.lineWidth = 0.75;
      for (let i = 0; i < particles.length; i++) {
        const aP = particles[i];
        for (let j = i + 1; j < particles.length; j++) {
          const bP = particles[j];
          const dx = aP.x - bP.x;
          const dy = aP.y - bP.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < linkDistSq) {
            const strength = 1 - Math.sqrt(dSq) / linkDist;
            ctx.beginPath();
            ctx.moveTo(aP.x, aP.y);
            ctx.lineTo(bP.x, bP.y);
            ctx.strokeStyle = `rgba(${dotRgb}, ${(strength * (isDark ? 0.11 : 0.09)).toFixed(3)})`;
            ctx.stroke();
          }
        }
        if (pointer.active) {
          const dx = aP.x - pointer.x;
          const dy = aP.y - pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < 155 * 155) {
            const strength = 1 - Math.sqrt(dSq) / 155;
            ctx.beginPath();
            ctx.moveTo(aP.x, aP.y);
            ctx.lineTo(pointer.x, pointer.y);
            ctx.strokeStyle = `rgba(${dotRgb}, ${(strength * (isDark ? 0.16 : 0.12)).toFixed(3)})`;
            ctx.stroke();
          }
        }
      }

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 2.2 + p.phase);
        let pAlpha = (isDark ? 0.09 : 0.1) + pulse * 0.16;
        let pSize = p.size;

        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < proxSq) {
            const f = 1 - Math.sqrt(dSq) / proximityRadius;
            pAlpha += f * 0.32;
            pSize += f * 1.4;
          }
        }

        ctx.fillStyle = `rgba(${dotRgb}, ${Math.min(0.92, pAlpha).toFixed(3)})`;
        if (p.sparkle) {
          const arm = pSize * 2.1;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - arm);
          ctx.lineTo(p.x + pSize * 0.45, p.y - pSize * 0.45);
          ctx.lineTo(p.x + arm, p.y);
          ctx.lineTo(p.x + pSize * 0.45, p.y + pSize * 0.45);
          ctx.lineTo(p.x, p.y + arm);
          ctx.lineTo(p.x - pSize * 0.45, p.y + pSize * 0.45);
          ctx.lineTo(p.x - arm, p.y);
          ctx.lineTo(p.x - pSize * 0.45, p.y - pSize * 0.45);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, pSize * 0.65, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 3. Real-Time 3D Z-Buffer ASCII Sculpture (30 FPS smooth rotation, zero React re-renders)
      const asciiFrame = Math.floor(elapsed * 30);
      if (asciiFrame !== lastAsciiFrame) {
        lastAsciiFrame = asciiFrame;
        if (primaryPreRef.current) {
          primaryPreRef.current.textContent = render3DAsciiFrame(unifiedTheme, elapsed);
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none fixed inset-0 z-0 overflow-hidden select-none',
        className,
      )}
    >
      {/* Native Refresh-Rate Dot Matrix, Aura, Constellations & Click Ripples Canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />

      <div
        className="relative h-full w-full"
        style={{ opacity: 'var(--ascii-opacity)' }}
      >
        {/* Real-Time 3D Shaded ASCII Sculpture — Persistent across all routes */}
        <div
          ref={primaryWrapRef}
          className="absolute right-[2.5%] top-1/2 -translate-y-1/2 will-change-transform"
          style={{
            maskImage: 'radial-gradient(ellipse 92% 90% at 50% 50%, black 70%, transparent 100%)',
            WebkitMaskImage:
              'radial-gradient(ellipse 92% 90% at 50% 50%, black 70%, transparent 100%)',
          }}
        >
          <div className="ascii-pre mb-2 text-right text-[10px] tracking-[0.22em] text-text-muted opacity-80">
            // {label}
          </div>
          <pre
            ref={primaryPreRef}
            className="ascii-pre text-[13px] leading-[1.06] tracking-[0.04em] text-text-primary drop-shadow-[0_0_18px_rgba(var(--rgb-accent-primary),0.14)]"
          >
            {render3DAsciiFrame(unifiedTheme, 0)}
          </pre>
        </div>

        {/* Bottom-Left Real Host PC Telemetry ASCII Panel */}
        <div
          ref={secondaryWrapRef}
          className="absolute bottom-[6.5%] left-[17%] hidden will-change-transform md:block"
        >
          <pre
            ref={telemetryPreRef}
            className="ascii-pre text-[11px] leading-[1.15] tracking-[0.02em] text-text-secondary"
          >
            {formatHostTelemetryPanel(null)}
          </pre>
        </div>
      </div>
    </div>
  );
}

export function AsciiEndBackground({ className }: { className?: string }) {
  return <AmbientAsciiBackdrop theme="onboarding" className={className} />;
}

// ========================================
// Rich Shaded Monochrome ASCII Empty States
// ========================================

const ASCII_PRESETS = {
  shulker: [
    '      .============================.   ',
    '     /::++**################**++::/|   ',
    '    +============================+@@|  ',
    '    |###======================###|@@|  ',
    '    +----------------------------+@@|  ',
    '    |   +--------------------+   |@@/  ',
    '    |   |  [==]        [==]  |   |@/   ',
    '    |   +--------------------+   |/    ',
    '    |%%########################%%|     ',
    '    `============================`     ',
  ].join('\n'),
  enderman: [
    '          .================.          ',
    '         /::+**########**+:/|         ',
    '        +==================+@|        ',
    '        |  @@@@@@  @@@@@@  |@|        ',
    '        |  [====]  [====]  |@/        ',
    '        |  ##############  |/         ',
    '        `======+====+======`          ',
    '             /::|  |::\\               ',
    '            |  .====.  |              ',
    '            |  |####|  |              ',
    '            |  `====`  |              ',
    '               ||  ||                 ',
  ].join('\n'),
  'ender-chest': [
    '      .============================.   ',
    '     /::+*###==============###*+::/|   ',
    '    +============================+@@|  ',
    '    |%%########################%%|@@|  ',
    '    |====+==================+====|@@|  ',
    '    |%%%%|      [@@@@]      |%%%%|@@/  ',
    '    |%%%%+------------------+%%%%|@/   ',
    '    |%%..::++**########**++::..%%|/    ',
    '    `============================`     ',
  ].join('\n'),
  creeper: [
    '    .============================.    ',
    '    |::..                    ..::|    ',
    '    |.    @@@@@@      @@@@@@    .|    ',
    '    |     @@##@@      @@##@@     |    ',
    '    |           @@@@@@           |    ',
    '    |        @@@@@@@@@@@@        |    ',
    '    |        @@@######@@@        |    ',
    '    |.       @@@      @@@       .|    ',
    '    `============================`    ',
  ].join('\n'),
} as const;

export type AsciiPreset = keyof typeof ASCII_PRESETS;

export function AsciiEmptyState({
  preset,
  title,
  description,
  tag,
  action,
  className,
}: {
  preset: AsciiPreset;
  title: string;
  description: string;
  tag?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <InteractiveGlassCard
      padding="lg"
      tiltDegree={2.5}
      hoverLift={-3}
      hoverScale={1.005}
      className={cn('mx-auto w-full text-center', className)}
    >
      <div className="flex flex-col items-center justify-center py-4">
        <div className="mb-5 rounded-2xl border border-border-primary bg-bg-tertiary/45 px-6 py-4 shadow-inner">
          <pre aria-hidden="true" className="ascii-pre text-[11.5px] text-text-primary/85">
            {ASCII_PRESETS[preset]}
          </pre>
        </div>
        {tag && (
          <span className="mb-2.5 rounded-full border border-border-primary bg-bg-tertiary/75 px-3 py-0.5 font-mono text-[10px] uppercase tracking-widest text-text-muted">
            {tag}
          </span>
        )}
        <h3 className="text-lg font-semibold tracking-tight text-text-primary">{title}</h3>
        <p className="mt-1.5 max-w-md text-sm leading-relaxed text-text-muted">{description}</p>
        {action && (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{action}</div>
        )}
      </div>
    </InteractiveGlassCard>
  );
}

// ========================================
// Monochrome-Harmonized Pixelated Minecraft SVG Icons (16x16 grid)
// ========================================

export type PixelIconType =
  | 'shulker'
  | 'grass'
  | 'command-block'
  | 'ender-pearl'
  | 'chest'
  | 'redstone'
  | 'pickaxe';

export function MinecraftPixelIcon({
  type,
  className = 'w-6 h-6',
}: {
  type: PixelIconType;
  className?: string;
}) {
  switch (type) {
    case 'shulker':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="2" y="1" width="12" height="5" className="fill-text-primary" />
          <rect x="3" y="2" width="10" height="3" className="fill-text-secondary" />
          <rect x="2" y="6" width="12" height="1" className="fill-text-muted" />
          <rect x="3" y="7" width="10" height="3" className="fill-bg-primary" />
          <rect x="5" y="8" width="2" height="1" className="fill-text-primary" />
          <rect x="9" y="8" width="2" height="1" className="fill-text-primary" />
          <rect x="2" y="10" width="12" height="1" className="fill-text-muted" />
          <rect x="2" y="11" width="12" height="4" className="fill-text-primary" />
          <rect x="3" y="12" width="10" height="2" className="fill-text-secondary" />
        </svg>
      );
    case 'grass':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="5" width="14" height="10" className="fill-text-muted" />
          <rect x="1" y="1" width="14" height="4" className="fill-text-primary" />
          <rect x="2" y="5" width="3" height="2" className="fill-text-primary" />
          <rect x="7" y="5" width="3" height="2" className="fill-text-secondary" />
          <rect x="12" y="5" width="2" height="2" className="fill-text-primary" />
          <rect x="4" y="9" width="2" height="2" className="fill-bg-primary" />
          <rect x="10" y="11" width="2" height="2" className="fill-bg-primary" />
        </svg>
      );
    case 'command-block':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="1" width="14" height="14" className="fill-text-secondary" />
          <rect x="2" y="2" width="12" height="12" className="fill-bg-tertiary" />
          <rect x="4" y="4" width="8" height="8" className="fill-bg-primary" />
          <rect x="5" y="5" width="2" height="2" className="fill-text-primary" />
          <rect x="9" y="5" width="2" height="2" className="fill-text-muted" />
          <rect x="7" y="7" width="2" height="2" className="fill-text-primary" />
          <rect x="5" y="9" width="2" height="2" className="fill-text-muted" />
          <rect x="9" y="9" width="2" height="2" className="fill-text-primary" />
        </svg>
      );
    case 'ender-pearl':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="5" y="2" width="6" height="12" className="fill-text-secondary" />
          <rect x="2" y="5" width="12" height="6" className="fill-text-secondary" />
          <rect x="3" y="3" width="10" height="10" className="fill-text-primary" />
          <rect x="5" y="5" width="3" height="3" className="fill-bg-primary" />
        </svg>
      );
    case 'chest':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="2" width="14" height="12" className="fill-text-secondary" />
          <rect x="2" y="3" width="12" height="4" className="fill-text-primary" />
          <rect x="2" y="8" width="12" height="5" className="fill-text-muted" />
          <rect x="1" y="7" width="14" height="1" className="fill-bg-primary" />
          <rect x="7" y="6" width="2" height="3" className="fill-bg-primary" />
        </svg>
      );
    case 'redstone':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="6" y="3" width="4" height="10" className="fill-text-secondary" />
          <rect x="3" y="6" width="10" height="4" className="fill-text-secondary" />
          <rect x="5" y="5" width="6" height="6" className="fill-text-primary" />
          <rect x="6" y="6" width="2" height="2" className="fill-bg-primary" />
        </svg>
      );
    case 'pickaxe':
      return (
        <svg viewBox="0 0 16 16" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="4" y="2" width="8" height="2" className="fill-text-primary" />
          <rect x="11" y="4" width="2" height="4" className="fill-text-primary" />
          <rect x="2" y="3" width="2" height="2" className="fill-text-secondary" />
          <rect x="9" y="5" width="2" height="2" className="fill-text-muted" />
          <rect x="7" y="7" width="2" height="2" className="fill-text-muted" />
          <rect x="5" y="9" width="2" height="2" className="fill-text-muted" />
          <rect x="3" y="11" width="2" height="2" className="fill-text-secondary" />
        </svg>
      );
  }
}

export function serverTypeToPixelIcon(serverType: string): PixelIconType {
  switch (serverType) {
    case 'vanilla':
      return 'grass';
    case 'fabric':
    case 'quilt':
      return 'ender-pearl';
    case 'forge':
    case 'neoforge':
      return 'pickaxe';
    case 'paper':
    case 'spigot':
    case 'purpur':
      return 'redstone';
    default:
      return 'command-block';
  }
}

// ========================================
// CLI Progress Bar & Section Divider
// ========================================

export function CliProgressBar({
  value,
  label,
  width = 18,
  className,
}: {
  value: number;
  label?: string;
  width?: number;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const filled = Math.round((clamped / 100) * width);
  const bar = '#'.repeat(filled) + '.'.repeat(Math.max(0, width - filled));
  return (
    <div className={cn('flex items-center gap-2.5 font-mono text-xs tabular-nums', className)}>
      <span className="text-text-primary">[{bar}]</span>
      <span className="font-semibold text-text-primary">{clamped}%</span>
      {label && <span className="truncate text-text-muted">{label}</span>}
    </div>
  );
}

export function AsciiDivider({ label, className }: { label: string; className?: string }) {
  return (
    <div
      className={cn(
        'flex items-center gap-3 font-mono text-[11px] uppercase tracking-widest text-text-muted',
        className,
      )}
    >
      <span aria-hidden="true" className="h-px w-4 bg-border-secondary" />
      <span>{label}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-border-primary" />
    </div>
  );
}
