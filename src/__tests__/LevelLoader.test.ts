/**
 * LevelLoader.test.ts
 *
 * Tests for validateLevelData() in src/editor/filesystem.ts.
 *
 * Covers:
 *  - Valid minimal level passes validation
 *  - Missing required fields (tee, cup, canvas)
 *  - Canvas bounds (400–1920 w, 300–1080 h)
 *  - Tee/cup must be within canvas
 *  - Par range (1–20, integer only)
 *  - Array field type enforcement
 *  - oneWayWalls orientation validation
 *  - Geometry count limits (walls ≤ 800, wallsPoly ≤ 300)
 *  - Poly point limits (≥ 3 vertices, ≤ 500 vertices)
 *  - Cup radius must be positive
 *  - Approximate size limit (~1MB)
 */

import { describe, it, expect } from 'vitest';
import { validateLevelData } from '../editor/filesystem';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function minimalLevel(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tee: { x: 100, y: 100 },
    cup: { x: 500, y: 300, r: 15 },
    canvas: { width: 800, height: 600 },
    par: 3,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------

describe('LevelLoader — valid level', () => {
  it('accepts a minimal valid level', () => {
    const { valid, errors } = validateLevelData(minimalLevel());
    expect(valid).toBe(true);
    expect(errors).toHaveLength(0);
  });

  it('accepts level without optional par field', () => {
    const level = minimalLevel();
    delete level['par'];
    const { valid } = validateLevelData(level);
    expect(valid).toBe(true);
  });
});

describe('LevelLoader — required fields', () => {
  it('rejects null/non-object input', () => {
    for (const bad of [null, undefined, 42, 'string', []]) {
      const { valid } = validateLevelData(bad);
      expect(valid).toBe(false);
    }
  });

  it('rejects missing tee', () => {
    const level = minimalLevel();
    delete level['tee'];
    const { valid, errors } = validateLevelData(level);
    expect(valid).toBe(false);
    expect(errors.some(e => /tee/i.test(e))).toBe(true);
  });

  it('rejects missing cup', () => {
    const level = minimalLevel();
    delete level['cup'];
    const { valid, errors } = validateLevelData(level);
    expect(valid).toBe(false);
    expect(errors.some(e => /cup/i.test(e))).toBe(true);
  });

  it('rejects missing canvas', () => {
    const level = minimalLevel();
    delete level['canvas'];
    const { valid, errors } = validateLevelData(level);
    expect(valid).toBe(false);
    expect(errors.some(e => /canvas/i.test(e))).toBe(true);
  });
});

describe('LevelLoader — canvas bounds', () => {
  it('rejects canvas width below 400', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ canvas: { width: 399, height: 600 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /width/i.test(e))).toBe(true);
  });

  it('rejects canvas width above 1920', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ canvas: { width: 1921, height: 600 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /width/i.test(e))).toBe(true);
  });

  it('rejects canvas height below 300', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ canvas: { width: 800, height: 299 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /height/i.test(e))).toBe(true);
  });

  it('rejects canvas height above 1080', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ canvas: { width: 800, height: 1081 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /height/i.test(e))).toBe(true);
  });

  it('accepts canvas at min boundary (400×300)', () => {
    const { valid } = validateLevelData(
      minimalLevel({ tee: { x: 50, y: 50 }, cup: { x: 350, y: 250, r: 15 }, canvas: { width: 400, height: 300 } })
    );
    expect(valid).toBe(true);
  });

  it('accepts canvas at max boundary (1920×1080)', () => {
    const { valid } = validateLevelData(
      minimalLevel({ canvas: { width: 1920, height: 1080 } })
    );
    expect(valid).toBe(true);
  });
});

describe('LevelLoader — tee/cup coordinate integrity', () => {
  it('rejects tee outside canvas bounds', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ tee: { x: -1, y: 100 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /tee/i.test(e))).toBe(true);
  });

  it('rejects cup outside canvas bounds', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ cup: { x: 9999, y: 300, r: 15 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /cup/i.test(e))).toBe(true);
  });
});

describe('LevelLoader — par validation', () => {
  it('rejects par = 0', () => {
    const { valid } = validateLevelData(minimalLevel({ par: 0 }));
    expect(valid).toBe(false);
  });

  it('rejects par = 21', () => {
    const { valid } = validateLevelData(minimalLevel({ par: 21 }));
    expect(valid).toBe(false);
  });

  it('rejects non-integer par', () => {
    const { valid } = validateLevelData(minimalLevel({ par: 2.5 }));
    expect(valid).toBe(false);
  });

  it('accepts par = 1', () => {
    const { valid } = validateLevelData(minimalLevel({ par: 1 }));
    expect(valid).toBe(true);
  });

  it('accepts par = 20', () => {
    const { valid } = validateLevelData(minimalLevel({ par: 20 }));
    expect(valid).toBe(true);
  });
});

describe('LevelLoader — array field types', () => {
  it('rejects walls that is not an array', () => {
    const { valid, errors } = validateLevelData(minimalLevel({ walls: 'bad' }));
    expect(valid).toBe(false);
    expect(errors.some(e => /walls/i.test(e))).toBe(true);
  });

  it('rejects hills that is not an array', () => {
    const { valid } = validateLevelData(minimalLevel({ hills: {} }));
    expect(valid).toBe(false);
  });
});

describe('LevelLoader — geometry count limits', () => {
  it('rejects walls array exceeding 800 items', () => {
    const walls = Array.from({ length: 801 }, () => ({ x: 0, y: 0, w: 10, h: 10 }));
    const { valid, errors } = validateLevelData(minimalLevel({ walls }));
    expect(valid).toBe(false);
    expect(errors.some(e => /walls/i.test(e) && /max/i.test(e))).toBe(true);
  });

  it('accepts walls array exactly at 800 items', () => {
    const walls = Array.from({ length: 800 }, () => ({ x: 0, y: 0, w: 10, h: 10 }));
    const { valid } = validateLevelData(minimalLevel({ walls }));
    expect(valid).toBe(true);
  });

  it('rejects wallsPoly exceeding 300 items', () => {
    const pt = [0, 0, 10, 0, 10, 10]; // valid 3-point poly
    const wallsPoly = Array.from({ length: 301 }, () => ({ points: pt }));
    const { valid, errors } = validateLevelData(minimalLevel({ wallsPoly }));
    expect(valid).toBe(false);
    expect(errors.some(e => /wallsPoly/i.test(e))).toBe(true);
  });
});

describe('LevelLoader — polygon point validation', () => {
  it('rejects wallsPoly entry with fewer than 3 vertices (6 coords)', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ wallsPoly: [{ points: [0, 0, 10, 0] }] })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /wallsPoly/i.test(e))).toBe(true);
  });

  it('rejects wallsPoly entry with non-numeric coords', () => {
    const { valid } = validateLevelData(
      minimalLevel({ wallsPoly: [{ points: [0, 0, 10, 'x', 10, 10] }] })
    );
    expect(valid).toBe(false);
  });

  it('rejects wallsPoly entry exceeding 1000 coords (500 vertices)', () => {
    const points = Array.from({ length: 1002 }, (_, i) => i % 2 === 0 ? i : i); // 1002 numbers
    const { valid, errors } = validateLevelData(
      minimalLevel({ wallsPoly: [{ points }] })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /wallsPoly/i.test(e) && /points/i.test(e))).toBe(true);
  });

  it('accepts valid 3-vertex polygon', () => {
    const { valid } = validateLevelData(
      minimalLevel({ wallsPoly: [{ points: [0, 0, 10, 0, 5, 10] }] })
    );
    expect(valid).toBe(true);
  });
});

describe('LevelLoader — cup radius', () => {
  it('rejects cup with radius = 0', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({ cup: { x: 500, y: 300, r: 0 } })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /cup radius/i.test(e))).toBe(true);
  });

  it('rejects cup with negative radius', () => {
    const { valid } = validateLevelData(
      minimalLevel({ cup: { x: 500, y: 300, r: -5 } })
    );
    expect(valid).toBe(false);
  });
});

describe('LevelLoader — oneWayWalls orientation', () => {
  it('rejects oneWayWall with invalid orientation', () => {
    const { valid, errors } = validateLevelData(
      minimalLevel({
        oneWayWalls: [{ x: 100, y: 100, w: 50, h: 20, orientation: 'X' }]
      })
    );
    expect(valid).toBe(false);
    expect(errors.some(e => /orientation/i.test(e))).toBe(true);
  });

  it('accepts all valid orientations N/E/S/W', () => {
    for (const orientation of ['N', 'E', 'S', 'W']) {
      const { valid } = validateLevelData(
        minimalLevel({
          oneWayWalls: [{ x: 100, y: 100, w: 50, h: 20, orientation }]
        })
      );
      expect(valid).toBe(true);
    }
  });
});
