import { describe, expect, it } from 'vitest';
import {
  MONITOR_PRESETS,
  clampHeightMeters,
  clampYawDegrees,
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
});
