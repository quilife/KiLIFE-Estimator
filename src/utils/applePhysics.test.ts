import { describe, expect, it } from 'vitest';
import { projectMomentum, rubberband, VelocityTracker } from './applePhysics';

describe('Apple Fluid Interfaces physics helpers', () => {
  it('projects momentum using Apple exponential-decay formula', () => {
    // At v = 1000 px/s, d = 0.998 -> (1000/1000) * 0.998 / 0.002 = 499 px
    expect(projectMomentum(1000, 0.998)).toBeCloseTo(499, 5);
    expect(projectMomentum(0, 0.998)).toBe(0);
    expect(projectMomentum(-500, 0.99)).toBeCloseTo(-49.5, 5);
  });

  it('applies progressive rubber-band resistance that stays bounded by dimension', () => {
    const dim = 260;
    const small = rubberband(-20, dim);
    const medium = rubberband(-120, dim);
    const huge = rubberband(-5000, dim);

    expect(small).toBeLessThan(0);
    expect(Math.abs(small)).toBeLessThan(20);
    expect(Math.abs(medium)).toBeGreaterThan(Math.abs(small));
    // Never exceeds dimension even under extreme pull
    expect(Math.abs(huge)).toBeLessThan(dim);
  });

  it('tracks rolling velocity cleanly across pointer samples', () => {
    const tracker = new VelocityTracker();
    tracker.reset(0, 100);
    tracker.addSample(50, 150);
    tracker.addSample(100, 200);
    // 100px over 100ms = 1000 px/s
    expect(tracker.getVelocity()).toBeCloseTo(1000, 3);
  });
});
