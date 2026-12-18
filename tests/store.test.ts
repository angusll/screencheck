import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';

describe('VisualizerStore', () => {
  it('defaults to 27" 16:9 flat stand at 12 cm height and switches presets in place', () => {
    const store = createVisualizerStore();
    expect(store.getState().spec.id).toBe('27-16x9');
    expect(store.getState().screenBottomHeightM).toBe(0.12);
    expect(store.getState().curvature).toBe('flat');
    expect(store.getState().mountMode).toBe('stand');

    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    store.selectPreset('34-21x9');
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('freezes ghost snapshot at pin time while active monitor continues changing', () => {
    const store = createVisualizerStore();
    store.selectPreset('27-16x9');
    store.togglePinGhost();

    expect(store.getState().ghost?.spec.id).toBe('27-16x9');
    expect(store.getState().ghost?.curvature).toBe('flat');

    store.selectPreset('34-21x9');
    store.cycleCurvature(); // -> 1800R
    store.toggleMountMode(); // -> arm
    store.setScreenBottomHeightM(0.22);

    // Ghost remains locked to 27" flat stand at 0.12 m
    expect(store.getState().ghost).toEqual({
      spec: expect.objectContaining({ id: '27-16x9' }),
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
      depthOffsetM: 0,
      lateralOffsetM: 0,
    });
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(store.getState().curvature).toBe('1800R');
    expect(store.getState().mountMode).toBe('arm');

    store.togglePinGhost();
    expect(store.getState().ghost).toBeNull();
  });

  it('cycles curvature through flat -> 1800R -> 1500R -> 1000R -> flat and ignores unknown preset ids', () => {
    const store = createVisualizerStore();
    store.selectPreset('does-not-exist');
    expect(store.getState().spec.id).toBe('27-16x9');

    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1800R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1500R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1000R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('flat');

    // Selecting a real GLB preset locks curvature to its factory value (e.g. 800R for LG 45GX950A)
    store.selectPreset('lg-45gx950a');
    expect(store.getState().curvature).toBe('800R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('800R');

    // Switching back to a generic preset unlocks cycling
    store.selectPreset('27-16x9');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('flat');
  });

  it('tracks desk depth, calibration stage, and freezes depthOffsetM inside ghost snapshot', () => {
    const store = createVisualizerStore();
    expect(store.getState().deskDepthM).toBe(0.7);
    expect(store.getState().deskCalibrated).toBe(false);
    expect(store.getState().depthOffsetM).toBe(0);
    expect(store.getState().calibrationStage).toBe('idle');

    store.setDeskDepthM(0.62, true);
    store.setDepthOffsetM(0.14);
    store.setLateralOffsetM(-0.18);
    store.togglePinGhost();

    expect(store.getState().deskDepthM).toBeCloseTo(0.62, 4);
    expect(store.getState().deskCalibrated).toBe(true);
    expect(store.getState().ghost?.depthOffsetM).toBeCloseTo(0.14, 4);
    expect(store.getState().ghost?.lateralOffsetM).toBeCloseTo(-0.18, 4);

    store.setDepthOffsetM(0.02);
    store.setLateralOffsetM(0.25);
    store.toggleMountMode();
    expect(store.getState().ghost?.depthOffsetM).toBeCloseTo(0.14, 4);
    expect(store.getState().ghost?.lateralOffsetM).toBeCloseTo(-0.18, 4);
    expect(store.getState().ghost?.mountMode).toBe('stand');

    store.setCalibrationState('pick-back', 0.58);
    expect(store.getState().calibrationStage).toBe('pick-back');
    expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.58, 4);

    store.resetTransform();
    expect(store.getState().depthOffsetM).toBe(0);
    expect(store.getState().lateralOffsetM).toBe(0);

    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    store.setMonitorDragPosition(0.15, 0.24);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState().lateralOffsetM).toBeCloseTo(0.15, 4);
    expect(store.getState().screenBottomHeightM).toBeCloseTo(0.24, 4);
    expect(store.getState().depthOffsetM).toBe(0);
    unsub();
  });

  it('manages hudCollapsed, cameraPreset, and arOverviewOpen with AR/calibration invariants', () => {
    const store = createVisualizerStore();
    expect(store.getState().hudCollapsed).toBe(false);
    expect(store.getState().cameraPreset).toBe('overview');
    expect(store.getState().arOverviewOpen).toBe(false);

    // arOverviewOpen cannot open when AR is inactive
    store.setArOverviewOpen(true);
    expect(store.getState().arOverviewOpen).toBe(false);

    // Camera presets switch cleanly
    store.setCameraPreset('top-down');
    expect(store.getState().cameraPreset).toBe('top-down');
    store.setCameraPreset('chair');
    expect(store.getState().cameraPreset).toBe('chair');

    // HUD collapse toggles cleanly
    store.toggleHudCollapsed();
    expect(store.getState().hudCollapsed).toBe(true);
    store.setHudCollapsed(false);
    expect(store.getState().hudCollapsed).toBe(false);
    store.toggleHudCollapsed();
    expect(store.getState().hudCollapsed).toBe(true);

    // When AR is active and idle, 3D View can open
    store.setArSessionState(true, 'placed');
    store.toggleArOverview();
    expect(store.getState().arOverviewOpen).toBe(true);

    // Starting calibration closes 3D View and expands HUD so prompts stay visible
    store.setCalibrationState('pick-front');
    expect(store.getState().arOverviewOpen).toBe(false);
    expect(store.getState().hudCollapsed).toBe(false);

    // Cannot reopen 3D View during calibration
    store.setArOverviewOpen(true);
    expect(store.getState().arOverviewOpen).toBe(false);

    // Ending AR session closes 3D View
    store.setCalibrationState('idle');
    store.setArOverviewOpen(true);
    expect(store.getState().arOverviewOpen).toBe(true);
    store.setArSessionState(false, 'ready');
    expect(store.getState().arOverviewOpen).toBe(false);
  });
});
