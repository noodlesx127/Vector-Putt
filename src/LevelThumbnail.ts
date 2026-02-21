// Level Thumbnail — extracted from main.ts
// Generates thumbnails for levels and courses using off-screen canvases.

export interface UserLevelEntry {
  name: string;
  id?: string;
  author: string;
  data: any;
  source: 'filesystem' | 'localStorage' | 'bundled' | 'firebase';
  path?: string;
  lastModified?: number;
  thumbnailImage?: HTMLImageElement;
}

export interface ThumbnailColors {
  readonly table: string;
  readonly fairway: string;
  readonly fairwayLine: string;
  readonly wallFill: string;
  readonly holeFill: string;
  readonly holeRim: string;
  readonly waterFill: string;
  readonly sandFill: string;
}

interface ThumbnailDeps {
  getFirebaseReady: () => boolean;
  getFirebaseManager: () => {
    levels: {
      getAllLevels(userId: string | undefined): Promise<any[]>;
    };
  };
  colors: ThumbnailColors;
}

// Module state — set via initThumbnails()
let _colors: ThumbnailColors;
let _getFirebaseReady: () => boolean;
let _getFirebaseManager: ThumbnailDeps['getFirebaseManager'];

// Caches
export const courseThumbnailCache = new Map<string, string>();
export const courseImageCache = new Map<string, HTMLImageElement>();
export const levelThumbnailCache = new Map<string, string>();
export const loadLevelThumbCache = new Map<string, string>();
export const loadLevelImageCache = new Map<string, HTMLImageElement>();

// In-flight guard — prevents unbounded concurrent async tasks for the same key (P4-M3)
const courseThumbnailPending = new Set<string>();

/** Wire up runtime dependencies. Must be called once before using
 *  getCourseThumbnail(). generateLevelThumbnail and getLevelThumbnail
 *  only need colors. */
export function initThumbnails(deps: ThumbnailDeps): void {
  _colors = deps.colors;
  _getFirebaseReady = deps.getFirebaseReady;
  _getFirebaseManager = deps.getFirebaseManager;
}

/** Get or kick-off async generation of a course thumbnail
 *  (from the first level in the course). */
export function getCourseThumbnail(
  course: { id: string; courseData?: any }
): string {
  const key = String(course.id || '');
  if (!key) return '';
  if (courseThumbnailCache.has(key)) return courseThumbnailCache.get(key)!;
  // Already in-flight — avoid spawning a duplicate async task (P4-M3)
  if (courseThumbnailPending.has(key)) return '';
  courseThumbnailPending.add(key);
  // Kick off async generation (simple: first level's thumbnail)
  (async () => {
    try {
      if (!_getFirebaseReady()) return;
      const levelIds: string[] = course.courseData?.levelIds || [];
      const firstId = levelIds[0];
      if (!firstId) return;
      const all = await _getFirebaseManager().levels.getAllLevels(undefined);
      const entry = all.find((e: any) => e?.name === firstId);
      if (!entry || !entry.data) return;
      const thumb = generateLevelThumbnail(entry.data);
      courseThumbnailCache.set(key, thumb);
    } catch (err) {
      console.warn('Failed to generate course thumbnail for', key, err);
    } finally {
      courseThumbnailPending.delete(key);
    }
  })();
  return '';
}

/** Render a level onto an off-screen canvas and return a data-URL. */
export function generateLevelThumbnail(
  levelData: any,
  width: number = 120,
  height: number = 80
): string {
  // Create an off-screen canvas for thumbnail generation
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = width;
  thumbCanvas.height = height;
  const thumbCtx = thumbCanvas.getContext('2d')!;

  // Parse level data
  const fairway = levelData.fairway || { x: 0, y: 0, w: 800, h: 600 };
  const tee = levelData.tee || { x: 100, y: 300, r: 15 };
  const hole = levelData.hole || { x: 700, y: 300, r: 12 };
  const walls = levelData.walls || [];
  const wallsPoly = levelData.wallsPoly || [];
  const water = levelData.water || [];
  const waterPoly = levelData.waterPoly || [];
  const sand = levelData.sand || [];
  const sandPoly = levelData.sandPoly || [];
  const hills = levelData.hills || [];
  const bridges = levelData.bridges || [];
  const posts = levelData.posts || [];

  // Calculate scale to fit the fairway in the thumbnail
  const scaleX = width / fairway.w;
  const scaleY = height / fairway.h;
  const scale = Math.min(scaleX, scaleY) * 0.9; // Leave some padding

  // Center the level in the thumbnail
  const offsetX = (width - fairway.w * scale) / 2 - fairway.x * scale;
  const offsetY = (height - fairway.h * scale) / 2 - fairway.y * scale;

  thumbCtx.save();
  thumbCtx.scale(scale, scale);
  thumbCtx.translate(offsetX / scale, offsetY / scale);

  // Background
  thumbCtx.fillStyle = _colors.table;
  thumbCtx.fillRect(
    fairway.x - 20, fairway.y - 20,
    fairway.w + 40, fairway.h + 40
  );

  // Fairway
  thumbCtx.fillStyle = _colors.fairway;
  thumbCtx.fillRect(fairway.x, fairway.y, fairway.w, fairway.h);
  thumbCtx.strokeStyle = _colors.fairwayLine;
  thumbCtx.lineWidth = 2;
  thumbCtx.strokeRect(fairway.x, fairway.y, fairway.w, fairway.h);

  // Water areas
  for (const w of water) {
    thumbCtx.fillStyle = _colors.waterFill;
    thumbCtx.fillRect(w.x, w.y, w.w, w.h);
  }
  for (const pw of waterPoly) {
    if (pw.points && pw.points.length >= 6) {
      thumbCtx.fillStyle = _colors.waterFill;
      thumbCtx.beginPath();
      thumbCtx.moveTo(pw.points[0], pw.points[1]);
      for (let i = 2; i < pw.points.length; i += 2) {
        thumbCtx.lineTo(pw.points[i], pw.points[i + 1]);
      }
      thumbCtx.closePath();
      thumbCtx.fill();
    }
  }

  // Sand areas
  for (const s of sand) {
    thumbCtx.fillStyle = _colors.sandFill;
    thumbCtx.fillRect(s.x, s.y, s.w, s.h);
  }
  for (const ps of sandPoly) {
    if (ps.points && ps.points.length >= 6) {
      thumbCtx.fillStyle = _colors.sandFill;
      thumbCtx.beginPath();
      thumbCtx.moveTo(ps.points[0], ps.points[1]);
      for (let i = 2; i < ps.points.length; i += 2) {
        thumbCtx.lineTo(ps.points[i], ps.points[i + 1]);
      }
      thumbCtx.closePath();
      thumbCtx.fill();
    }
  }

  // Hills (simplified)
  for (const h of hills) {
    thumbCtx.fillStyle = 'rgba(255,255,255,0.1)';
    thumbCtx.fillRect(h.x, h.y, h.w, h.h);
  }

  // Bridges
  for (const b of bridges) {
    thumbCtx.fillStyle = _colors.fairway;
    thumbCtx.fillRect(b.x, b.y, b.w, b.h);
  }

  // Walls
  for (const w of walls) {
    thumbCtx.fillStyle = _colors.wallFill;
    thumbCtx.fillRect(w.x, w.y, w.w, w.h);
  }
  for (const pw of wallsPoly) {
    if (pw.points && pw.points.length >= 6) {
      thumbCtx.fillStyle = _colors.wallFill;
      thumbCtx.beginPath();
      thumbCtx.moveTo(pw.points[0], pw.points[1]);
      for (let i = 2; i < pw.points.length; i += 2) {
        thumbCtx.lineTo(pw.points[i], pw.points[i + 1]);
      }
      thumbCtx.closePath();
      thumbCtx.fill();
    }
  }

  // Posts
  for (const p of posts) {
    thumbCtx.fillStyle = _colors.wallFill;
    thumbCtx.beginPath();
    thumbCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    thumbCtx.fill();
  }

  // Tee (start position)
  thumbCtx.fillStyle = '#90EE90';
  thumbCtx.beginPath();
  thumbCtx.arc(tee.x, tee.y, tee.r, 0, Math.PI * 2);
  thumbCtx.fill();

  // Hole (cup)
  thumbCtx.fillStyle = _colors.holeFill;
  thumbCtx.beginPath();
  thumbCtx.arc(hole.x, hole.y, hole.r, 0, Math.PI * 2);
  thumbCtx.fill();
  thumbCtx.strokeStyle = _colors.holeRim;
  thumbCtx.lineWidth = 1;
  thumbCtx.stroke();

  thumbCtx.restore();

  return thumbCanvas.toDataURL();
}

/** Get or generate thumbnail for a user level (cached). */
export function getLevelThumbnail(level: UserLevelEntry): string {
  const cacheKey = `${level.source}-${level.name}-${level.author}`;

  if (levelThumbnailCache.has(cacheKey)) {
    return levelThumbnailCache.get(cacheKey)!;
  }

  try {
    const thumbnail = generateLevelThumbnail(level.data);
    levelThumbnailCache.set(cacheKey, thumbnail);
    return thumbnail;
  } catch (error) {
    console.warn(
      'Failed to generate thumbnail for level:', level.name, error
    );
    return ''; // Return empty string if thumbnail generation fails
  }
}
