import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import { buildReferenceDeskGroup } from '../src/scene/deskPreview';
import {
  computeForwardManualAnchorPose,
  createArSessionController,
} from '../src/xr/arController';

describe('arController & deskPreview', () => {
  it('projects manual 70 cm placement horizontally level ahead of tilted phone camera and faces viewer', () => {
    const viewerPos = new THREE.Vector3(0, 1.15, 0);
    // Camera pitched downward -25 deg looking at desk, yawed 0 deg (looking down -Z)
    const viewerQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-THREE.MathUtils.degToRad(25), 0, 0, 'YXZ'),
    );
    const pose = computeForwardManualAnchorPose(viewerPos, viewerQuat, 0.7);

    expect(pose.position.x).toBeCloseTo(0, 4);
    expect(pose.position.z).toBeCloseTo(-0.7, 3);
    // Dropped slightly below eye level (~desk height offset -0.35 m) so monitor sits at natural desk level
    expect(pose.position.y).toBeCloseTo(1.15 - 0.35, 3);
    // Monitor +Z faces back toward viewer at z = 0 -> yaw = 0
    expect(pose.yawRad).toBeCloseTo(0, 4);
  });

  it('reports unsupported cleanly when navigator.xr is absent and builds 1.40 x 0.70 m virtual desk', async () => {
    const store = createVisualizerStore();
    const renderer = { xr: { enabled: true, getSession: () => null } } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const overlayRoot = document.createElement('div');

    const ctrl = createArSessionController({ renderer, scene, overlayRoot, store });
    const status = await ctrl.detectSupport();
    expect(['unsupported', 'insecure-context']).toContain(status);

    const desk = buildReferenceDeskGroup();
    const box = new THREE.Box3().setFromObject(desk);
    expect(box.max.x - box.min.x).toBeCloseTo(1.4, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(0.7, 2);
  });
});
