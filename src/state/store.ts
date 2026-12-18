import {
  CURVATURE_SEQUENCE,
  DEFAULT_DESK_DEPTH_M,
  MONITOR_PRESETS,
  type CurvatureKey,
  type MonitorSpec,
  type MountMode,
  clampDepthOffsetMeters,
  clampDeskDepthMeters,
  clampHeightMeters,
  clampLateralOffsetMeters,
  clampYawDegrees,
  sanitizeCustomSpec,
} from '../domain/monitors';

export type ArStatus =
  | 'unsupported'
  | 'insecure-context'
  | 'ready'
  | 'scanning'
  | 'scanning-slow'
  | 'placed';

export type CalibrationStage = 'idle' | 'pick-front' | 'pick-back';
export type CalibrationTrackingQuality = 'none' | 'estimated' | 'plane-projected' | 'locked';
export type CameraPresetKey = 'overview' | 'top-down' | 'chair';

export interface GhostSnapshot {
  readonly spec: MonitorSpec;
  readonly curvature: CurvatureKey;
  readonly mountMode: MountMode;
  readonly screenBottomHeightM: number;
  readonly depthOffsetM: number;
  readonly lateralOffsetM: number;
}

export interface VisualizerState {
  readonly spec: MonitorSpec;
  readonly curvature: CurvatureKey;
  readonly mountMode: MountMode;
  readonly screenBottomHeightM: number;
  readonly yawDeg: number;
  readonly deskDepthM: number;
  readonly deskCalibrated: boolean;
  readonly depthOffsetM: number;
  readonly lateralOffsetM: number;
  readonly calibrationStage: CalibrationStage;
  readonly liveMeasureDistanceM: number | null;
  readonly calibrationHint: string | null;
  readonly calibrationTrackingQuality: CalibrationTrackingQuality;
  readonly ghost: GhostSnapshot | null;
  readonly arStatus: ArStatus;
  readonly isArActive: boolean;
  readonly viewerDistanceM: number | null;
  readonly helpModalOpen: boolean;
  readonly customPopoverOpen: boolean;
  readonly hudCollapsed: boolean;
  readonly cameraPreset: CameraPresetKey;
  readonly arOverviewOpen: boolean;
}

export interface VisualizerStore {
  getState(): VisualizerState;
  subscribe(listener: (state: VisualizerState) => void): () => void;
  selectPreset(presetId: string): void;
  applyCustomSpec(diagonalInput: unknown, aspectInput: unknown): void;
  cycleCurvature(): void;
  toggleMountMode(): void;
  togglePinGhost(): void;
  setScreenBottomHeightM(heightM: unknown): void;
  setYawDeg(yawDeg: unknown): void;
  setDeskDepthM(depthM: unknown, calibrated?: boolean): void;
  setDepthOffsetM(offsetM: unknown): void;
  setLateralOffsetM(offsetM: unknown): void;
  setMonitorDragPosition(lateralOffsetM: unknown, screenBottomHeightM: unknown): void;
  setCalibrationState(
    stage: CalibrationStage,
    liveDistanceM?: number | null,
    hint?: string | null,
    trackingQuality?: CalibrationTrackingQuality,
  ): void;
  setArSessionState(isArActive: boolean, arStatus: ArStatus): void;
  setViewerDistanceM(distanceM: number | null): void;
  setHelpModalOpen(open: boolean): void;
  setCustomPopoverOpen(open: boolean): void;
  setHudCollapsed(collapsed: boolean): void;
  toggleHudCollapsed(): void;
  setCameraPreset(preset: CameraPresetKey): void;
  setArOverviewOpen(open: boolean): void;
  toggleArOverview(): void;
  resetTransform(): void;
}

const DEFAULT_PRESET: MonitorSpec =
  MONITOR_PRESETS.find((preset) => preset.id === '27-16x9') ?? MONITOR_PRESETS[0];

const DEFAULT_SCREEN_BOTTOM_HEIGHT_M = 0.12;

export function createVisualizerStore(): VisualizerStore {
  let state: VisualizerState = Object.freeze({
    spec: DEFAULT_PRESET,
    curvature: 'flat',
    mountMode: 'stand',
    screenBottomHeightM: DEFAULT_SCREEN_BOTTOM_HEIGHT_M,
    yawDeg: 0,
    deskDepthM: DEFAULT_DESK_DEPTH_M,
    deskCalibrated: false,
    depthOffsetM: 0,
    lateralOffsetM: 0,
    calibrationStage: 'idle',
    liveMeasureDistanceM: null,
    calibrationHint: null,
    calibrationTrackingQuality: 'none',
    ghost: null,
    arStatus: 'unsupported',
    isArActive: false,
    viewerDistanceM: null,
    helpModalOpen: false,
    customPopoverOpen: false,
    hudCollapsed: false,
    cameraPreset: 'overview',
    arOverviewOpen: false,
  });

  const listeners = new Set<(next: VisualizerState) => void>();

  function update(patch: Partial<VisualizerState>): void {
    const next: VisualizerState = Object.freeze({ ...state, ...patch });
    const changed = (Object.keys(patch) as Array<keyof VisualizerState>).some(
      (key) => !Object.is(state[key], next[key]),
    );
    if (!changed) {
      return;
    }
    state = next;
    for (const listener of listeners) {
      listener(state);
    }
  }

  return {
    getState(): VisualizerState {
      return state;
    },

    subscribe(listener: (next: VisualizerState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    selectPreset(presetId: string): void {
      const preset = MONITOR_PRESETS.find((item) => item.id === presetId);
      if (!preset) {
        return;
      }
      update({
        spec: preset,
        customPopoverOpen: false,
        ...(preset.defaultCurvature ? { curvature: preset.defaultCurvature } : {}),
      });
    },

    applyCustomSpec(diagonalInput: unknown, aspectInput: unknown): void {
      const spec = sanitizeCustomSpec(diagonalInput, aspectInput);
      update({ spec, customPopoverOpen: false });
    },

    cycleCurvature(): void {
      if (state.spec.modelUrl) {
        return;
      }
      const currentIndex = CURVATURE_SEQUENCE.indexOf(state.curvature);
      const nextIndex = (currentIndex + 1) % CURVATURE_SEQUENCE.length;
      update({ curvature: CURVATURE_SEQUENCE[nextIndex] });
    },

    toggleMountMode(): void {
      update({ mountMode: state.mountMode === 'stand' ? 'arm' : 'stand' });
    },

    togglePinGhost(): void {
      if (state.ghost !== null) {
        update({ ghost: null });
        return;
      }
      const snapshot: GhostSnapshot = Object.freeze({
        spec: Object.freeze({ ...state.spec }),
        curvature: state.curvature,
        mountMode: state.mountMode,
        screenBottomHeightM: state.screenBottomHeightM,
        depthOffsetM: state.depthOffsetM,
        lateralOffsetM: state.lateralOffsetM,
      });
      update({ ghost: snapshot });
    },

    setScreenBottomHeightM(heightM: unknown): void {
      update({ screenBottomHeightM: clampHeightMeters(heightM) });
    },

    setYawDeg(yawDeg: unknown): void {
      update({ yawDeg: clampYawDegrees(yawDeg) });
    },

    setDeskDepthM(depthM: unknown, calibrated?: boolean): void {
      const patch: Partial<VisualizerState> = {
        deskDepthM: clampDeskDepthMeters(depthM),
      };
      if (calibrated !== undefined) {
        update({ ...patch, deskCalibrated: Boolean(calibrated) });
        return;
      }
      update(patch);
    },

    setDepthOffsetM(offsetM: unknown): void {
      update({ depthOffsetM: clampDepthOffsetMeters(offsetM) });
    },

    setLateralOffsetM(offsetM: unknown): void {
      update({ lateralOffsetM: clampLateralOffsetMeters(offsetM) });
    },

    setMonitorDragPosition(
      lateralOffsetM: unknown,
      screenBottomHeightM: unknown,
    ): void {
      update({
        lateralOffsetM: clampLateralOffsetMeters(lateralOffsetM),
        screenBottomHeightM: clampHeightMeters(screenBottomHeightM),
      });
    },

    setCalibrationState(
      stage: CalibrationStage,
      liveDistanceM: number | null = null,
      hint: string | null = null,
      trackingQuality?: CalibrationTrackingQuality,
    ): void {
      const sanitizedDist =
        liveDistanceM !== null && Number.isFinite(liveDistanceM) && liveDistanceM >= 0
          ? liveDistanceM
          : null;
      const nextQuality: CalibrationTrackingQuality =
        stage === 'idle'
          ? 'none'
          : trackingQuality !== undefined
            ? trackingQuality
            : state.calibrationTrackingQuality;
      update({
        calibrationStage: stage,
        liveMeasureDistanceM: stage === 'pick-back' ? sanitizedDist : null,
        calibrationHint: stage === 'idle' ? null : hint,
        calibrationTrackingQuality: nextQuality,
        ...(stage !== 'idle' ? { arOverviewOpen: false, hudCollapsed: false } : {}),
      });
    },

    setArSessionState(isArActive: boolean, arStatus: ArStatus): void {
      update({
        isArActive,
        arStatus,
        ...(!isArActive ? { arOverviewOpen: false } : {}),
      });
    },

    setViewerDistanceM(distanceM: number | null): void {
      const sanitized =
        distanceM !== null && Number.isFinite(distanceM) && distanceM > 0
          ? distanceM
          : null;
      update({ viewerDistanceM: sanitized });
    },

    setHelpModalOpen(open: boolean): void {
      update({ helpModalOpen: Boolean(open) });
    },

    setCustomPopoverOpen(open: boolean): void {
      update({ customPopoverOpen: Boolean(open) });
    },

    setHudCollapsed(collapsed: boolean): void {
      const nextCollapsed = state.calibrationStage !== 'idle' ? false : Boolean(collapsed);
      update({ hudCollapsed: nextCollapsed });
    },

    toggleHudCollapsed(): void {
      if (state.calibrationStage !== 'idle') {
        update({ hudCollapsed: false });
        return;
      }
      update({ hudCollapsed: !state.hudCollapsed });
    },

    setCameraPreset(preset: CameraPresetKey): void {
      if (preset !== 'overview' && preset !== 'top-down' && preset !== 'chair') {
        return;
      }
      update({ cameraPreset: preset });
    },

    setArOverviewOpen(open: boolean): void {
      const allowed = state.isArActive && state.calibrationStage === 'idle';
      update({ arOverviewOpen: allowed ? Boolean(open) : false });
    },

    toggleArOverview(): void {
      const allowed = state.isArActive && state.calibrationStage === 'idle';
      update({ arOverviewOpen: allowed ? !state.arOverviewOpen : false });
    },

    resetTransform(): void {
      update({
        screenBottomHeightM: DEFAULT_SCREEN_BOTTOM_HEIGHT_M,
        yawDeg: 0,
        depthOffsetM: 0,
        lateralOffsetM: 0,
      });
    },
  };
}
