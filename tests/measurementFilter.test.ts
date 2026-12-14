import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createPointStabilizer,
  intersectViewerRayWithHorizontalPlane,
  isHorizontalHitMatrix,
  selectBestHorizontalHit,
} from '../src/xr/measurementFilter';

function makePoseMatrix(
  x: number,
  y: number,
  z: number,
  eulerX = 0,
  eulerZ = 0,
): Float32Array {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(eulerX, 0, eulerZ, 'XYZ'));
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    q,
    new THREE.Vector3(1, 1, 1),
  );
  return new Float32Array(m.elements);
}

describe('measurementFilter', () => {
  it('accepts upward-facing horizontal surfaces and rejects walls or ceilings', () => {
    // Flat desk surface (normal = 0, 1, 0)
    expect(isHorizontalHitMatrix(makePoseMatrix(0, 0.75, -0.5, 0, 0))).toBe(true);
    // Slightly tilted 15 deg surface (cos 15° ≈ 0.966 >= 0.85)
    expect(
      isHorizontalHitMatrix(makePoseMatrix(0, 0.75, -0.5, THREE.MathUtils.degToRad(15), 0)),
    ).toBe(true);
    // Vertical wall (rotated 90 deg around X -> normal = 0, 0, 1)
    expect(
      isHorizontalHitMatrix(makePoseMatrix(0, 0.9, -0.8, Math.PI / 2, 0)),
    ).toBe(false);
    // Steep 45 deg slope (cos 45° ≈ 0.707 < 0.85)
    expect(
      isHorizontalHitMatrix(makePoseMatrix(0, 0.8, -0.6, THREE.MathUtils.degToRad(45), 0)),
    ).toBe(false);
    // Upside-down ceiling (rotated 180 deg -> normal = 0, -1, 0)
    expect(isHorizontalHitMatrix(makePoseMatrix(0, 2.4, -0.5, Math.PI, 0))).toBe(false);
  });

  it('selects the horizontal hit matching locked desk plane elevation and ignores walls/floor/clutter', () => {
    const wallHit = {
      position: new THREE.Vector3(0, 0.76, -0.8),
      matrix: makePoseMatrix(0, 0.76, -0.8, Math.PI / 2, 0),
    };
    const floorHit = {
      position: new THREE.Vector3(0, 0.02, -0.5),
      matrix: makePoseMatrix(0, 0.02, -0.5, 0, 0),
    };
    const clutterHit = {
      position: new THREE.Vector3(0, 0.83, -0.45),
      matrix: makePoseMatrix(0, 0.83, -0.45, 0, 0),
    };
    const deskHit = {
      position: new THREE.Vector3(0, 0.755, -0.6),
      matrix: makePoseMatrix(0, 0.755, -0.6, 0, 0),
    };

    // Without locked plane: skips wall, returns first horizontal hit (floorHit)
    const unlocked = selectBestHorizontalHit([wallHit, floorHit, deskHit], null);
    expect(unlocked).toBe(floorHit);

    // With locked desk plane at y = 0.75: skips wall, floor, and +8 cm clutter; returns deskHit
    const locked = selectBestHorizontalHit([wallHit, floorHit, clutterHit, deskHit], 0.75);
    expect(locked).toBe(deskHit);

    // If only wall/floor/clutter exist when locked at y = 0.75: returns null so caller uses ray-plane lock
    expect(selectBestHorizontalHit([wallHit, floorHit, clutterHit], 0.75)).toBeNull();
  });

  it('intersects downward viewer ray with locked horizontal desk plane accurately', () => {
    const viewerPos = new THREE.Vector3(0, 1.15, 0.4);
    // Looking down 45 degrees along -Z: dy = -0.40 m -> dz = -0.40 m -> z = 0.0
    const viewerQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-Math.PI / 4, 0, 0, 'YXZ'),
    );
    const out = new THREE.Vector3();

    expect(intersectViewerRayWithHorizontalPlane(viewerPos, viewerQuat, 0.75, out)).toBe(true);
    expect(out.x).toBeCloseTo(0, 4);
    expect(out.y).toBeCloseTo(0.75, 4);
    expect(out.z).toBeCloseTo(0, 4);

    // Level camera (pitch = 0) does not intersect desk plane
    const levelQuat = new THREE.Quaternion();
    expect(intersectViewerRayWithHorizontalPlane(viewerPos, levelQuat, 0.75, out)).toBe(false);
  });

  it('rejects single-frame outlier spikes and stabilizes noisy hits with trimmed median', () => {
    const stabilizer = createPointStabilizer({
      maxSamples: 7,
      maxAgeMs: 250,
      outlierRadiusM: 0.03,
    });
    const out = new THREE.Vector3();

    // 4 steady samples around (0, 0.75, -0.30) + 1 wild 40 cm spike
    stabilizer.addSample(new THREE.Vector3(0.002, 0.751, -0.299), 100);
    stabilizer.addSample(new THREE.Vector3(-0.001, 0.749, -0.301), 120);
    stabilizer.addSample(new THREE.Vector3(0.0, 0.75, -0.3), 140);
    stabilizer.addSample(new THREE.Vector3(0.0, 0.75, -0.7), 160); // 40 cm outlier spike!
    stabilizer.addSample(new THREE.Vector3(0.001, 0.75, -0.3), 180);

    expect(stabilizer.getStabilizedPoint(out)).toBe(true);
    expect(out.x).toBeCloseTo(0, 2);
    expect(out.y).toBeCloseTo(0.75, 2);
    expect(out.z).toBeCloseTo(-0.3, 2);
  });

  it('adapts quickly when user pans to a new edge (two consecutive shifted samples) and supports reset', () => {
    const stabilizer = createPointStabilizer({
      maxSamples: 7,
      maxAgeMs: 250,
      outlierRadiusM: 0.03,
      maxJumpResetM: 0.15,
    });
    const out = new THREE.Vector3();

    stabilizer.addSample(new THREE.Vector3(0, 0.75, 0.3), 100);
    stabilizer.addSample(new THREE.Vector3(0, 0.75, 0.3), 120);
    stabilizer.addSample(new THREE.Vector3(0, 0.75, 0.3), 140);

    // First frame at new position (-0.30) is held as pending jump (rejected as potential spike)
    stabilizer.addSample(new THREE.Vector3(0, 0.75, -0.3), 160);
    expect(stabilizer.getStabilizedPoint(out)).toBe(true);
    expect(out.z).toBeCloseTo(0.3, 2);

    // Second consecutive frame near -0.30 confirms intentional fast pan -> resets window!
    stabilizer.addSample(new THREE.Vector3(0, 0.75, -0.31), 180);
    expect(stabilizer.getStabilizedPoint(out)).toBe(true);
    expect(out.z).toBeCloseTo(-0.305, 2);

    stabilizer.reset();
    expect(stabilizer.getStabilizedPoint(out)).toBe(false);
  });
});
