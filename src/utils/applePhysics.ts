/**
 * Apple Fluid Interfaces Physics & Spring Constants
 * Derived from WWDC "Designing Fluid Interfaces" principles:
 * - Critically damped springs (bounce: 0) by default for calm, non-distracting UI motion
 * - Slight bounce reserved strictly for momentum/flick gestures
 * - Exponential-decay momentum projection (Apple's exact project() formula)
 * - Progressive soft-boundary rubber-banding
 */

export const APPLE_SPRING_DEFAULT = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.36,
};

export const APPLE_SPRING_SNAPPY = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.28,
};

export const APPLE_SPRING_DISCLOSURE = {
  type: 'spring' as const,
  bounce: 0,
  duration: 0.32,
};

/** Reserved strictly for momentum-driven gesture releases (sheet flicks, drag snaps) */
export const APPLE_SPRING_MOMENTUM = {
  type: 'spring' as const,
  bounce: 0.16,
  duration: 0.38,
};

export const APPLE_REDUCED_TRANSITION = {
  duration: 0.16,
  ease: 'easeOut' as const,
};

/**
 * Apple's exact momentum projection function (WWDC 2018 Designing Fluid Interfaces).
 * Uses exponential decay rather than kinematic v^2/(2a).
 * @param initialVelocityPxPerSec Release velocity in px/s
 * @param decelerationRate 0.998 for natural iOS scroll feel; 0.99 for snappier sheets
 */
export function projectMomentum(
  initialVelocityPxPerSec: number,
  decelerationRate = 0.998
): number {
  return ((initialVelocityPxPerSec / 1000) * decelerationRate) / (1 - decelerationRate);
}

/**
 * Progressive soft-boundary rubber-banding (Apple UIScrollView damping).
 * The further past a bound the pointer drags, the stronger the resistance.
 */
export function rubberband(
  overshoot: number,
  dimension: number,
  constant = 0.55
): number {
  if (dimension <= 0) return 0;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

interface PointerSample {
  pos: number;
  time: number;
}

/**
 * Tracks a rolling short history of pointer samples to compute clean release velocity (px/s)
 * without noise from single-frame jitter.
 */
export class VelocityTracker {
  private samples: PointerSample[] = [];
  private readonly windowMs = 110;

  reset(initialPos: number, now = performance.now()): void {
    this.samples = [{ pos: initialPos, time: now }];
  }

  addSample(pos: number, now = performance.now()): void {
    this.samples.push({ pos, time: now });
    const cutoff = now - this.windowMs;
    while (this.samples.length > 2 && this.samples[0].time < cutoff) {
      this.samples.shift();
    }
  }

  /** Returns velocity in pixels per second */
  getVelocity(): number {
    if (this.samples.length < 2) return 0;
    const first = this.samples[0];
    const last = this.samples[this.samples.length - 1];
    const dt = (last.time - first.time) / 1000;
    if (dt <= 0.002) return 0;
    return (last.pos - first.pos) / dt;
  }
}
