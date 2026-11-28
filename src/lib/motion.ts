/**
 * Motion easing curves, written as polynomials.
 *
 * Each curve maps progress t in [0, 1] to eased progress, starting at 0 and ending at 1 with no
 * overshoot, so nothing ever bounces. They are sampled into CSS `linear()` timing functions and
 * published as custom properties (--ease-out, --ease-smooth, --ease-soft) that index.css uses.
 * Browsers without `linear()` keep the cubic-bezier fallbacks declared in index.css.
 */

/** Smoothstep: 3t^2 - 2t^3. Zero slope at both ends. */
export const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Smootherstep: 6t^5 - 15t^4 + 10t^3. Zero slope and curvature at both ends, a gentler start and stop. */
export const smootherstep = (t: number) => t * t * t * (t * (6 * t - 15) + 10);

/** Cubic ease-out: 1 - (1 - t)^3. Moves first, settles slowly. Used for things arriving on screen. */
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

/** Samples an easing polynomial into a CSS `linear()` timing function. */
export function toLinearEasing(fn: (t: number) => number, samples = 32): string {
  const points: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const y = fn(i / samples);
    points.push(String(Math.round(y * 10000) / 10000));
  }
  return `linear(${points.join(', ')})`;
}

/** Publishes the polynomial easings as CSS custom properties, where the browser supports them. */
export function installMotionEasings(): void {
  if (typeof CSS === 'undefined' || !CSS.supports?.('transition-timing-function', 'linear(0, 1)')) return;
  const root = document.documentElement.style;
  root.setProperty('--ease-out', toLinearEasing(easeOutCubic));
  root.setProperty('--ease-smooth', toLinearEasing(smoothstep));
  root.setProperty('--ease-soft', toLinearEasing(smootherstep));
}

/**
 * Fades each page section up a little the first time it scrolls into view.
 * Only sections present when called are touched, so content that loads later is never hidden.
 * Returns a cleanup function.
 */
export function revealOnScroll(root: ParentNode = document): () => void {
  // With reduce-motion on, index.css turns this into a plain fade (no movement).
  if (typeof IntersectionObserver === 'undefined') return () => {};

  const targets = Array.from(root.querySelectorAll<HTMLElement>('main section'));
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        observer.unobserve(el);
        el.classList.add('reveal-in');
        // Once it has arrived, drop the helper classes so nothing is left transformed.
        const done = () => el.classList.remove('reveal-pending', 'reveal-in');
        el.addEventListener('transitionend', done, { once: true });
        window.setTimeout(done, 1200);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0 },
  );

  for (const el of targets) {
    el.classList.add('reveal-pending');
    observer.observe(el);
  }

  return () => {
    observer.disconnect();
    for (const el of targets) el.classList.remove('reveal-pending', 'reveal-in');
  };
}
