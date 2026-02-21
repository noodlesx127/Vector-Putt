// GameSettingsPanel.ts — Game Settings state, types, and constants
// Extracted from main.ts as part of monolith reduction (M6).

export type GameSettingsField = 'slope' | 'friction' | 'sand' | 'baseline' | 'turnPenalty' | 'hillBump' | 'bankWeight' | 'ballRadius';
export type GameSettingsHotspot = { kind: 'minus' | 'plus' | 'slider' | 'save' | 'cancel' | 'back' | 'defaults' | 'previous'; field?: GameSettingsField; x: number; y: number; w: number; h: number };

export interface GameSettingsState {
  slopeAccel: number;
  frictionK: number;
  sandMultiplier: number;
  baselineShotPx: number;
  turnPenaltyPerTurn: number;
  hillBump: number;
  bankWeight: number;
  ballRadius: number;
}

let gameSettingsHotspots: GameSettingsHotspot[] = [];
let gameSettingsState: GameSettingsState = {
  slopeAccel: 720,
  frictionK: 1.2,
  sandMultiplier: 6.0,
  baselineShotPx: 320,
  turnPenaltyPerTurn: 0.08,
  hillBump: 0.2,
  bankWeight: 0.12,
  ballRadius: 8
};

// Defaults and previous snapshot
export const GAME_SETTINGS_DEFAULTS: GameSettingsState = {
  slopeAccel: 720,
  frictionK: 1.2,
  sandMultiplier: 6.0,
  baselineShotPx: 320,
  turnPenaltyPerTurn: 0.08,
  hillBump: 0.2,
  bankWeight: 0.12,
  ballRadius: 8
};
let gameSettingsPrev: GameSettingsState | null = null;
export const BALL_RADIUS_MIN = 6;
export const BALL_RADIUS_MAX = 16;
let ballRadiusSetting = GAME_SETTINGS_DEFAULTS.ballRadius;

// --- Accessors for mutable state ---

export function getGameSettingsHotspots(): GameSettingsHotspot[] {
  return gameSettingsHotspots;
}
export function setGameSettingsHotspots(hotspots: GameSettingsHotspot[]): void {
  gameSettingsHotspots = hotspots;
}

export function getGameSettingsState(): GameSettingsState {
  return gameSettingsState;
}
export function setGameSettingsState(state: GameSettingsState): void {
  gameSettingsState = state;
}

export function getGameSettingsPrev(): GameSettingsState | null {
  return gameSettingsPrev;
}
export function setGameSettingsPrev(prev: GameSettingsState | null): void {
  gameSettingsPrev = prev;
}

export function getBallRadiusSetting(): number {
  return ballRadiusSetting;
}
export function setBallRadiusSetting(value: number): void {
  ballRadiusSetting = value;
}
