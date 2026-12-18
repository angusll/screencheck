import { describe, expect, it } from 'vitest';
import {
  MONITOR_PRESETS,
  clampDepthOffsetMeters,
  clampDeskDepthMeters,
  clampHeightMeters,
  clampLateralOffsetMeters,
  clampYawDegrees,
  computeDeskPlacementMetrics,
  computeHorizontalFovDeg,
  computeMonitorMetrics,
  sanitizeCustomSpec,
} from '../src/domain/monitors';

describe('monitors domain math', () => {
  it('computes exact metric active and outer dimensions for 27" 16:9 flat', () => {
    const preset27 = MONITOR_PRESETS.find((p) => p.id === '27-16x9')!;
    const m = computeMonitorMetrics(preset27, 'flat', 'stand');
    // 27 * 0.0254 * (16 / sqrt(337)) = 0.59773 m; (9 / sqrt(337)) = 0.33623 m
    expect(m.activeWidthM).toBeCloseTo(0.5977, 3);
    expect(m.activeHeightM).toBeCloseTo(0.3362, 3);
    expect(m.outerWidthM).toBeCloseTo(m.activeWidthM + 0.008, 4);
    expect(m.outerHeightM).toBeCloseTo(m.activeHeightM + 0.018, 4);
    expect(m.chordWidthM).toBeCloseTo(m.outerWidthM, 4);
    expect(m.sagittaM).toBe(0);
    expect(m.standDepthM).toBeGreaterThanOrEqual(0.2);
  });

  it('computes cylindrical chord and forward sagitta for 34" 21:9 at 1800R and arm mount', () => {
    const preset34 = MONITOR_PRESETS.find((p) => p.id === '34-21x9')!;
    const m = computeMonitorMetrics(preset34, '1800R', 'arm');
    const theta = m.activeWidthM / 1.8;
    expect(m.curvatureRadiusM).toBe(1.8);
    expect(m.chordWidthM).toBeCloseTo(2 * 1.8 * Math.sin(theta / 2), 4);
    expect(m.sagittaM).toBeCloseTo(1.8 * (1 - Math.cos(theta / 2)), 4);
    expect(m.standDepthM).toBe(0);
  });

  it('sanitizes malformed custom specs and clamps height and yaw bounds', () => {
    expect(sanitizeCustomSpec('not-a-number', '4:3')).toEqual({
      id: 'custom',
      label: '27" 16:9',
      diagonalInches: 27,
      aspect: '16:9',
    });
    expect(sanitizeCustomSpec(5, '21:9').diagonalInches).toBe(15);
    expect(sanitizeCustomSpec(120, '32:9').diagonalInches).toBe(65);
    expect(clampHeightMeters(0.01)).toBe(0.05);
    expect(clampHeightMeters(0.9)).toBe(0.35);
    expect(clampHeightMeters(NaN)).toBe(0.12);
    expect(clampYawDegrees(-250)).toBe(-180);
    expect(clampYawDegrees(250)).toBe(180);
  });

  it('computes horizontal FOV safely for flat, curved, and close-up viewer distances', () => {
    const preset49 = MONITOR_PRESETS.find((p) => p.id === '49-32x9')!;
    const flat49 = computeMonitorMetrics(preset49, 'flat', 'stand');
    const curved49 = computeMonitorMetrics(preset49, '1000R', 'stand');
    expect(computeHorizontalFovDeg(flat49, 0.7)).toBeGreaterThan(75);
    expect(computeHorizontalFovDeg(curved49, 0.7)).toBeGreaterThan(
      computeHorizontalFovDeg(flat49, 0.7),
    );
    // Review Focus: camera closer than curved sagitta or zero distance never emits NaN
    const closeFov = computeHorizontalFovDeg(curved49, 0.02);
    expect(Number.isFinite(closeFov)).toBe(true);
    expect(closeFov).toBeLessThan(180);
    expect(computeHorizontalFovDeg(curved49, 0)).toBe(0);
  });

  it('computes back-edge clearance and front desk space so Stand shifts screen forward vs Arm', () => {
    const preset34 = MONITOR_PRESETS.find((p) => p.id === '34-21x9')!;
    const standMetrics = computeMonitorMetrics(preset34, '1800R', 'stand');
    const armMetrics = computeMonitorMetrics(preset34, '1800R', 'arm');

    const standPlacement = computeDeskPlacementMetrics(standMetrics, 'stand', 0.7, 0);
    const armPlacement = computeDeskPlacementMetrics(armMetrics, 'arm', 0.7, 0);

    expect(armPlacement.backClearanceM).toBeCloseTo(0.06, 4);
    expect(standPlacement.backClearanceM).toBeGreaterThan(armPlacement.backClearanceM + 0.1);
    expect(standPlacement.screenZFromBackEdgeM).toBeGreaterThan(armPlacement.screenZFromBackEdgeM);
    expect(armPlacement.frontSpaceM).toBeGreaterThan(standPlacement.frontSpaceM);
  });

  it('clamps desk depth, depth offset, and front space safely on shallow desks', () => {
    expect(clampDeskDepthMeters(0.2)).toBe(0.4);
    expect(clampDeskDepthMeters(2.0)).toBe(1.2);
    expect(clampDeskDepthMeters(NaN)).toBe(0.7);
    expect(clampDepthOffsetMeters(-2.5)).toBe(-1.5);
    expect(clampDepthOffsetMeters(3.5)).toBe(2);
    expect(clampLateralOffsetMeters(-4.5)).toBe(-3);
    expect(clampLateralOffsetMeters(4.5)).toBe(3);
    expect(clampLateralOffsetMeters(NaN)).toBe(0);

    const preset49 = MONITOR_PRESETS.find((p) => p.id === '49-32x9')!;
    const stand49 = computeMonitorMetrics(preset49, '1000R', 'stand');
    const shallow = computeDeskPlacementMetrics(stand49, 'stand', 0.4, 0.5);
    expect(shallow.clampedDepthOffsetM).toBeCloseTo(shallow.maxForwardOffsetM, 4);
    expect(shallow.frontSpaceM).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(shallow.frontSpaceM)).toBe(true);
  });

  it('supports 800R curvature and uses exact real-hardware stand/arm clearance for GLB presets', () => {
    const lg45 = MONITOR_PRESETS.find((p) => p.id === 'lg-45gx950a')!;
    expect(lg45.defaultCurvature).toBe('800R');

    const mStand = computeMonitorMetrics(lg45, '800R', 'stand');
    expect(mStand.curvatureRadiusM).toBe(0.8);
    expect(mStand.standBackClearanceM).toBeCloseTo(0.1698, 4);

    const g9 = MONITOR_PRESETS.find((p) => p.id === 'samsung-odyssey-oled-g9-g95sc')!;
    const g9Stand = computeMonitorMetrics(g9, '1800R', 'stand');
    const g9Arm = computeMonitorMetrics(g9, '1800R', 'arm');
    expect(computeDeskPlacementMetrics(g9Stand, 'stand', 0.7, 0).backClearanceM).toBeCloseTo(0.1349, 4);
    expect(computeDeskPlacementMetrics(g9Arm, 'arm', 0.7, 0).backClearanceM).toBeCloseTo(0.0786, 4);
  });
});
