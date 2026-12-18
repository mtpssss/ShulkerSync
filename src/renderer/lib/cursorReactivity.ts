const REACTIVE_SELECTOR = [
  '.glass',
  '.glass-strong',
  '.glass-surface',
  '.card',
  '.btn',
  '.input',
  '.select-trigger',
  '.cursor-reactive',
  '[role="menuitem"]',
].join(', ');

/**
 * Zero-re-render, zero-parallax global cursor reactivity tracker.
 * Uses native `elementsFromPoint` on requestAnimationFrame so every panel,
 * settings row, button, filter, dropdown item, and container shell reacts
 * locally to the cursor with zero layout shift or hover overflow.
 */
export function initGlobalCursorReactivity(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let activeElements = new Set<HTMLElement>();
  let rafId = 0;
  let lastX = -9999;
  let lastY = -9999;
  let dirty = false;

  const clearAll = () => {
    activeElements.forEach(el => {
      el.style.setProperty('--cursor-alpha', '0');
    });
    activeElements.clear();
  };

  const flush = () => {
    rafId = 0;
    if (!dirty) return;
    dirty = false;

    if (document.documentElement.classList.contains('reduce-motion')) {
      clearAll();
      return;
    }

    const hitNodes = document.elementsFromPoint(lastX, lastY);
    const nextActive = new Set<HTMLElement>();

    for (let i = 0; i < hitNodes.length; i++) {
      const node = hitNodes[i];
      if (!(node instanceof HTMLElement)) continue;
      if (node.matches(REACTIVE_SELECTOR)) {
        nextActive.add(node);
      }
    }

    activeElements.forEach(el => {
      if (!nextActive.has(el)) {
        el.style.setProperty('--cursor-alpha', '0');
      }
    });

    nextActive.forEach(el => {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--cursor-x', `${(lastX - rect.left).toFixed(1)}px`);
      el.style.setProperty('--cursor-y', `${(lastY - rect.top).toFixed(1)}px`);
      el.style.setProperty('--cursor-alpha', '1');
    });

    activeElements = nextActive;
  };

  const onPointerMove = (e: PointerEvent) => {
    lastX = e.clientX;
    lastY = e.clientY;
    dirty = true;
    if (!rafId) {
      rafId = requestAnimationFrame(flush);
    }
  };

  const onPointerLeave = () => {
    dirty = false;
    clearAll();
  };

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerleave', onPointerLeave, { passive: true });
  window.addEventListener('blur', onPointerLeave, { passive: true });

  return () => {
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerleave', onPointerLeave);
    window.removeEventListener('blur', onPointerLeave);
    clearAll();
  };
}
