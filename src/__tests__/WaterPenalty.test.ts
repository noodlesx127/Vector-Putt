/**
 * WaterPenalty.test.ts
 *
 * Tests for water-hazard detection and the +1 stroke penalty logic derived
 * from main.ts update().
 *
 * Rules (from main.ts):
 *  - Ball in rect water AND NOT on bridge → +1 stroke, reset to preShot pos
 *  - Ball in polygon water AND NOT on bridge → +1 stroke, reset to preShot pos
 *  - Bridge overrides both rect and poly water (no penalty)
 *  - No penalty when gameState !== 'play'
 *  - Only one penalty per frame (first matching water wins)
 */

import { describe, it, expect } from 'vitest';

// ---------------------------------------------------------------------------
// Pure geometry helpers replicated from main.ts
// ---------------------------------------------------------------------------

interface Rect { x: number; y: number; w: number; h: number }
interface Vec2 { x: number; y: number }

/** Axis-aligned rect point test (matches pointInRect in main.ts). */
function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

/** Ray-casting polygon point test (matches pointInPolygon in main.ts). */
function pointInPolygon(px: number, py: number, pts: number[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 2; i < pts.length; i += 2) {
    const xi = pts[i], yi = pts[i + 1];
    const xj = pts[j], yj = pts[j + 1];
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
    j = i;
  }
  return inside;
}

// ---------------------------------------------------------------------------
// Minimal simulation of one update frame's water-check section
// ---------------------------------------------------------------------------

interface Ball extends Vec2 { moving: boolean }

function runWaterCheck(ball: Ball, opts: {
  gameState: string;
  waters: Rect[];
  watersPoly: Array<{ points: number[] }>;
  bridges: Rect[];
  preShot: Vec2;
}): { ball: Ball; strokesAdded: number } {
  const { gameState, waters, watersPoly, bridges, preShot } = opts;
  let strokesAdded = 0;

  if (gameState !== 'play') return { ball: { ...ball }, strokesAdded };

  // Rect water
  for (const w of waters) {
    if (!pointInRect(ball.x, ball.y, w)) continue;
    let onBridge = false;
    for (const b of bridges) { if (pointInRect(ball.x, ball.y, b)) { onBridge = true; break; } }
    if (onBridge) continue;
    strokesAdded += 1;
    ball = { x: preShot.x, y: preShot.y, moving: false };
    break; // only one rect penalty per frame
  }

  // Poly water (only if ball wasn't already reset by rect water)
  if (strokesAdded === 0 && watersPoly.length > 0) {
    let inPolyWater = false;
    for (const wp of watersPoly) {
      if (!wp.points || wp.points.length < 6) continue;
      if (pointInPolygon(ball.x, ball.y, wp.points)) { inPolyWater = true; break; }
    }
    if (inPolyWater) {
      let onBridge = false;
      for (const b of bridges) { if (pointInRect(ball.x, ball.y, b)) { onBridge = true; break; } }
      if (!onBridge) {
        strokesAdded += 1;
        ball = { x: preShot.x, y: preShot.y, moving: false };
      }
    }
  }

  return { ball, strokesAdded };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const waterRect: Rect = { x: 100, y: 100, w: 200, h: 200 };
const BRIDGE_OVER_WATER: Rect = { x: 150, y: 150, w: 60, h: 60 };
const PRE_SHOT: Vec2 = { x: 50, y: 50 };

/** Simple axis-aligned square polygon (water zone at 300,300 of size 100). */
const WATER_POLY_POINTS = [300, 300, 400, 300, 400, 400, 300, 400];

// ---------------------------------------------------------------------------

describe('WaterPenalty — rect water detection', () => {
  it('ball in water rect → +1 stroke and position reset', () => {
    const ball: Ball = { x: 200, y: 200, moving: true };
    const { ball: after, strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [waterRect],
      watersPoly: [],
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(1);
    expect(after.x).toBe(PRE_SHOT.x);
    expect(after.y).toBe(PRE_SHOT.y);
    expect(after.moving).toBe(false);
  });

  it('ball outside water rect → no penalty', () => {
    const ball: Ball = { x: 50, y: 50, moving: false };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [waterRect],
      watersPoly: [],
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(0);
  });

  it('ball in water but on bridge → no penalty', () => {
    const ball: Ball = { x: 170, y: 170, moving: true };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [waterRect],
      watersPoly: [],
      bridges: [BRIDGE_OVER_WATER],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(0);
  });

  it('no penalty when gameState is not "play"', () => {
    const ball: Ball = { x: 200, y: 200, moving: true };
    for (const state of ['sunk', 'summary', 'menu', 'loading']) {
      const { strokesAdded } = runWaterCheck(ball, {
        gameState: state,
        waters: [waterRect],
        watersPoly: [],
        bridges: [],
        preShot: PRE_SHOT,
      });
      expect(strokesAdded).toBe(0);
    }
  });
});

describe('WaterPenalty — polygon water detection', () => {
  it('ball inside polygon water → +1 stroke and reset', () => {
    const ball: Ball = { x: 350, y: 350, moving: true };
    const { ball: after, strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [],
      watersPoly: [{ points: WATER_POLY_POINTS }],
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(1);
    expect(after.x).toBe(PRE_SHOT.x);
    expect(after.y).toBe(PRE_SHOT.y);
  });

  it('ball outside polygon water → no penalty', () => {
    const ball: Ball = { x: 50, y: 50, moving: false };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [],
      watersPoly: [{ points: WATER_POLY_POINTS }],
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(0);
  });

  it('degenerate poly with fewer than 3 points → no penalty (skipped)', () => {
    const ball: Ball = { x: 350, y: 350, moving: true };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [],
      watersPoly: [{ points: [300, 300, 400, 300] }], // only 2 pts → skip
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(0);
  });

  it('bridge over polygon water suppresses penalty', () => {
    const bridgeOverPoly: Rect = { x: 320, y: 320, w: 60, h: 60 };
    const ball: Ball = { x: 350, y: 350, moving: true };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [],
      watersPoly: [{ points: WATER_POLY_POINTS }],
      bridges: [bridgeOverPoly],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(0);
  });
});

describe('WaterPenalty — one penalty per frame', () => {
  it('overlapping rect and poly water zones → only 1 penalty', () => {
    // ball is inside both a rect and a poly water zone simultaneously
    const overlappingRect: Rect = { x: 300, y: 300, w: 100, h: 100 };
    const ball: Ball = { x: 350, y: 350, moving: true };
    const { strokesAdded } = runWaterCheck(ball, {
      gameState: 'play',
      waters: [overlappingRect],
      watersPoly: [{ points: WATER_POLY_POINTS }],
      bridges: [],
      preShot: PRE_SHOT,
    });
    expect(strokesAdded).toBe(1);
  });
});
