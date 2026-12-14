import * as THREE from 'three';

export interface HitCandidate {
  readonly position: THREE.Vector3;
  readonly matrix: ArrayLike<number>;
}

export interface PointStabilizerOptions {
  readonly maxSamples?: number;
  readonly maxAgeMs?: number;
  readonly outlierRadiusM?: number;
  readonly maxJumpResetM?: number;
}

export interface PointStabilizer {
  addSample(point: THREE.Vector3, timeMs: number): void;
  getStabilizedPoint(out: THREE.Vector3): boolean;
  getSampleCount(): number;
  reset(): void;
}

interface TimedSample {
  x: number;
  y: number;
  z: number;
  timeMs: number;
}

const DEFAULT_MIN_UP_DOT = 0.85;
const DEFAULT_MAX_ELEVATION_DIFF_M = 0.035;
const DEFAULT_MIN_RAY_DIST_M = 0.15;
const DEFAULT_MAX_RAY_DIST_M = 3.0;
const MIN_DOWNWARD_RAY_Y = -0.08;

const _rayDir = new THREE.Vector3();

function isFinitePoint(p: THREE.Vector3): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}

/**
 * Checks whether a column-major 4x4 WebXR hit-test pose matrix represents
 * an upward-facing horizontal surface (local +Y axis aligned with world +Y).
 */
export function isHorizontalHitMatrix(
  matrixElements: ArrayLike<number>,
  minUpDot: number = DEFAULT_MIN_UP_DOT,
): boolean {
  if (!matrixElements || matrixElements.length < 7) {
    return false;
  }
  const nx = matrixElements[4];
  const ny = matrixElements[5];
  const nz = matrixElements[6];
  if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
    return false;
  }
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-5) {
    return false;
  }
  return ny / len >= minUpDot;
}

/**
 * Picks the best horizontal surface hit. When lockedPlaneY is set, rejects
 * hits outside ±maxElevationDiffM (filtering out walls, floor, or tall clutter)
 * and chooses the hit closest in elevation to lockedPlaneY.
 */
export function selectBestHorizontalHit<T extends HitCandidate>(
  candidates: readonly T[],
  lockedPlaneY: number | null,
  maxElevationDiffM: number = DEFAULT_MAX_ELEVATION_DIFF_M,
): T | null {
  let best: T | null = null;
  let bestElevationErr = Infinity;

  for (const candidate of candidates) {
    if (!isFinitePoint(candidate.position)) continue;
    if (!isHorizontalHitMatrix(candidate.matrix)) continue;

    if (lockedPlaneY === null || !Number.isFinite(lockedPlaneY)) {
      return candidate;
    }

    const elevationErr = Math.abs(candidate.position.y - lockedPlaneY);
    if (elevationErr <= maxElevationDiffM && elevationErr < bestElevationErr) {
      best = candidate;
      bestElevationErr = elevationErr;
    }
  }

  return best;
}

/**
 * Intersects the viewer's forward center-of-screen ray with the horizontal
 * plane y = planeY. Used for accurate edge targeting when ARCore's plane
 * mesh stops short of a sharp desk edge.
 */
export function intersectViewerRayWithHorizontalPlane(
  viewerPos: THREE.Vector3,
  viewerQuat: THREE.Quaternion,
  planeY: number,
  out: THREE.Vector3,
  minDistM: number = DEFAULT_MIN_RAY_DIST_M,
  maxDistM: number = DEFAULT_MAX_RAY_DIST_M,
): boolean {
  if (!isFinitePoint(viewerPos) || !Number.isFinite(planeY)) {
    return false;
  }
  _rayDir.set(0, 0, -1).applyQuaternion(viewerQuat);
  if (!Number.isFinite(_rayDir.y) || _rayDir.y >= MIN_DOWNWARD_RAY_Y) {
    return false;
  }
  const t = (planeY - viewerPos.y) / _rayDir.y;
  if (!Number.isFinite(t) || t < minDistM || t > maxDistM) {
    return false;
  }
  out.set(
    viewerPos.x + _rayDir.x * t,
    planeY,
    viewerPos.z + _rayDir.z * t,
  );
  return true;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Rolling-window trimmed-median stabilizer for 3D AR hit points.
 * Rejects single-frame outlier spikes while adapting immediately when two
 * consecutive frames confirm a fast pan to a new desk edge.
 */
export function createPointStabilizer(
  options: PointStabilizerOptions = {},
): PointStabilizer {
  const maxSamples = Math.max(1, options.maxSamples ?? 7);
  const maxAgeMs = Math.max(50, options.maxAgeMs ?? 250);
  const outlierRadiusM = Math.max(0.005, options.outlierRadiusM ?? 0.03);
  const maxJumpResetM = Math.max(0.05, options.maxJumpResetM ?? 0.15);

  const samples: TimedSample[] = [];
  let pendingJump: TimedSample | null = null;
  const currentMed = new THREE.Vector3();

  function prune(nowMs: number): void {
    while (samples.length > 0 && nowMs - samples[0].timeMs > maxAgeMs) {
      samples.shift();
    }
    while (samples.length > maxSamples) {
      samples.shift();
    }
  }

  function computeMedian(out: THREE.Vector3): boolean {
    if (samples.length === 0) return false;
    if (samples.length === 1) {
      out.set(samples[0].x, samples[0].y, samples[0].z);
      return true;
    }
    out.set(
      median(samples.map((s) => s.x)),
      median(samples.map((s) => s.y)),
      median(samples.map((s) => s.z)),
    );
    return true;
  }

  return {
    addSample(point: THREE.Vector3, timeMs: number): void {
      if (!isFinitePoint(point) || !Number.isFinite(timeMs)) {
        return;
      }
      prune(timeMs);

      const incoming: TimedSample = {
        x: point.x,
        y: point.y,
        z: point.z,
        timeMs,
      };

      if (samples.length >= 2 && computeMedian(currentMed)) {
        const jumpDist = Math.hypot(
          incoming.x - currentMed.x,
          incoming.y - currentMed.y,
          incoming.z - currentMed.z,
        );
        if (jumpDist > maxJumpResetM) {
          if (
            pendingJump &&
            timeMs - pendingJump.timeMs <= maxAgeMs &&
            Math.hypot(
              incoming.x - pendingJump.x,
              incoming.y - pendingJump.y,
              incoming.z - pendingJump.z,
            ) <= maxJumpResetM
          ) {
            // Two consecutive samples confirm an intentional fast pan
            samples.length = 0;
            samples.push(pendingJump, incoming);
            pendingJump = null;
            return;
          }
          // Single-frame outlier spike: hold as pending, do not corrupt window
          pendingJump = incoming;
          return;
        }
      }

      pendingJump = null;
      samples.push(incoming);
      if (samples.length > maxSamples) {
        samples.shift();
      }
    },

    getStabilizedPoint(out: THREE.Vector3): boolean {
      if (!computeMedian(currentMed)) {
        return false;
      }
      if (samples.length === 1) {
        out.copy(currentMed);
        return true;
      }

      let sumX = 0;
      let sumY = 0;
      let sumZ = 0;
      let count = 0;
      for (const s of samples) {
        const dist = Math.hypot(
          s.x - currentMed.x,
          s.y - currentMed.y,
          s.z - currentMed.z,
        );
        if (dist <= outlierRadiusM) {
          sumX += s.x;
          sumY += s.y;
          sumZ += s.z;
          count += 1;
        }
      }

      if (count === 0) {
        const latest = samples[samples.length - 1];
        out.set(latest.x, latest.y, latest.z);
      } else {
        out.set(sumX / count, sumY / count, sumZ / count);
      }
      return true;
    },

    getSampleCount(): number {
      return samples.length;
    },

    reset(): void {
      samples.length = 0;
      pendingJump = null;
    },
  };
}
