/**
 * Physics.test.ts
 *
 * Tests for the core physics formulas used in main.ts:
 *  - Exponential friction damping: velocity *= exp(-k * dt)
 *  - Sand multiplier increases effective friction coefficient
 *  - dt clamping prevents tunnelling on large timesteps
 *  - Deterministic angle: launch direction is preserved under friction
 *  - Anti-tunnelling: a clamped dt keeps displacement finite
 */

import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Replicate the pure math extracted from main.ts update() so we can unit-test
// it without pulling in the DOM-heavy module.
// ---------------------------------------------------------------------------

/** Exponential friction step (identical formula to main.ts). */
function applyFriction(vx: number, vy: number, frictionK: number, dt: number): { vx: number; vy: number } {
  const friction = Math.exp(-frictionK * dt);
  return { vx: vx * friction, vy: vy * friction };
}

/**
 * Sand multiplier: same as main.ts sand-skim logic when speed <= sandSkimStart
 * (i.e., full sand effect, no skimming reduction).
 */
function applyFrictionInSand(
  vx: number,
  vy: number,
  frictionK: number,
  sandMultiplier: number,
  dt: number
): { vx: number; vy: number } {
  const friction = Math.exp(-frictionK * sandMultiplier * dt);
  return { vx: vx * friction, vy: vy * friction };
}

/** Clamp dt to prevent runaway step sizes (mirrors the guard added in wave-2b). */
function clampDt(dt: number, maxDt = 1 / 30): number {
  return Math.min(dt, maxDt);
}

/** Ball displacement for one step. */
function stepPosition(
  x: number,
  y: number,
  vx: number,
  vy: number,
  dt: number
): { x: number; y: number } {
  return { x: x + vx * dt, y: y + vy * dt };
}

// ---------------------------------------------------------------------------

describe('Physics — exponential friction', () => {
  const K = 1.2;   // default frictionK from main.ts
  const DT = 1 / 60; // 60 fps frame

  it('reduces speed each frame', () => {
    const { vx, vy } = applyFriction(100, 0, K, DT);
    expect(vx).toBeLessThan(100);
    expect(vx).toBeGreaterThan(0);
  });

  it('preserves the launch angle (ratio vx/vy stays constant)', () => {
    const angle = Math.PI / 4; // 45°
    const speed = 200;
    const vx0 = Math.cos(angle) * speed;
    const vy0 = Math.sin(angle) * speed;

    const after = applyFriction(vx0, vy0, K, DT);
    // After friction the ratio should be identical (symmetric damping)
    expect(after.vx / after.vy).toBeCloseTo(vx0 / vy0, 10);
  });

  it('approaches zero after many frames', () => {
    let vx = 300;
    let vy = 300;
    // K=1.2, DT=1/60: exp(-1.2*700/60) ≈ 8.3e-7; initial speed ≈ 424 → final ≈ 3.5e-4 < 0.001
    for (let i = 0; i < 700; i++) {
      ({ vx, vy } = applyFriction(vx, vy, K, DT));
    }
    expect(Math.hypot(vx, vy)).toBeLessThan(0.001);
  });

  it('k=0 means no friction (velocity unchanged)', () => {
    const { vx } = applyFriction(100, 0, 0, DT);
    expect(vx).toBeCloseTo(100, 10);
  });

  it('speed after one frame matches the analytical formula', () => {
    const vx0 = 150;
    const expected = vx0 * Math.exp(-K * DT);
    const { vx } = applyFriction(vx0, 0, K, DT);
    expect(vx).toBeCloseTo(expected, 10);
  });
});

describe('Physics — sand multiplier', () => {
  const K = 1.2;
  const SAND = 6.0;
  const DT = 1 / 60;

  it('sand slows the ball more than grass', () => {
    const grassResult = applyFriction(100, 0, K, DT);
    const sandResult = applyFrictionInSand(100, 0, K, SAND, DT);
    expect(sandResult.vx).toBeLessThan(grassResult.vx);
  });

  it('sandMultiplier=1 matches grass friction exactly', () => {
    const grass = applyFriction(100, 0, K, DT);
    const sand = applyFrictionInSand(100, 0, K, 1.0, DT);
    expect(sand.vx).toBeCloseTo(grass.vx, 10);
  });

  it('higher sandMultiplier → stronger damping', () => {
    const mid = applyFrictionInSand(100, 0, K, 3.0, DT);
    const full = applyFrictionInSand(100, 0, K, SAND, DT);
    expect(full.vx).toBeLessThan(mid.vx);
  });
});

describe('Physics — dt clamping (anti-tunnelling)', () => {
  it('clamps large dt to maxDt', () => {
    expect(clampDt(1)).toBe(1 / 30);
    expect(clampDt(0.5)).toBe(1 / 30);
  });

  it('does not alter small dt values', () => {
    const small = 1 / 120;
    expect(clampDt(small)).toBe(small);
  });

  it('a 1s raw dt is clamped to ≤1/30 s', () => {
    const clamped = clampDt(1);
    // displacement with clamped dt is much smaller than with raw dt
    const { x: xClamped } = stepPosition(0, 0, 500, 0, clamped);
    const { x: xRaw } = stepPosition(0, 0, 500, 0, 1);
    expect(xClamped).toBeLessThan(xRaw);
    expect(xClamped).toBeCloseTo(500 * (1 / 30), 5);
  });
});

describe('Physics — position step', () => {
  it('moves ball by vx*dt and vy*dt', () => {
    const { x, y } = stepPosition(10, 20, 100, -50, 1 / 60);
    expect(x).toBeCloseTo(10 + 100 / 60, 8);
    expect(y).toBeCloseTo(20 - 50 / 60, 8);
  });

  it('zero velocity → no movement', () => {
    const { x, y } = stepPosition(5, 7, 0, 0, 1 / 60);
    expect(x).toBe(5);
    expect(y).toBe(7);
  });
});
