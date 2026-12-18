export type AspectRatioKey = '16:9' | '16:10' | '21:9' | '32:9';
export type CurvatureKey = 'flat' | '1800R' | '1500R' | '1000R' | '800R';
export type MountMode = 'stand' | 'arm';

export interface MonitorSpec {
  readonly id: string;
  readonly label: string;
  readonly diagonalInches: number;
  readonly aspect: AspectRatioKey;
  readonly defaultCurvature?: CurvatureKey;
  readonly modelUrl?: string;
  readonly standBackClearanceM?: number;
  readonly standFrontExtentM?: number;
  readonly standWidthM?: number;
  readonly armBackClearanceM?: number;
}

export interface MonitorMetrics {
  readonly activeWidthM: number;
  readonly activeHeightM: number;
  readonly outerWidthM: number;
  readonly outerHeightM: number;
  readonly chordWidthM: number;
  readonly sagittaM: number;
  readonly curvatureRadiusM: number | null;
  readonly panelThicknessM: number;
  readonly bezelTopSideM: number;
  readonly bezelBottomM: number;
  readonly standWidthM: number;
  readonly standDepthM: number;
  readonly standBackClearanceM: number;
  readonly standFrontExtentM: number;
  readonly armBackClearanceM: number;
  readonly totalDepthM: number;
}

export interface DeskPlacementMetrics {
  readonly backClearanceM: number;
  readonly maxForwardOffsetM: number;
  readonly clampedDepthOffsetM: number;
  readonly screenZFromBackEdgeM: number;
  readonly frontSpaceM: number;
}

export const DEFAULT_DESK_DEPTH_M = 0.7;
export const MIN_DESK_DEPTH_M = 0.4;
export const MAX_DESK_DEPTH_M = 1.2;
export const ARM_BACK_CLEARANCE_M = 0.06;
export const MIN_FRONT_MARGIN_M = 0.05;

const MIN_DEPTH_OFFSET_M = -1.5;
const MAX_DEPTH_OFFSET_M = 2.0;
const MAX_LATERAL_OFFSET_M = 3.0;
const STAND_FRONT_CLEARANCE_M = 0.03;
const STAND_SPINE_REAR_OFFSET_M = 0.055;

const INCHES_TO_METERS = 0.0254;
const BEZEL_TOP_SIDE_M = 0.004;
const BEZEL_BOTTOM_M = 0.014;
const PANEL_THICKNESS_M = 0.018;

const DEFAULT_DIAGONAL_INCHES = 27;
const MIN_DIAGONAL_INCHES = 15;
const MAX_DIAGONAL_INCHES = 65;

const DEFAULT_HEIGHT_M = 0.12;
const MIN_HEIGHT_M = 0.05;
const MAX_HEIGHT_M = 0.35;

const MIN_YAW_DEG = -180;
const MAX_YAW_DEG = 180;

const ASPECT_RATIO_MAP: Readonly<Record<AspectRatioKey, readonly [number, number]>> =
  Object.freeze({
    '16:9': [16, 9],
    '16:10': [16, 10],
    '21:9': [21, 9],
    '32:9': [32, 9],
  });

const CURVATURE_RADIUS_MAP: Readonly<Record<CurvatureKey, number | null>> =
  Object.freeze({
    flat: null,
    '1800R': 1.8,
    '1500R': 1.5,
    '1000R': 1.0,
    '800R': 0.8,
  });

export const CURVATURE_SEQUENCE: readonly CurvatureKey[] = Object.freeze([
  'flat',
  '1800R',
  '1500R',
  '1000R',
]);

export const MONITOR_PRESETS: readonly MonitorSpec[] = Object.freeze([
  Object.freeze({ id: '24-16x9', label: '24" 16:9', diagonalInches: 24, aspect: '16:9' }),
  Object.freeze({ id: '27-16x9', label: '27" 16:9', diagonalInches: 27, aspect: '16:9' }),
  Object.freeze({ id: '32-16x9', label: '32" 16:9', diagonalInches: 32, aspect: '16:9' }),
  Object.freeze({ id: '34-21x9', label: '34" 21:9', diagonalInches: 34, aspect: '21:9' }),
  Object.freeze({ id: '38-21x9', label: '38" 21:9', diagonalInches: 38, aspect: '21:9' }),
  Object.freeze({ id: '49-32x9', label: '49" 32:9', diagonalInches: 49, aspect: '32:9' }),
  Object.freeze({
    id: 'dell-u2424h',
    label: '24" Dell U2424H',
    diagonalInches: 24,
    aspect: '16:9',
    defaultCurvature: 'flat',
    modelUrl: '/models/dell-u2424h.glb',
    standBackClearanceM: 0.1818,
    standFrontExtentM: -0.002,
    standWidthM: 0.22,
    armBackClearanceM: 0.0489,
  }),
  Object.freeze({
    id: 'dell-u2723qe',
    label: '27" Dell U2723QE',
    diagonalInches: 27,
    aspect: '16:9',
    defaultCurvature: 'flat',
    modelUrl: '/models/dell-u2723qe.glb',
    standBackClearanceM: 0.185,
    standFrontExtentM: -0.002,
    standWidthM: 0.2202,
    armBackClearanceM: 0.0541,
  }),
  Object.freeze({
    id: 'asus-rog-pg32ucdm',
    label: '32" ROG PG32UCDM',
    diagonalInches: 32,
    aspect: '16:9',
    defaultCurvature: 'flat',
    modelUrl: '/models/asus-rog-pg32ucdm.glb',
    standBackClearanceM: 0.264,
    standFrontExtentM: -0.014,
    standWidthM: 0.3734,
    armBackClearanceM: 0.0738,
  }),
  Object.freeze({
    id: 'alienware-aw3423dwf',
    label: '34" AW3423DWF',
    diagonalInches: 34,
    aspect: '21:9',
    defaultCurvature: '1800R',
    modelUrl: '/models/alienware-aw3423dwf.glb',
    standBackClearanceM: 0.2489,
    standFrontExtentM: 0,
    standWidthM: 0.424,
    armBackClearanceM: 0.0801,
  }),
  Object.freeze({
    id: 'lg-39gx950b',
    label: '39" LG 39GX950B',
    diagonalInches: 39,
    aspect: '21:9',
    defaultCurvature: '1500R',
    modelUrl: '/models/lg-39gx950b.glb',
    standBackClearanceM: 0.2503,
    standFrontExtentM: 0,
    standWidthM: 0.3318,
    armBackClearanceM: 0.046,
  }),
  Object.freeze({
    id: 'lg-45gx950a',
    label: '45" LG 45GX950A',
    diagonalInches: 45,
    aspect: '21:9',
    defaultCurvature: '800R',
    modelUrl: '/models/lg-45gx950a.glb',
    standBackClearanceM: 0.1698,
    standFrontExtentM: 0,
    standWidthM: 0.357,
    armBackClearanceM: 0.0531,
  }),
  Object.freeze({
    id: 'samsung-odyssey-oled-g9-g95sc',
    label: '49" Odyssey G9',
    diagonalInches: 49,
    aspect: '32:9',
    defaultCurvature: '1800R',
    modelUrl: '/models/samsung-odyssey-oled-g9-g95sc.glb',
    standBackClearanceM: 0.1349,
    standFrontExtentM: 0.0251,
    standWidthM: 0.4,
    armBackClearanceM: 0.0786,
  }),
]);

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseFiniteNumber(input: unknown): number | null {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : null;
  }
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function isAspectRatioKey(value: unknown): value is AspectRatioKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ASPECT_RATIO_MAP, value);
}

export function sanitizeCustomSpec(
  diagonalInput: unknown,
  aspectInput: unknown,
): MonitorSpec {
  const parsedDiagonal = parseFiniteNumber(diagonalInput);
  const clampedDiagonal =
    parsedDiagonal === null
      ? DEFAULT_DIAGONAL_INCHES
      : Math.round(clamp(parsedDiagonal, MIN_DIAGONAL_INCHES, MAX_DIAGONAL_INCHES) * 10) / 10;

  const aspect: AspectRatioKey = isAspectRatioKey(aspectInput) ? aspectInput : '16:9';

  return {
    id: 'custom',
    label: `${clampedDiagonal}" ${aspect}`,
    diagonalInches: clampedDiagonal,
    aspect,
  };
}

export function clampHeightMeters(value: unknown): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return DEFAULT_HEIGHT_M;
  return clamp(parsed, MIN_HEIGHT_M, MAX_HEIGHT_M);
}

export function clampYawDegrees(value: unknown): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return 0;
  return clamp(parsed, MIN_YAW_DEG, MAX_YAW_DEG);
}

export function computeMonitorMetrics(
  spec: MonitorSpec,
  curvature: CurvatureKey,
  mountMode: MountMode,
): MonitorMetrics {
  const [aw, ah] = ASPECT_RATIO_MAP[spec.aspect] ?? ASPECT_RATIO_MAP['16:9'];
  const diagMeters = spec.diagonalInches * INCHES_TO_METERS;
  const aspectHypot = Math.hypot(aw, ah);

  const activeWidthM = diagMeters * (aw / aspectHypot);
  const activeHeightM = diagMeters * (ah / aspectHypot);
  const outerWidthM = activeWidthM + 2 * BEZEL_TOP_SIDE_M;
  const outerHeightM = activeHeightM + BEZEL_TOP_SIDE_M + BEZEL_BOTTOM_M;

  const curvatureRadiusM = Object.prototype.hasOwnProperty.call(CURVATURE_RADIUS_MAP, curvature)
    ? CURVATURE_RADIUS_MAP[curvature]
    : null;

  let chordWidthM = outerWidthM;
  let sagittaM = 0;

  if (curvatureRadiusM !== null) {
    const theta = activeWidthM / curvatureRadiusM;
    chordWidthM = 2 * curvatureRadiusM * Math.sin(theta / 2);
    sagittaM = curvatureRadiusM * (1 - Math.cos(theta / 2));
  }

  const isStand = mountMode === 'stand';
  const defaultStandWidthM = clamp(activeWidthM * 0.42, 0.24, 0.44);
  const defaultStandDepthM = clamp(0.2 + Math.max(0, spec.diagonalInches - 24) * 0.0032, 0.2, 0.28);
  const standWidthM = isStand ? (spec.standWidthM ?? defaultStandWidthM) : 0;
  const standFrontExtentM = isStand ? (spec.standFrontExtentM ?? STAND_FRONT_CLEARANCE_M) : 0;
  const standBackClearanceM = isStand
    ? (spec.standBackClearanceM ??
        Math.max(
          defaultStandDepthM - STAND_FRONT_CLEARANCE_M,
          PANEL_THICKNESS_M + STAND_SPINE_REAR_OFFSET_M,
        ))
    : 0;
  const standDepthM = isStand
    ? spec.standBackClearanceM !== undefined
      ? Math.max(0, standBackClearanceM + standFrontExtentM)
      : defaultStandDepthM
    : 0;
  const armBackClearanceM = spec.armBackClearanceM ?? ARM_BACK_CLEARANCE_M;
  const totalDepthM = Math.max(PANEL_THICKNESS_M, standDepthM) + sagittaM;

  return {
    activeWidthM,
    activeHeightM,
    outerWidthM,
    outerHeightM,
    chordWidthM,
    sagittaM,
    curvatureRadiusM,
    panelThicknessM: PANEL_THICKNESS_M,
    bezelTopSideM: BEZEL_TOP_SIDE_M,
    bezelBottomM: BEZEL_BOTTOM_M,
    standWidthM,
    standDepthM,
    standBackClearanceM,
    standFrontExtentM,
    armBackClearanceM,
    totalDepthM,
  };
}

export function computeHorizontalFovDeg(
  metrics: MonitorMetrics,
  distanceM: number,
): number {
  if (!Number.isFinite(distanceM) || distanceM <= 0) {
    return 0;
  }

  if (metrics.curvatureRadiusM === null) {
    return (2 * Math.atan(metrics.activeWidthM / (2 * distanceM)) * 180) / Math.PI;
  }

  const effectiveDistanceM = Math.max(0.05, distanceM - metrics.sagittaM);
  return (2 * Math.atan(metrics.chordWidthM / (2 * effectiveDistanceM)) * 180) / Math.PI;
}

export function metersToCm(m: number): number {
  return m * 100;
}

export function metersToInches(m: number): number {
  return m / INCHES_TO_METERS;
}

export function clampDeskDepthMeters(value: unknown): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return DEFAULT_DESK_DEPTH_M;
  return clamp(parsed, MIN_DESK_DEPTH_M, MAX_DESK_DEPTH_M);
}

export function clampDepthOffsetMeters(value: unknown): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return 0;
  return clamp(parsed, MIN_DEPTH_OFFSET_M, MAX_DEPTH_OFFSET_M);
}

export function clampLateralOffsetMeters(value: unknown): number {
  const parsed = parseFiniteNumber(value);
  if (parsed === null) return 0;
  return clamp(parsed, -MAX_LATERAL_OFFSET_M, MAX_LATERAL_OFFSET_M);
}

export function computeBackClearanceM(
  metrics: MonitorMetrics,
  mountMode: MountMode,
): number {
  if (mountMode === 'arm') {
    return metrics.armBackClearanceM;
  }
  return metrics.standBackClearanceM;
}

export function computeDeskPlacementMetrics(
  metrics: MonitorMetrics,
  mountMode: MountMode,
  deskDepthM: number,
  depthOffsetM: number,
): DeskPlacementMetrics {
  const safeDeskDepthM = clampDeskDepthMeters(deskDepthM);
  const backClearanceM = computeBackClearanceM(metrics, mountMode);
  const maxForwardOffsetM = Math.max(0, safeDeskDepthM - backClearanceM - MIN_FRONT_MARGIN_M);
  const clampedDepthOffsetM = clamp(clampDepthOffsetMeters(depthOffsetM), 0, maxForwardOffsetM);
  const screenZFromBackEdgeM = backClearanceM + clampedDepthOffsetM;
  const frontExtentM =
    mountMode === 'stand'
      ? Math.max(0, metrics.standFrontExtentM, metrics.sagittaM)
      : metrics.sagittaM;
  const frontSpaceM = Math.max(0, safeDeskDepthM - screenZFromBackEdgeM - frontExtentM);

  return {
    backClearanceM,
    maxForwardOffsetM,
    clampedDepthOffsetM,
    screenZFromBackEdgeM,
    frontSpaceM,
  };
}
