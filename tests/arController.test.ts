import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import { buildReferenceDeskGroup } from '../src/scene/deskPreview';
import {
  computeForwardManualAnchorPose,
  createArSessionController,
} from '../src/xr/arController';

function createMockXrSession() {
  const listeners = new Map<string, Set<() => void>>();
  const session = {
    addEventListener: vi.fn((type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn);
    }),
    emit(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
    requestReferenceSpace: vi.fn(async () => ({})),
    requestHitTestSource: vi.fn(async () => ({ cancel: vi.fn() })),
    end: vi.fn(async () => {
      session.emit('end');
    }),
  };
  return session;
}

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

  it('reports insecure-context when window.isSecureContext is false', async () => {
    const prev = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true });
    try {
      const store = createVisualizerStore();
      const renderer = { xr: { enabled: true } } as unknown as THREE.WebGLRenderer;
      const ctrl = createArSessionController({
        renderer,
        scene: new THREE.Scene(),
        overlayRoot: document.createElement('div'),
        store,
      });
      expect(await ctrl.detectSupport()).toBe('insecure-context');
      expect(store.getState().arStatus).toBe('insecure-context');
    } finally {
      if (prev) Object.defineProperty(window, 'isSecureContext', prev);
    }
  });

  it('transitions to scanning-slow after 3s without hits, drags via selectstart/selectend, throttles distance, and resets on session end', async () => {
    const mockSession = createMockXrSession();
    const prevXr = Object.getOwnPropertyDescriptor(navigator, 'xr');
    Object.defineProperty(navigator, 'xr', {
      value: {
        isSessionSupported: vi.fn(async () => true),
        requestSession: vi.fn(async () => mockSession),
      },
      configurable: true,
    });

    try {
      const store = createVisualizerStore();
      const refSpace = {};
      const renderer = {
        xr: {
          enabled: true,
          setReferenceSpaceType: vi.fn(),
          setSession: vi.fn(async () => {}),
          getReferenceSpace: vi.fn(() => refSpace),
        },
      } as unknown as THREE.WebGLRenderer;

      const ctrl = createArSessionController({
        renderer,
        scene: new THREE.Scene(),
        overlayRoot: document.createElement('div'),
        store,
      });

      await ctrl.startSession();
      expect(store.getState().arStatus).toBe('scanning');

      // 3.5s elapsed with zero hit-test results -> scanning-slow
      const emptyFrame = {
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.15, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        }),
        getHitTestResults: () => [],
      } as unknown as XRFrame;
      ctrl.handleFrame(performance.now() + 3500, emptyFrame, 0.3);
      expect(store.getState().arStatus).toBe('scanning-slow');

      // Manual placement works and sets placed
      expect(ctrl.placeManualAhead(0.7)).toBe(true);
      expect(store.getState().arStatus).toBe('placed');

      // Dragging via XR selectstart / selectend repositions anchor on hit plane
      mockSession.emit('selectstart');
      const dragFrame = {
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.15, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        }),
        getHitTestResults: () => [
          {
            getPose: () => ({
              transform: {
                position: { x: 0.25, y: 0.78, z: -0.65 },
                matrix: new Float32Array(16),
              },
            }),
          },
        ],
      } as unknown as XRFrame;
      ctrl.handleFrame(performance.now() + 3600, dragFrame, 0.3);
      expect(ctrl.getAnchorGroup().position.x).toBeCloseTo(0.25, 3);
      mockSession.emit('selectend');

      // Sub-centimeter viewer jitter should not spam store listeners
      const listener = vi.fn();
      const unsub = store.subscribe(listener);
      const jitterFrame = {
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.151, z: 0.001 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        }),
        getHitTestResults: () => [],
      } as unknown as XRFrame;
      ctrl.handleFrame(performance.now() + 3700, jitterFrame, 0.3);
      expect(listener).not.toHaveBeenCalled();
      unsub();

      // Ending session restores anchor to origin
      await ctrl.endSession();
      expect(ctrl.getAnchorGroup().position.length()).toBe(0);
      expect(ctrl.getAnchorGroup().visible).toBe(true);
    } finally {
      if (prevXr) {
        Object.defineProperty(navigator, 'xr', prevXr);
      } else {
        delete (navigator as unknown as Record<string, unknown>).xr;
      }
    }
  });

  it('recovers cleanly if renderer.xr.setSession rejects during startSession', async () => {
    const mockSession = createMockXrSession();
    const prevXr = Object.getOwnPropertyDescriptor(navigator, 'xr');
    Object.defineProperty(navigator, 'xr', {
      value: {
        isSessionSupported: vi.fn(async () => true),
        requestSession: vi.fn(async () => mockSession),
      },
      configurable: true,
    });

    try {
      const store = createVisualizerStore();
      const renderer = {
        xr: {
          enabled: true,
          setReferenceSpaceType: vi.fn(),
          setSession: vi.fn(async () => {
            throw new Error('XR init failed');
          }),
          getReferenceSpace: vi.fn(() => null),
        },
      } as unknown as THREE.WebGLRenderer;

      const ctrl = createArSessionController({
        renderer,
        scene: new THREE.Scene(),
        overlayRoot: document.createElement('div'),
        store,
      });

      await expect(ctrl.startSession()).rejects.toThrow('XR init failed');
      expect(mockSession.end).toHaveBeenCalledTimes(1);
      expect(ctrl.getAnchorGroup().visible).toBe(true);
    } finally {
      if (prevXr) {
        Object.defineProperty(navigator, 'xr', prevXr);
      } else {
        delete (navigator as unknown as Record<string, unknown>).xr;
      }
    }
  });
});
