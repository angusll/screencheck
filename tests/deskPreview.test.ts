import { describe, expect, it } from 'vitest';
import { computeFramedCameraPose } from '../src/scene/deskPreview';

describe('computeFramedCameraPose', () => {
  it('pulls overview camera farther back on narrow portrait phones than on desktop so the full 1.40 m desk fits', () => {
    const desktop = computeFramedCameraPose({
      aspect: 16 / 9,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.81,
      screenCenterY: 0.3,
      screenZ: -0.15,
      preset: 'overview',
    });
    const portrait = computeFramedCameraPose({
      aspect: 9 / 19.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.81,
      screenCenterY: 0.3,
      screenZ: -0.15,
      preset: 'overview',
    });

    const desktopDist = desktop.position.distanceTo(desktop.target);
    const portraitDist = portrait.position.distanceTo(portrait.target);
    expect(portraitDist).toBeGreaterThan(desktopDist * 1.8);
    expect(portraitDist).toBeGreaterThanOrEqual(2.5);
    expect(portraitDist).toBeLessThanOrEqual(4.6);
  });

  it('positions top-down nearly overhead and chair at seated eye-level distance', () => {
    const topDown = computeFramedCameraPose({
      aspect: 0.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.8,
      monitorChordWidthM: 1.2,
      screenCenterY: 0.3,
      screenZ: -0.2,
      preset: 'top-down',
    });
    expect(topDown.position.y).toBeGreaterThan(1.8);
    expect(Math.abs(topDown.position.z - topDown.target.z)).toBeLessThan(0.35);

    const chair = computeFramedCameraPose({
      aspect: 0.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.61,
      screenCenterY: 0.32,
      screenZ: -0.15,
      preset: 'chair',
    });
    expect(chair.position.z - -0.15).toBeCloseTo(0.72, 2);
    expect(chair.position.y).toBeGreaterThanOrEqual(0.38);
  });

  it('handles non-finite or zero aspect ratios safely without NaN', () => {
    for (const badAspect of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const pose = computeFramedCameraPose({
        aspect: badAspect,
        vFovDeg: 55,
        deskWidthM: 1.4,
        deskDepthM: 0.7,
        monitorChordWidthM: 0.61,
        screenCenterY: 0.3,
        screenZ: -0.15,
        preset: 'overview',
      });
      expect(Number.isFinite(pose.position.x)).toBe(true);
      expect(Number.isFinite(pose.position.y)).toBe(true);
      expect(Number.isFinite(pose.position.z)).toBe(true);
      expect(Number.isFinite(pose.target.x)).toBe(true);
      expect(Number.isFinite(pose.target.y)).toBe(true);
      expect(Number.isFinite(pose.target.z)).toBe(true);
    }
  });
});
