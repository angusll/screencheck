import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import {
  buildReferenceDeskGroup,
  createDeskPreviewController,
} from '../src/scene/deskPreview';
import {
  computeDeskFrameFromEdgePoints,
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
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

      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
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

      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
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

  it('computes calibrated back-edge frame from front and back desk points and rejects double-taps < 10 cm', () => {
    const front = new THREE.Vector3(0, 0.75, 0.35);
    const back = new THREE.Vector3(0, 0.77, -0.3);
    const frame = computeDeskFrameFromEdgePoints(front, back)!;

    expect(frame).not.toBeNull();
    expect(frame.deskDepthM).toBeCloseTo(0.65, 3);
    expect(frame.backEdgePos.x).toBeCloseTo(0, 4);
    expect(frame.backEdgePos.y).toBeCloseTo(0.76, 4);
    expect(frame.backEdgePos.z).toBeCloseTo(-0.3, 4);
    expect(frame.yawRad).toBeCloseTo(0, 4);

    expect(computeDeskFrameFromEdgePoints(front, new THREE.Vector3(0.02, 0.75, 0.33))).toBeNull();
  });

  it('runs 2-step AR desk calibration, aligns anchor to back edge, and handles cancel cleanly', async () => {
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
        store,
      });

      await ctrl.startSession();
      ctrl.startDeskCalibration();
      expect(store.getState().calibrationStage).toBe('pick-front');

      const makeHitFrame = (x: number, y: number, z: number) =>
        ({
          getViewerPose: () => ({
            transform: { position: { x: 0, y: 1.15, z: 0.5 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
          }),
          getHitTestResults: () => [
            {
              getPose: () => ({
                transform: {
                  position: { x, y, z },
                  matrix: new THREE.Matrix4().makeTranslation(x, y, z).elements,
                },
              }),
            },
          ],
        }) as unknown as XRFrame;

      ctrl.handleFrame(100, makeHitFrame(0, 0.75, 0.32), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('pick-back');

      ctrl.handleFrame(200, makeHitFrame(0, 0.75, -0.32), 0.3);
      expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.64, 2);

      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().deskCalibrated).toBe(true);
      expect(store.getState().deskDepthM).toBeCloseTo(0.64, 2);
      expect(store.getState().arStatus).toBe('placed');
      expect(ctrl.getAnchorGroup().position.z).toBeCloseTo(-0.32, 3);

      ctrl.startDeskCalibration();
      expect(store.getState().calibrationStage).toBe('pick-front');
      ctrl.cancelDeskCalibration();
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().liveMeasureDistanceM).toBeNull();
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('builds dynamic reference desk depth matching calibrated deskDepthM', () => {
    const desk = buildReferenceDeskGroup(0.9);
    const box = new THREE.Box3().setFromObject(desk);
    expect(box.max.z - box.min.z).toBeCloseTo(0.9, 2);
  });

  it('keeps calibration tapeLine unculled, rejects <10cm double-tap, measures shifted monitorLocalZ, and clears calibration on session end/re-place', async () => {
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
        store,
      });

      const tapeLine = scene.getObjectByName('calibration-tape-line')!;
      expect(tapeLine.frustumCulled).toBe(false);

      await ctrl.startSession();
      ctrl.startDeskCalibration();

      const makeHitFrame = (x: number, y: number, z: number) =>
        ({
          getViewerPose: () => ({
            transform: { position: { x: 0, y: 1.05, z: 0.6 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
          }),
          getHitTestResults: () => [
            {
              getPose: () => ({
                transform: {
                  position: { x, y, z },
                  matrix: new THREE.Matrix4().makeTranslation(x, y, z).elements,
                },
              }),
            },
          ],
        }) as unknown as XRFrame;

      // Capture front edge at z = 0.30
      ctrl.handleFrame(100, makeHitFrame(0, 0.75, 0.3), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(true);

      // Double-tap < 10 cm away should return false and stay in pick-back
      ctrl.handleFrame(150, makeHitFrame(0, 0.75, 0.25), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(false);
      expect(store.getState().calibrationStage).toBe('pick-back');

      // Capture valid back edge at z = -0.30 (anchor is at y=0.75, z=-0.30, yaw=0)
      ctrl.handleFrame(200, makeHitFrame(0, 0.75, -0.3), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().deskCalibrated).toBe(true);

      // Viewer at (0, 1.05, 0.60), screen center at anchor (0, 0.75+0.30, -0.30 + 0.20 = -0.10) -> dist = 0.70 m
      ctrl.handleFrame(300, makeHitFrame(0, 0.75, -0.3), 0.3, 0.2);
      expect(store.getState().viewerDistanceM).toBeCloseTo(0.7, 2);

      // Manual placement clears deskCalibrated flag
      expect(ctrl.placeManualAhead(0.7)).toBe(true);
      expect(store.getState().deskCalibrated).toBe(false);

      // Ending session mid-calibration hides pin & tape and resets stage + deskCalibrated
      ctrl.startDeskCalibration();
      ctrl.handleFrame(400, makeHitFrame(0, 0.75, 0.3), 0.3);
      ctrl.captureCalibrationPoint();
      await ctrl.endSession();
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().deskCalibrated).toBe(false);
      expect(scene.getObjectByName('calibration-start-pin')?.visible).toBe(false);
      expect(tapeLine.visible).toBe(false);
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('disposes old desk meshes on setDeskDepthM and measures distance to shifted monitorLocalZ in preview', () => {
    const camera = new THREE.PerspectiveCamera(55, 1, 0.02, 30);
    const domEl = document.createElement('div');
    const scene = new THREE.Scene();
    const preview = createDeskPreviewController(camera, domEl, scene);

    const geomSpy = vi.fn();
    const initialDesk = scene.getObjectByName('reference-desk')!;
    initialDesk.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose = geomSpy;
      }
    });

    preview.setDeskDepthM(0.95);
    expect(geomSpy).toHaveBeenCalled();

    camera.position.set(0, 0.3, 0.8);
    const distZero = preview.updateAndMeasureDistance(new THREE.Vector3(0, 0, 0), 0.3, 0);
    const distShifted = preview.updateAndMeasureDistance(new THREE.Vector3(0, 0, 0), 0.3, -0.2);
    expect(distShifted).toBeGreaterThan(distZero + 0.15);
    preview.dispose();
  });

  it('falls back to 6-DOF phone pose for Set Front/Back Edge when no hit-test ring is locked', async () => {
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
        store,
      });

      await ctrl.startSession();
      ctrl.startDeskCalibration();

      const makeNoHitFrame = (x: number, y: number, z: number) =>
        ({
          getViewerPose: () => ({
            transform: { position: { x, y, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
          }),
          getHitTestResults: () => [],
        }) as unknown as XRFrame;

      // Hold phone at front edge of desk (no hit-test ring at all) -> fallback ring becomes visible & Set Front Edge succeeds!
      ctrl.handleFrame(100, makeNoHitFrame(0, 0.9, 0.35), 0.3);
      const reticle = scene.getObjectByName('ar-reticle')!;
      expect(reticle.visible).toBe(true);
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('pick-back');

      // Move phone 65 cm straight to back edge -> live tape distance updates!
      ctrl.handleFrame(200, makeNoHitFrame(0, 0.9, -0.3), 0.3);
      expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.65, 2);

      // Tap Set Back Edge -> completes calibration & places monitor at back edge!
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().deskCalibrated).toBe(true);
      expect(store.getState().deskDepthM).toBeCloseTo(0.65, 2);
      expect(store.getState().arStatus).toBe('placed');

      // When placed, beforexrselect on overlayRoot is prevented so WebXR never interrupts dragging
      const xrSelectEv = new Event('beforexrselect', { bubbles: true, cancelable: true });
      overlayRoot.dispatchEvent(xrSelectEv);
      expect(xrSelectEv.defaultPrevented).toBe(true);

      // Dragging on the AR viewport moves monitor horizontally (X) and vertically (Y) only; depth stays untouched
      const initialDepth = store.getState().depthOffsetM;
      const initialHeight = store.getState().screenBottomHeightM;
      const down = new MouseEvent('pointerdown', { clientX: 100, clientY: 200, bubbles: true });
      const move = new MouseEvent('pointermove', { clientX: 200, clientY: 120, bubbles: true });
      const up = new MouseEvent('pointerup', { clientX: 200, clientY: 120, bubbles: true });
      overlayRoot.dispatchEvent(down);
      window.dispatchEvent(move);
      window.dispatchEvent(up);

      expect(store.getState().lateralOffsetM).toBeGreaterThan(0.1);
      expect(store.getState().screenBottomHeightM).toBeGreaterThan(initialHeight + 0.05);
      expect(store.getState().depthOffsetM).toBe(initialDepth);
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('locks desk plane from front edge, ignores wall/floor/clutter hits, and ray-projects onto desk plane at back edge', async () => {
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
        store,
      });

      await ctrl.startSession();
      ctrl.startDeskCalibration();

      const makePoseMatrix = (x: number, y: number, z: number, eulerX = 0) => {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(eulerX, 0, 0, 'XYZ'));
        return new THREE.Matrix4()
          .compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1))
          .elements;
      };

      // Step 1: Front edge on horizontal desk plane at (0, 0.75, 0.30)
      const frontFrame = {
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.15, z: 0.7 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        }),
        getHitTestResults: () => [
          {
            getPose: () => ({
              transform: {
                position: { x: 0, y: 0.75, z: 0.3 },
                matrix: makePoseMatrix(0, 0.75, 0.3, 0),
              },
            }),
          },
        ],
      } as unknown as XRFrame;

      ctrl.handleFrame(100, frontFrame, 0.3);
      expect(store.getState().calibrationTrackingQuality).toBe('locked');
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('pick-back');

      // Step 2a: Aiming at back edge hits a vertical wall and a +10 cm clutter object -> both rejected,
      // falls back to exact ray-plane intersection on locked y = 0.75!
      // Viewer at (0, 1.15, 0.10) pitched down 45° along -Z -> ray hits y = 0.75 at z = 0.10 - 0.40 = -0.30 (exact 60 cm depth!)
      const pitchDown45 = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(-Math.PI / 4, 0, 0, 'YXZ'),
      );
      const wallAndClutterFrame = {
        getViewerPose: () => ({
          transform: {
            position: { x: 0, y: 1.15, z: 0.1 },
            orientation: { x: pitchDown45.x, y: pitchDown45.y, z: pitchDown45.z, w: pitchDown45.w },
          },
        }),
        getHitTestResults: () => [
          {
            getPose: () => ({
              transform: {
                position: { x: 0, y: 0.95, z: -0.9 },
                matrix: makePoseMatrix(0, 0.95, -0.9, Math.PI / 2), // vertical wall
              },
            }),
          },
          {
            getPose: () => ({
              transform: {
                position: { x: 0, y: 0.85, z: -0.2 },
                matrix: makePoseMatrix(0, 0.85, -0.2, 0), // +10 cm clutter on desk
              },
            }),
          },
        ],
      } as unknown as XRFrame;

      ctrl.handleFrame(200, wallAndClutterFrame, 0.3);
      expect(store.getState().calibrationTrackingQuality).toBe('plane-projected');
      expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.6, 2);

      // Step 2b: Capture back edge -> exact 0.60 m depth, anchor at (0, 0.75, -0.30)
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().deskDepthM).toBeCloseTo(0.6, 2);
      expect(store.getState().calibrationTrackingQuality).toBe('none');
      expect(ctrl.getAnchorGroup().position.y).toBeCloseTo(0.75, 3);
      expect(ctrl.getAnchorGroup().position.z).toBeCloseTo(-0.3, 3);
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('stabilizes noisy back-edge hits against single-frame spikes and reports estimated quality without surface lock', async () => {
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
      const scene = new THREE.Scene();
      const overlayRoot = document.createElement('div');
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot,
        store,
      });

      await ctrl.startSession();
      ctrl.startDeskCalibration();

      // Without any hit-test surface, tracking quality is 'estimated'
      const noHitFrame = {
        getViewerPose: () => ({
          transform: { position: { x: 0, y: 1.0, z: 0.4 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
        }),
        getHitTestResults: () => [],
      } as unknown as XRFrame;
      ctrl.handleFrame(50, noHitFrame, 0.3);
      expect(store.getState().calibrationTrackingQuality).toBe('estimated');

      const makeHitFrame = (x: number, y: number, z: number) =>
        ({
          getViewerPose: () => ({
            transform: { position: { x: 0, y: 1.15, z: 0.5 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
          }),
          getHitTestResults: () => [
            {
              getPose: () => ({
                transform: {
                  position: { x, y, z },
                  matrix: new THREE.Matrix4().makeTranslation(x, y, z).elements,
                },
              }),
            },
          ],
        }) as unknown as XRFrame;

      // Capture front edge at z = 0.35
      ctrl.handleFrame(100, makeHitFrame(0, 0.75, 0.35), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(true);

      // Feed 3 steady back-edge hits at z = -0.35, then 1 wild outlier spike at z = -0.95 right before tap
      ctrl.handleFrame(140, makeHitFrame(0, 0.75, -0.35), 0.3);
      ctrl.handleFrame(160, makeHitFrame(0, 0.75, -0.352), 0.3);
      ctrl.handleFrame(180, makeHitFrame(0, 0.75, -0.348), 0.3);
      ctrl.handleFrame(200, makeHitFrame(0, 0.75, -0.95), 0.3); // 60 cm spike!

      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().deskDepthM).toBeCloseTo(0.7, 2);
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('pauses AR viewport drag while arOverviewOpen is true and closes overview on re-place', async () => {
    const store = createVisualizerStore();
    const scene = new THREE.Scene();
    const overlayRoot = document.createElement('div');
    const session = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      requestReferenceSpace: vi.fn().mockResolvedValue({}),
      requestHitTestSource: vi.fn().mockResolvedValue({ cancel: vi.fn() }),
      end: vi.fn().mockResolvedValue(undefined),
    };
    const prevXr = Object.getOwnPropertyDescriptor(navigator, 'xr');
    Object.defineProperty(navigator, 'xr', {
      configurable: true,
      value: {
        isSessionSupported: vi.fn().mockResolvedValue(true),
        requestSession: vi.fn().mockResolvedValue(session),
      },
    });
    const fakeRenderer = {
      xr: {
        setReferenceSpaceType: vi.fn(),
        setSession: vi.fn().mockResolvedValue(undefined),
        getReferenceSpace: vi.fn().mockReturnValue({}),
      },
    } as unknown as THREE.WebGLRenderer;

    try {
      const ctrl = createArSessionController({
        renderer: fakeRenderer,
        scene,
        overlayRoot,
        store,
      });
      await ctrl.startSession();
      ctrl.placeManualAhead(0.7);
      expect(overlayRoot.classList.contains('ar-drag-active')).toBe(true);

      // Opening 3D View pauses AR viewport drag
      store.setArOverviewOpen(true);
      expect(overlayRoot.classList.contains('ar-drag-active')).toBe(false);

      const initialLateral = store.getState().lateralOffsetM;
      const downEv = new Event('pointerdown', { bubbles: true }) as PointerEvent;
      Object.defineProperty(downEv, 'clientX', { value: 100 });
      Object.defineProperty(downEv, 'clientY', { value: 100 });
      overlayRoot.dispatchEvent(downEv);
      const moveEv = new Event('pointermove', { bubbles: true }) as PointerEvent;
      Object.defineProperty(moveEv, 'clientX', { value: 220 });
      Object.defineProperty(moveEv, 'clientY', { value: 100 });
      window.dispatchEvent(moveEv);
      expect(store.getState().lateralOffsetM).toBe(initialLateral);

      // Closing 3D View restores AR viewport drag
      store.setArOverviewOpen(false);
      expect(overlayRoot.classList.contains('ar-drag-active')).toBe(true);

      // Re-placing closes 3D View automatically
      store.setArOverviewOpen(true);
      expect(store.getState().arOverviewOpen).toBe(true);
      ctrl.resetToReticleScanning();
      expect(store.getState().arOverviewOpen).toBe(false);

      ctrl.dispose();
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });
});
