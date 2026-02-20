/**
 * TerrainFriction.test.ts
 *
 * Tests for terrain-dependent friction multiplier logic derived from main.ts.
 *
 * Rules (from main.ts update()):
 *  - Bridge:  overrides everything → mul = 1.0 (no sand, no slope)
 *  - Sand:    mul = physicsSandMultiplier  (default 6.0, with high-speed skim)
 *  - Sand-skim at high speed: mul interpolates from SAND_MUL → 1.0 as speed
 *    rises from sandSkimStart (150 px/s) to sandSkimFull (400 px/s)
 *  - Grass/bare: mul = 1.0
 */

import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Pure terrain multiplier function — mirrors the logic block in main.ts
// ---------------------------------------------------------------------------

const SAND_SKIM_START = 150;  // px/s  (from main.ts)
const SAND_SKIM_FULL = 400;   // px/s

function terrainFrictionMultiplier(opts: {
  inSand: boolean;
  onBridge: boolean;
  sandMultiplier: number;
  speed: number;
  sandSkimEnabled?: boolean;
}): number {
  const { inSand, onBridge, sandMultiplier, speed, sandSkimEnabled = true } = opts;

  if (onBridge) return 1.0;         // bridge overrides everything
  if (!inSand) return 1.0;          // normal grass

  // Sand friction with optional high-speed skim
  let sandMul = sandMultiplier;
  if (sandSkimEnabled && speed > SAND_SKIM_START) {
    const t = Math.max(0, Math.min(1,
      (speed - SAND_SKIM_START) / Math.max(1, SAND_SKIM_FULL - SAND_SKIM_START)
    ));
    sandMul = 1.0 + (sandMultiplier - 1.0) * (1 - t);
  }
  return sandMul;
}

// ---------------------------------------------------------------------------

describe('TerrainFriction — multiplier lookup', () => {
  const DEFAULT_SAND_MUL = 6.0;

  it('grass returns multiplier 1.0', () => {
    expect(terrainFrictionMultiplier({
      inSand: false, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL, speed: 100
    })).toBe(1.0);
  });

  it('slow ball in sand returns full sand multiplier', () => {
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL, speed: 50
    });
    expect(mul).toBe(DEFAULT_SAND_MUL);
  });

  it('bridge overrides sand (multiplier = 1.0)', () => {
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: true, sandMultiplier: DEFAULT_SAND_MUL, speed: 50
    });
    expect(mul).toBe(1.0);
  });

  it('bridge overrides grass too (multiplier = 1.0)', () => {
    const mul = terrainFrictionMultiplier({
      inSand: false, onBridge: true, sandMultiplier: DEFAULT_SAND_MUL, speed: 200
    });
    expect(mul).toBe(1.0);
  });

  it('sand-skim: speed between sandSkimStart and sandSkimFull gives intermediate multiplier', () => {
    const speed = (SAND_SKIM_START + SAND_SKIM_FULL) / 2; // 275 px/s
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL, speed
    });
    expect(mul).toBeGreaterThan(1.0);
    expect(mul).toBeLessThan(DEFAULT_SAND_MUL);
  });

  it('sand-skim: speed >= sandSkimFull approaches mul of 1.0', () => {
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL, speed: SAND_SKIM_FULL
    });
    expect(mul).toBeCloseTo(1.0, 5);
  });

  it('sand-skim disabled: full sand multiplier even at high speed', () => {
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL,
      speed: SAND_SKIM_FULL + 100, sandSkimEnabled: false
    });
    expect(mul).toBe(DEFAULT_SAND_MUL);
  });

  it('custom sandMultiplier=1 in sand behaves like grass', () => {
    const mul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: 1.0, speed: 50
    });
    expect(mul).toBe(1.0);
  });

  it('sandMultiplier=10 gives stronger damping than default', () => {
    const defaultMul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: DEFAULT_SAND_MUL, speed: 50
    });
    const heavyMul = terrainFrictionMultiplier({
      inSand: true, onBridge: false, sandMultiplier: 10.0, speed: 50
    });
    expect(heavyMul).toBeGreaterThan(defaultMul);
  });
});
