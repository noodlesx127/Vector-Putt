/**
 * editorOverlay.ts — Editor Overlay Image subsystem
 *
 * Pure functions for managing a reference overlay image in the level editor.
 * All functions accept explicit state parameters rather than closed-over class fields,
 * keeping this module free of circular dependencies with levelEditor.ts.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface OverlayTransform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  preserveAspect: boolean;
}

export interface OverlayState {
  canvas: HTMLCanvasElement | null;
  natural: { width: number; height: number };
  visible: boolean;
  opacity: number;
  above: boolean;
  locked: boolean;
  snapToGrid: boolean;
  transform: OverlayTransform;
}

export type OverlayHandlePositions = {
  corners: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number }
  ];
  edges: {
    top: { x: number; y: number };
    right: { x: number; y: number };
    bottom: { x: number; y: number };
    left: { x: number; y: number };
  };
  rotation: { x: number; y: number };
} | null;

// ---------------------------------------------------------------------------
// Default transform factory
// ---------------------------------------------------------------------------

export function makeDefaultOverlayTransform(): OverlayTransform {
  return { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0, flipH: false, flipV: false, preserveAspect: true };
}

// ---------------------------------------------------------------------------
// Transform helpers
// ---------------------------------------------------------------------------

/**
 * Reset the overlay transform to the default (identity) transform.
 * Returns a new transform object; the caller is responsible for updating state.
 */
export function resetOverlayTransform(): OverlayTransform {
  return makeDefaultOverlayTransform();
}

/**
 * Fit the overlay to the fairway rect. Mutates the provided transform in place
 * and returns it so callers can either reassign or use the return value.
 */
export function fitOverlayToFairway(
  transform: OverlayTransform,
  canvas: HTMLCanvasElement | null,
  natural: { width: number; height: number },
  fairway: { x: number; y: number; w: number; h: number }
): OverlayTransform {
  if (!canvas) return transform;
  const { x: fx, y: fy, w: fw, h: fh } = fairway;
  const iw = natural.width || canvas.width;
  const ih = natural.height || canvas.height;
  if (iw <= 0 || ih <= 0 || fw <= 0 || fh <= 0) return transform;
  const s = Math.min(fw / iw, fh / ih);
  const dw = iw * s;
  const dh = ih * s;
  transform.scaleX = s;
  transform.scaleY = s;
  transform.x = fx + Math.floor((fw - dw) / 2);
  transform.y = fy + Math.floor((fh - dh) / 2);
  return transform;
}

/**
 * Fit the overlay to fill the full canvas viewport.
 * Mutates the provided transform in place and returns it.
 */
export function fitOverlayToCanvas(
  transform: OverlayTransform,
  canvas: HTMLCanvasElement | null,
  natural: { width: number; height: number },
  viewportWidth: number,
  viewportHeight: number
): OverlayTransform {
  if (!canvas) return transform;
  const iw = natural.width || canvas.width;
  const ih = natural.height || canvas.height;
  if (iw <= 0 || ih <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return transform;
  const s = Math.min(viewportWidth / iw, viewportHeight / ih);
  const dw = iw * s;
  const dh = ih * s;
  transform.scaleX = s;
  transform.scaleY = s;
  transform.x = Math.floor((viewportWidth - dw) / 2);
  transform.y = Math.floor((viewportHeight - dh) / 2);
  return transform;
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------

/**
 * Returns true if the world-space point (px, py) lies within the transformed overlay bounds.
 */
export function isPointInOverlay(
  px: number,
  py: number,
  canvas: HTMLCanvasElement | null,
  natural: { width: number; height: number },
  transform: OverlayTransform
): boolean {
  if (!canvas) return false;
  const t = transform;
  const iw = natural.width || canvas.width;
  const ih = natural.height || canvas.height;
  const sx = (t.flipH ? -1 : 1) * (t.scaleX || 1);
  const sy = (t.flipV ? -1 : 1) * (t.scaleY || 1);
  const dx = px - t.x;
  const dy = py - t.y;
  const c = Math.cos(t.rotation ?? 0);
  const s = Math.sin(t.rotation ?? 0);
  // Inverse rotate
  const xr = dx * c + dy * s;
  const yr = -dx * s + dy * c;
  // Inverse scale
  const lx = xr / sx;
  const ly = yr / sy;
  return (lx >= 0 && ly >= 0 && lx <= iw && ly <= ih);
}

/**
 * Convert a world-space point to overlay local coordinates (before rotation/scale).
 */
export function worldToOverlayLocal(
  px: number,
  py: number,
  canvas: HTMLCanvasElement | null,
  transform: OverlayTransform
): { x: number; y: number } {
  if (!canvas) return { x: 0, y: 0 };
  const t = transform;
  const sx = (t.flipH ? -1 : 1) * (t.scaleX || 1);
  const sy = (t.flipV ? -1 : 1) * (t.scaleY || 1);
  const dx = px - t.x;
  const dy = py - t.y;
  const c = Math.cos(t.rotation ?? 0);
  const s = Math.sin(t.rotation ?? 0);
  const xr = dx * c + dy * s;
  const yr = -dx * s + dy * c;
  return { x: xr / sx, y: yr / sy };
}

// ---------------------------------------------------------------------------
// Handle positions
// ---------------------------------------------------------------------------

/**
 * Compute world-space handle positions (corners, edge midpoints, rotation handle)
 * for the overlay. Returns null when no canvas is loaded.
 */
export function getOverlayHandlePositions(
  canvas: HTMLCanvasElement | null,
  natural: { width: number; height: number },
  transform: OverlayTransform
): OverlayHandlePositions {
  if (!canvas) return null;
  const t = transform;
  const iw = natural.width || canvas.width;
  const ih = natural.height || canvas.height;
  const c = Math.cos(t.rotation ?? 0);
  const s = Math.sin(t.rotation ?? 0);
  const sx = (t.flipH ? -1 : 1) * (t.scaleX || 1);
  const sy = (t.flipV ? -1 : 1) * (t.scaleY || 1);
  const worldPt = (lx: number, ly: number) => {
    const lx2 = lx * sx;
    const ly2 = ly * sy;
    return { x: t.x + (lx2 * c - ly2 * s), y: t.y + (lx2 * s + ly2 * c) };
  };
  const p0 = worldPt(0, 0);
  const p1 = worldPt(iw, 0);
  const p2 = worldPt(iw, ih);
  const p3 = worldPt(0, ih);
  // Edge midpoints
  const top = { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
  const right = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const bottom = { x: (p2.x + p3.x) / 2, y: (p2.y + p3.y) / 2 };
  const left = { x: (p3.x + p0.x) / 2, y: (p3.y + p0.y) / 2 };
  // Rotation handle 20px outward from top edge normal
  const nx = p0.y - p1.y;
  const ny = p1.x - p0.x;
  const nlen = Math.hypot(nx, ny) || 1;
  const ux = nx / nlen;
  const uy = ny / nlen;
  const rotation = { x: top.x + ux * 20, y: top.y + uy * 20 };
  return { corners: [p0, p1, p2, p3], edges: { top, right, bottom, left }, rotation };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * Render the overlay image onto the given canvas 2D context.
 */
export function renderOverlay(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement | null,
  opacity: number,
  transform: OverlayTransform
): void {
  if (!canvas) return;
  const img = canvas;
  const t = transform;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, opacity));
  const cx = t.x;
  const cy = t.y;
  ctx.translate(cx, cy);
  ctx.rotate(t.rotation ?? 0);
  const sx = (t.flipH ? -1 : 1) * (t.scaleX || 1);
  const sy = (t.flipV ? -1 : 1) * (t.scaleY || 1);
  ctx.scale(sx, sy);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * Render the selection handles for the overlay (dashed outline + corner/edge/rotation handles).
 */
export function renderOverlayHandles(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement | null,
  natural: { width: number; height: number },
  transform: OverlayTransform
): void {
  if (!canvas) return;
  const handles = getOverlayHandlePositions(canvas, natural, transform);
  if (!handles) return;
  const [p0, p1, p2, p3] = handles.corners;
  const pr = handles.rotation;

  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#00aaff';
  ctx.beginPath();
  ctx.moveTo(p0.x, p0.y);
  ctx.lineTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.closePath();
  ctx.stroke();
  ctx.setLineDash([]);

  // Corner handles
  const drawHandle = (pt: { x: number; y: number }) => {
    const hs = 6;
    ctx.fillStyle = '#00aaff';
    ctx.fillRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
  };
  drawHandle(p0); drawHandle(p1); drawHandle(p2); drawHandle(p3);

  // Edge midpoint handles
  const drawEdge = (pt: { x: number; y: number }) => {
    const hs = 6;
    ctx.fillStyle = '#55ccff';
    ctx.fillRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(pt.x - hs / 2, pt.y - hs / 2, hs, hs);
  };
  drawEdge(handles.edges.top);
  drawEdge(handles.edges.right);
  drawEdge(handles.edges.bottom);
  drawEdge(handles.edges.left);

  // Rotation handle (circle)
  ctx.fillStyle = '#ff6600';
  ctx.beginPath(); ctx.arc(pr.x, pr.y, 6, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(pr.x, pr.y, 6, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Image loading
// ---------------------------------------------------------------------------

/**
 * Load an image from a File object, returning an HTMLImageElement.
 * The object URL is revoked automatically after load or error.
 */
export function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
    img.src = url;
  });
}

/**
 * Load a File as an overlay-ready HTMLCanvasElement, downscaling if larger than maxDim.
 * Returns null if no file provided.
 * Throws if the 2D context cannot be obtained.
 */
export async function loadOverlayImageFromFile(
  file: File,
  maxDim = 2048
): Promise<{ canvas: HTMLCanvasElement; natural: { width: number; height: number } } | null> {
  const img = await loadImageFromFile(file);
  const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const c2d = canvas.getContext('2d');
  if (!c2d) throw new Error('2D context not available');
  c2d.imageSmoothingQuality = 'high';
  c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { canvas, natural: { width: canvas.width, height: canvas.height } };
}
