// PhysicsEngine.ts — Extracted from main.ts (P1 Phase 2)
// Pure physics helpers and the game-tick update() function.
// All mutable game state is accessed via injected deps (initPhysics).

import type { Wall, Rect, Poly, OneWayOrientation, OneWayWall, Circle, Slope } from './types.js';

// --- Module-level state (private to physics, previously in main.ts) ---
let lastBounceSfxMs = 0;
let hillJamFrames = 0;
let hillJamPosFrames = 0;
let jamLastX = 0, jamLastY = 0;

// Ball shape (mutable object ref)
type BallState = { x: number; y: number; vx: number; vy: number; moving: boolean; r: number };

// --- Dependencies injected via initPhysics() ---
export interface PhysicsDeps {
  // Mutable game objects (passed by ref — mutation is visible to caller)
  getBall: () => BallState;
  getHole: () => { x: number; y: number; r: number };
  // Level geometry (read-only arrays)
  getWalls: () => Wall[];
  getOneWayWalls: () => OneWayWall[];
  getPolyWalls: () => Poly[];
  getPosts: () => Circle[];
  getBridges: () => Rect[];
  getSands: () => Rect[];
  getSandsPoly: () => Poly[];
  getWaters: () => Rect[];
  getWatersPoly: () => Poly[];
  getHills: () => Slope[];
  // Physics constants (read at call time so admin can change them live)
  getRestitution: () => number;
  getPhysicsFrictionK: () => number;
  getPhysicsSandMultiplier: () => number;
  getPhysicsSlopeAccel: () => number;
  getSandSkimEnabled: () => boolean;
  getSandSkimStart: () => number;
  getSandSkimFull: () => number;
  getStopSpeed: () => number;
  getWIDTH: () => number;
  getHEIGHT: () => number;
  // Game state flags
  isPaused: () => boolean;
  getGameState: () => string;
  setGameState: (s: string) => void;
  // Score/session state
  getStrokes: () => number;
  setStrokes: (n: number) => void;
  getPreShot: () => { x: number; y: number };
  getSplashes: () => Array<{ x: number; y: number; age: number }>;
  getCourseInfo: () => { index: number; total: number };
  getCourseScores: () => number[];
  getCurrentLevelIndex: () => number;
  getLevelPaths: () => string[];
  isHoleRecorded: () => boolean;
  setHoleRecorded: (v: boolean) => void;
  getSummaryTimer: () => number | null;
  setSummaryTimer: (v: number | null) => void;
  // Callbacks / services
  playBounce: (intensity: number) => void;
  playSplash: () => void;
  playSink: () => void;
  recordScore: (path: string, strokes: number) => void;
  oneWayBlocksCollision: (hit: { nx: number; ny: number }, wall: OneWayWall) => boolean;
  isDevBuild: () => boolean;
}

let _deps: PhysicsDeps | null = null;

/** Inject runtime dependencies. Call once at startup, after all globals are initialized. */
export function initPhysics(deps: PhysicsDeps): void {
  _deps = deps;
}

// --- Pure helper functions (no deps required) ---

export function circleRectResolve(
  bx: number,
  by: number,
  br: number,
  rect: Wall
): { nx: number; ny: number; depth: number } | null {
  // Closest point on rect to circle center
  const cx = Math.max(rect.x, Math.min(bx, rect.x + rect.w));
  const cy = Math.max(rect.y, Math.min(by, rect.y + rect.h));
  const dx = bx - cx;
  const dy = by - cy;
  const dist2 = dx * dx + dy * dy;
  if (dist2 >= br * br) return null;
  // Penetration depth along minimal axis (treat AABB sides)
  // Determine which side is hit by comparing penetration distances
  const leftPen = (bx + br) - rect.x;
  const rightPen = (rect.x + rect.w) - (bx - br);
  const topPen = (by + br) - rect.y;
  const botPen = (rect.y + rect.h) - (by - br);
  const minPen = Math.min(leftPen, rightPen, topPen, botPen);
  if (minPen === leftPen) return { nx: -1, ny: 0, depth: leftPen };
  if (minPen === rightPen) return { nx: 1, ny: 0, depth: rightPen };
  if (minPen === topPen) return { nx: 0, ny: -1, depth: topPen };
  return { nx: 0, ny: 1, depth: botPen };
}

export function pointInRect(px: number, py: number, r: Rect): boolean {
  return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h;
}

export function pointInPolygon(px: number, py: number, pts: number[]): boolean {
  // Ray-casting algorithm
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

export function circleCircleResolve(
  bx: number,
  by: number,
  br: number,
  cx: number,
  cy: number,
  cr: number
): { nx: number; ny: number; depth: number } | null {
  const dx = bx - cx;
  const dy = by - cy;
  const dist2 = dx * dx + dy * dy;
  const rsum = br + cr;
  if (dist2 >= rsum * rsum) return null;
  const dist = Math.max(0.0001, Math.sqrt(dist2));
  const nx = dx / dist;
  const ny = dy / dist;
  const depth = rsum - dist;
  return { nx, ny, depth };
}

export function circleSegmentResolve(
  bx: number,
  by: number,
  br: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { nx: number; ny: number; depth: number } | null {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = bx - x1;
  const wy = by - y1;
  const len2 = vx * vx + vy * vy || 0.0001;
  let t = (wx * vx + wy * vy) / len2;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const cx = x1 + t * vx;
  const cy = y1 + t * vy;
  const dx = bx - cx;
  const dy = by - cy;
  const dist2 = dx * dx + dy * dy;
  if (dist2 >= br * br) return null;
  const dist = Math.max(0.0001, Math.sqrt(dist2));
  const nx = dx / dist;
  const ny = dy / dist;
  const depth = br - dist;
  return { nx, ny, depth };
}

// --- Game tick update (uses _deps) ---

export function update(dt: number): void {
  const d = _deps!;
  const ball = d.getBall();
  const paused = d.isPaused();
  const gameState = d.getGameState();
  const restitution = d.getRestitution();
  const physicsFrictionK = d.getPhysicsFrictionK();
  const physicsSandMultiplier = d.getPhysicsSandMultiplier();
  const physicsSlopeAccel = d.getPhysicsSlopeAccel();
  const sandSkimEnabled = d.getSandSkimEnabled();
  const sandSkimStart = d.getSandSkimStart();
  const sandSkimFull = d.getSandSkimFull();
  const stopSpeed = d.getStopSpeed();
  const WIDTH = d.getWIDTH();
  const HEIGHT = d.getHEIGHT();
  const walls = d.getWalls();
  const oneWayWalls = d.getOneWayWalls();
  const polyWalls = d.getPolyWalls();
  const posts = d.getPosts();
  const bridges = d.getBridges();
  const sands = d.getSands();
  const sandsPoly = d.getSandsPoly();
  const waters = d.getWaters();
  const watersPoly = d.getWatersPoly();
  const hills = d.getHills();
  const hole = d.getHole();

  if (paused) return; // freeze simulation
  if (ball.moving && gameState === 'play') {
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    // Determine if we're on a bridge (overrides underlying terrain effects)
    let onBridge = false;
    for (const b of bridges) { if (pointInRect(ball.x, ball.y, b)) { onBridge = true; break; } }

    // friction (boosted in sand unless on a bridge)
    let inSand = false;
    if (!onBridge) {
      for (const s of sands) { if (pointInRect(ball.x, ball.y, s)) { inSand = true; break; } }
      if (!inSand && sandsPoly.length > 0) {
        for (const sp of sandsPoly) { if (pointInPolygon(ball.x, ball.y, sp.points)) { inSand = true; break; } }
      }
    }
    // Velocity-dependent sand skimming: reduce sand effect at high speeds
    let mul = 1.0;
    if (inSand && !onBridge) {
      let sandMul = physicsSandMultiplier;
      const speedNow = Math.hypot(ball.vx, ball.vy);
      if (sandSkimEnabled && speedNow > sandSkimStart) {
        const t = Math.max(0, Math.min(1, (speedNow - sandSkimStart) / Math.max(1, (sandSkimFull - sandSkimStart))));
        // Interpolate from full sand multiplier at low speed to ~1x at high speed
        sandMul = 1.0 + (physicsSandMultiplier - 1.0) * (1 - t);
      }
      mul = sandMul;
    }
    const k = physicsFrictionK * mul;
    const friction = Math.exp(-k * dt);
    ball.vx *= friction;
    ball.vy *= friction;

    // Hills (slopes): apply directional acceleration inside hill zones
    let slopeAx = 0, slopeAy = 0; // track for stop-condition
    let inSlopeZone = false;
    if (hills.length > 0) {
      for (const h of hills) {
        if (!pointInRect(ball.x, ball.y, h)) continue;
        const s = (h.strength ?? 1) * physicsSlopeAccel;
        const dirStr = h.dir;
        const dirX = (dirStr.includes('E') ? 1 : 0) + (dirStr.includes('W') ? -1 : 0);
        const dirY = (dirStr.includes('S') ? 1 : 0) + (dirStr.includes('N') ? -1 : 0);
        if (dirX === 0 && dirY === 0) continue;
        inSlopeZone = true;
        // Normalize diagonal so total accel magnitude stays consistent
        const inv = (dirX !== 0 && dirY !== 0) ? Math.SQRT1_2 : 1;
        // Constant downhill acceleration so it accelerates with slope and resists uphill
        slopeAx += dirX * s * inv;
        slopeAy += dirY * s * inv;
      }
      // Defer applying slope acceleration until after collision resolution
    }

    // Collide with walls (axis-aligned)
    let collidedThisFrame = false; // detect corner jamming
    let lastCollisionNx = 0, lastCollisionNy = 0; // track the last collision normal
    for (const w of walls) {
      const hit = circleRectResolve(ball.x, ball.y, ball.r, w);
      if (hit) {
        collidedThisFrame = true;
        lastCollisionNx = hit.nx; lastCollisionNy = hit.ny;
        ball.x += hit.nx * hit.depth;
        ball.y += hit.ny * hit.depth;
        const vn = ball.vx * hit.nx + ball.vy * hit.ny;
        ball.vx -= (1 + restitution) * vn * hit.nx;
        ball.vy -= (1 + restitution) * vn * hit.ny;
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (now - lastBounceSfxMs > 80 && Math.abs(vn) > 50) {
          lastBounceSfxMs = now;
          d.playBounce(Math.min(1, Math.abs(vn) / 400));
        }
      }
    }
    for (const gate of oneWayWalls) {
      const hit = circleRectResolve(ball.x, ball.y, ball.r, gate);
      if (hit) {
        if (!d.oneWayBlocksCollision(hit, gate)) {
          continue;
        }
        collidedThisFrame = true;
        lastCollisionNx = hit.nx; lastCollisionNy = hit.ny;
        ball.x += hit.nx * hit.depth;
        ball.y += hit.ny * hit.depth;
        const vn = ball.vx * hit.nx + ball.vy * hit.ny;
        ball.vx -= (1 + restitution) * vn * hit.nx;
        ball.vy -= (1 + restitution) * vn * hit.ny;
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
        if (now - lastBounceSfxMs > 80 && Math.abs(vn) > 50) {
          lastBounceSfxMs = now;
          d.playBounce(Math.min(1, Math.abs(vn) / 400));
        }
      }
    }

    // Collide with round posts
    for (const p of posts) {
      const hit = circleCircleResolve(ball.x, ball.y, ball.r, p.x, p.y, p.r);
      if (hit) {
        collidedThisFrame = true;
        lastCollisionNx = hit.nx; lastCollisionNy = hit.ny;
        ball.x += hit.nx * hit.depth;
        ball.y += hit.ny * hit.depth;
        const vn = ball.vx * hit.nx + ball.vy * hit.ny;
        ball.vx -= (1 + restitution) * vn * hit.nx;
        ball.vy -= (1 + restitution) * vn * hit.ny;
      }
    }

    // Collide with polygon walls (treat each edge as a segment)
    for (const poly of polyWalls) {
      const pts = poly.points;
      if (!pts || pts.length < 4) continue;
      for (let i = 0; i < pts.length; i += 2) {
        const j = (i + 2) % pts.length;
        const x1 = pts[i];
        const y1 = pts[i + 1];
        const x2 = pts[j];
        const y2 = pts[j + 1];
        const hit = circleSegmentResolve(ball.x, ball.y, ball.r, x1, y1, x2, y2);
        if (hit) {
          collidedThisFrame = true;
          lastCollisionNx = hit.nx; lastCollisionNy = hit.ny;
          ball.x += hit.nx * hit.depth;
          ball.y += hit.ny * hit.depth;
          const vn = ball.vx * hit.nx + ball.vy * hit.ny;
          ball.vx -= (1 + restitution) * vn * hit.nx;
          ball.vy -= (1 + restitution) * vn * hit.ny;
          const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
          if (now - lastBounceSfxMs > 80 && Math.abs(vn) > 50) {
            lastBounceSfxMs = now;
            d.playBounce(Math.min(1, Math.abs(vn) / 400));
          }
        }
      }
    }

    // Fallback canvas bounds (if no outer walls present)
    if (ball.x - ball.r < 0) { ball.x = ball.r; ball.vx *= -restitution; }
    if (ball.x + ball.r > WIDTH) { ball.x = WIDTH - ball.r; ball.vx *= -restitution; }
    if (ball.y - ball.r < 0) { ball.y = ball.r; ball.vy *= -restitution; }
    if (ball.y + ball.r > HEIGHT) { ball.y = HEIGHT - ball.r; ball.vy *= -restitution; }

    // Note: no extra global damping here; handled above (with sand boost)

    const speed = Math.hypot(ball.vx, ball.vy);
    const disp = Math.hypot(ball.vx * dt, ball.vy * dt);
    // Only allow stop when BOTH are small. Normally disallow stopping on hills,
    // but permit it if we collided this frame (corner jam near walls/posts).
    const hasSlopeAccel = inSlopeZone && (Math.hypot(slopeAx, slopeAy) > 1e-3);
    const allowStopDueToCorner = collidedThisFrame; // unblock endless jitter in concave corners
    // Detect jam case: slope acceleration pushing into the obstacle normal repeatedly
    const slopeMag = Math.hypot(slopeAx, slopeAy);
    // Jam when hill acceleration is pushing INTO the obstacle (opposes the surface normal)
    const pushingIntoObstacle = hasSlopeAccel && collidedThisFrame && ((slopeAx * lastCollisionNx + slopeAy * lastCollisionNy) < 0);

    // Debug logging for jam detection
    if (d.isDevBuild() && hasSlopeAccel && collidedThisFrame && speed > 10) {
      const dotProduct = slopeAx * lastCollisionNx + slopeAy * lastCollisionNy;
      if (d.isDevBuild()) { console.log(`Hill collision: speed=${speed.toFixed(1)}, slopeMag=${slopeMag.toFixed(1)}, dot=${dotProduct.toFixed(2)}, jamFrames=${hillJamFrames}`); }
    }

    // Position-based jam detection: colliding on a slope without making positional progress
    const moveDist = Math.hypot(ball.x - jamLastX, ball.y - jamLastY);
    if (inSlopeZone && collidedThisFrame) {
      if (moveDist < 1.2) {
        hillJamPosFrames = Math.min(60, hillJamPosFrames + 1);
      } else {
        hillJamPosFrames = 0;
      }
      jamLastX = ball.x; jamLastY = ball.y;
    } else {
      hillJamPosFrames = 0;
      jamLastX = ball.x; jamLastY = ball.y;
    }
    if (hillJamPosFrames >= 6) {
      // Nudge out of obstacle and heavily damp to break the bounce loop
      ball.x += lastCollisionNx * 2;
      ball.y += lastCollisionNy * 2;
      const vnJam = ball.vx * lastCollisionNx + ball.vy * lastCollisionNy;
      ball.vx -= vnJam * lastCollisionNx;
      ball.vy -= vnJam * lastCollisionNy;
      ball.vx *= 0.2;
      ball.vy *= 0.2;
      if (d.isDevBuild()) { console.log(`Pos-jam resolved: frames=${hillJamPosFrames}, move=${moveDist.toFixed(2)}`); }
      if (Math.hypot(ball.vx, ball.vy) < stopSpeed * 6) {
        ball.vx = 0; ball.vy = 0; ball.moving = false;
        hillJamPosFrames = 0; hillJamFrames = 0;
        return;
      } else {
        hillJamPosFrames = 0;
      }
    }

    if (pushingIntoObstacle) {
      hillJamFrames = Math.min(60, hillJamFrames + 1);
      // Much more aggressive damping while jammed
      if (speed < stopSpeed * 5) {
        ball.vx *= 0.3;
        ball.vy *= 0.3;
      }
      // Remove any residual velocity into the obstacle normal at higher speeds
      if (speed < stopSpeed * 6) {
        const vn = ball.vx * lastCollisionNx + ball.vy * lastCollisionNy;
        if (vn > 0) {
          ball.vx -= vn * lastCollisionNx;
          ball.vy -= vn * lastCollisionNy;
        }
      }
      // Emergency stop for persistent jams
      if (hillJamFrames >= 3 && speed < stopSpeed * 8) {
        if (d.isDevBuild()) { console.log(`Emergency stop: jamFrames=${hillJamFrames}, speed=${speed.toFixed(1)}`); }
        ball.vx = 0; ball.vy = 0; ball.moving = false;
        hillJamFrames = 0;
        return;
      }
    } else {
      hillJamFrames = Math.max(0, hillJamFrames - 1); // decay slowly instead of instant reset
    }

    // After resolving collisions, apply slope acceleration but do not push into the obstacle
    if (inSlopeZone) {
      let ax = slopeAx, ay = slopeAy;
      if (collidedThisFrame) {
        const dotInto = ax * lastCollisionNx + ay * lastCollisionNy;
        if (dotInto < 0) {
          // Remove the inward normal component so we only keep tangential/outward accel
          ax -= dotInto * lastCollisionNx;
          ay -= dotInto * lastCollisionNy;
        }
      }
      ball.vx += ax * dt;
      ball.vy += ay * dt;
    }
    // Add a touch of extra damping when colliding at very low speeds to kill jitter
    if (collidedThisFrame && speed < stopSpeed * 1.2) {
      ball.vx *= 0.6;
      ball.vy *= 0.6;
    }
    if (
      ((!hasSlopeAccel || allowStopDueToCorner) && (speed < stopSpeed && disp < 0.25)) ||
      // Anti-jam: if hill keeps pushing into obstacle briefly and speed is moderate, stop
      (pushingIntoObstacle && hillJamFrames >= 2 && speed < stopSpeed * 6)
    ) {
      ball.vx = 0; ball.vy = 0; ball.moving = false;
      hillJamFrames = 0;
    }
  }

  // Water OOB: only while playing; bridges override water
  if (gameState === 'play') {
    // Rect water check
    for (const w of waters) {
      if (!pointInRect(ball.x, ball.y, w)) continue;
      let onBridge = false;
      for (const b of bridges) { if (pointInRect(ball.x, ball.y, b)) { onBridge = true; break; } }
      if (onBridge) continue;
      d.setStrokes(d.getStrokes() + 1);
      d.getSplashes().push({ x: ball.x, y: ball.y, age: 0 });
      const preShot = d.getPreShot();
      ball.x = preShot.x; ball.y = preShot.y; ball.vx = 0; ball.vy = 0; ball.moving = false;
      d.playSplash();
      break;
    }
    // Polygon water check
    if (watersPoly.length > 0) {
      let inPolyWater = false;
      for (const wp of watersPoly) {
        if (!wp.points || wp.points.length < 6) continue;
        if (pointInPolygon(ball.x, ball.y, wp.points)) { inPolyWater = true; break; }
      }
      if (inPolyWater) {
        let onBridge = false;
        for (const b of bridges) { if (pointInRect(ball.x, ball.y, b)) { onBridge = true; break; } }
        if (!onBridge) {
          d.setStrokes(d.getStrokes() + 1);
          d.getSplashes().push({ x: ball.x, y: ball.y, age: 0 });
          const preShot = d.getPreShot();
          ball.x = preShot.x; ball.y = preShot.y; ball.vx = 0; ball.vy = 0; ball.moving = false;
          d.playSplash();
        }
      }
    }
  }

  // hole capture (simple radius check)
  const dx = ball.x - hole.x;
  const dy = ball.y - hole.y;
  const dist = Math.hypot(dx, dy);
  const capture = hole.r - ball.r * 0.25; // small suction
  if (!d.isPaused() && d.getGameState() === 'play' && dist < capture) {
    // snap into cup
    ball.x = hole.x;
    ball.y = hole.y;
    ball.vx = 0; ball.vy = 0;
    ball.moving = false;
    // transition to sunk (we are already in 'play')
    const courseInfo = d.getCourseInfo();
    const isLastHole = courseInfo.index >= courseInfo.total;
    // Always show sunk banner first
    d.setGameState('sunk');
    d.setHoleRecorded(false);
    if (isLastHole) {
      // record now; stay on sunk banner until user clicks or presses N
      const currentLevelIndex = d.getCurrentLevelIndex();
      d.getCourseScores()[currentLevelIndex] = d.getStrokes();
      d.setHoleRecorded(true);
      // Record score for current user
      const levelPaths = d.getLevelPaths();
      if (currentLevelIndex < levelPaths.length) {
        d.recordScore(levelPaths[currentLevelIndex], d.getStrokes());
      }
      if (d.getSummaryTimer() !== null) {
        clearTimeout(d.getSummaryTimer()!);
        d.setSummaryTimer(null);
      }
      // Auto-advance to summary after the last-hole banner (P4-M1)
      d.setSummaryTimer(window.setTimeout(() => {
        d.setSummaryTimer(null);
        if (d.getGameState() === 'sunk') {
          d.setGameState('summary');
        }
      }, 2500));
    }
    d.playSink();
  }
}
