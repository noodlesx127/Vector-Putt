// Shared game types — extracted from main.ts for cross-module reuse.

export type Wall = { x: number; y: number; w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type Circle = { x: number; y: number; r: number };
export type Poly = { points: number[] };
export type OneWayOrientation = 'N' | 'E' | 'S' | 'W';
export type OneWayWall = Wall & { orientation: OneWayOrientation };
export type Decoration = { x: number; y: number; w: number; h: number; kind: 'flowers' };
export type Slope = { x: number; y: number; w: number; h: number; dir: 'N'|'S'|'E'|'W'|'NE'|'NW'|'SE'|'SW'; strength?: number; falloff?: number };

export type Level = {
  canvas: { width: number; height: number };
  course: { index: number; total: number; title?: string };
  par: number;
  tee: { x: number; y: number };
  cup: { x: number; y: number; r: number };
  walls: Wall[];
  oneWayWalls?: OneWayWall[];
  sand?: Rect[];
  sandPoly?: Poly[];
  water?: Rect[];
  waterPoly?: Poly[];
  bridges?: Rect[];
  posts?: Circle[];
  wallsPoly?: Poly[];
  decorations?: Decoration[];
  hills?: Slope[];
  meta?: {
    authorId?: string;
    authorName?: string;
    created?: string;
    modified?: string;
  };
};
