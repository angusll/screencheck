import * as THREE from 'three';
import { disposeObject3D } from '../scene/monitorMesh';
import type { VisualizerStore } from '../state/store';

export interface AnchorPose {
  readonly position: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };
  readonly yawRad: number;
}

export interface ArSessionController {
  detectSupport(): Promise<'ready' | 'unsupported' | 'insecure-context'>;
  startSession(): Promise<void>;
  endSession(): Promise<void>;
  placeManualAhead(distanceM?: number): boolean;
  resetToReticleScanning(): void;
  handleFrame(
    timestamp: number,
    frame: XRFrame | undefined,
    screenCenterOffsetY: number,
  ): void;
  getAnchorGroup(): THREE.Group;
  dispose(): void;
}

const DEFAULT_MANUAL_FORWARD_M = 0.7;
const MANUAL_DESK_DROP_M = 0.35;
const SLOW_SCAN_THRESHOLD_MS = 3000;

export function computeForwardManualAnchorPose(
  viewerPos: THREE.Vector3,
  viewerQuat: THREE.Quaternion,
  forwardDistanceM: number = DEFAULT_MANUAL_FORWARD_M,
): AnchorPose {
  const safeDistance =
    Number.isFinite(forwardDistanceM) && forwardDistanceM > 0.1
      ? forwardDistanceM
      : DEFAULT_MANUAL_FORWARD_M;

  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(viewerQuat);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) {
    forward.set(0, 0, -1);
  } else {
    forward.normalize();
  }

  const x = viewerPos.x + forward.x * safeDistance;
  const y = viewerPos.y - MANUAL_DESK_DROP_M;
  const z = viewerPos.z + forward.z * safeDistance;

  // Monitor local +Z faces back toward viewer along -forward
  const yawRad = Math.atan2(-forward.x, -forward.z);

  return {
    position: { x, y, z },
    yawRad,
  };
}

function createReticleMesh(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'ar-reticle';
  group.matrixAutoUpdate = false;
  group.visible = false;

  const ringGeom = new THREE.RingGeometry(0.055, 0.075, 32);
  ringGeom.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
  });
  group.add(new THREE.Mesh(ringGeom, ringMat));

  const dotGeom = new THREE.CircleGeometry(0.012, 16);
  dotGeom.rotateX(-Math.PI / 2);
  const dotMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    side: THREE.DoubleSide,
  });
  group.add(new THREE.Mesh(dotGeom, dotMat));

  return group;
}

export function createArSessionController(options: {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  overlayRoot: HTMLElement;
  store: VisualizerStore;
}): ArSessionController {
  const { renderer, scene, overlayRoot, store } = options;

  const anchorGroup = new THREE.Group();
  anchorGroup.name = 'monitor-anchor';
  scene.add(anchorGroup);

  const reticle = createReticleMesh();
  scene.add(reticle);

  let activeSession: XRSession | null = null;
  let isStarting = false;
  let hitTestSource: XRHitTestSource | null = null;
  let isPlaced = false;
  let hasReceivedHit = false;
  let scanStartMs = 0;
  let isDraggingOnPlane = false;
  let lastReportedDistCm = -1;

  const lastViewerPos = new THREE.Vector3(0, 1.15, 0);
  const lastViewerQuat = new THREE.Quaternion();
  const reticlePosition = new THREE.Vector3();
  const screenCenterWorld = new THREE.Vector3();

  function faceViewerHorizontally(anchorPos: THREE.Vector3): number {
    const dx = lastViewerPos.x - anchorPos.x;
    const dz = lastViewerPos.z - anchorPos.z;
    if (dx * dx + dz * dz < 1e-6) {
      return 0;
    }
    return Math.atan2(dx, dz);
  }

  function placeAtReticle(): void {
    if (!reticle.visible) return;
    reticlePosition.setFromMatrixPosition(reticle.matrix);
    anchorGroup.position.copy(reticlePosition);
    anchorGroup.rotation.set(0, faceViewerHorizontally(reticlePosition), 0);
    anchorGroup.visible = true;
    reticle.visible = false;
    isPlaced = true;
    lastReportedDistCm = -1;
    store.setArSessionState(true, 'placed');
  }

  function onSessionSelect(): void {
    if (!activeSession) return;
    if (!isPlaced && reticle.visible) {
      placeAtReticle();
    }
  }

  function onSessionSelectStart(): void {
    if (!activeSession || !isPlaced) return;
    isDraggingOnPlane = true;
  }

  function onSessionSelectEnd(): void {
    isDraggingOnPlane = false;
  }

  function onSessionEnd(): void {
    if (hitTestSource) {
      try {
        hitTestSource.cancel();
      } catch {
        // Ignore if session already terminated
      }
      hitTestSource = null;
    }
    if (activeSession) {
      activeSession.removeEventListener('select', onSessionSelect);
      activeSession.removeEventListener('selectstart', onSessionSelectStart);
      activeSession.removeEventListener('selectend', onSessionSelectEnd);
      activeSession.removeEventListener('end', onSessionEnd);
      activeSession = null;
    }
    isPlaced = false;
    hasReceivedHit = false;
    isDraggingOnPlane = false;
    lastReportedDistCm = -1;
    reticle.visible = false;

    // Restore anchor to origin for 3D virtual desk preview
    anchorGroup.position.set(0, 0, 0);
    anchorGroup.rotation.set(0, 0, 0);
    anchorGroup.visible = true;
    store.setArSessionState(false, 'ready');
  }

  async function detectSupport(): Promise<'ready' | 'unsupported' | 'insecure-context'> {
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      store.setArSessionState(false, 'insecure-context');
      return 'insecure-context';
    }
    if (typeof navigator === 'undefined' || !navigator.xr) {
      store.setArSessionState(false, 'unsupported');
      return 'unsupported';
    }
    try {
      const supported = await navigator.xr.isSessionSupported('immersive-ar');
      const status = supported ? 'ready' : 'unsupported';
      store.setArSessionState(false, status);
      return status;
    } catch {
      store.setArSessionState(false, 'unsupported');
      return 'unsupported';
    }
  }

  async function startSession(): Promise<void> {
    if (activeSession || isStarting) return;
    if (typeof navigator === 'undefined' || !navigator.xr) {
      store.setArSessionState(false, 'unsupported');
      return;
    }

    isStarting = true;
    let session: XRSession | null = null;
    try {
      const sessionInit: XRSessionInit = {
        requiredFeatures: ['local'],
        optionalFeatures: ['hit-test', 'dom-overlay'],
        domOverlay: { root: overlayRoot },
      };

      session = await navigator.xr.requestSession('immersive-ar', sessionInit);
      activeSession = session;
      isPlaced = false;
      hasReceivedHit = false;
      isDraggingOnPlane = false;
      lastReportedDistCm = -1;
      scanStartMs = performance.now();
      anchorGroup.visible = false;
      reticle.visible = false;

      session.addEventListener('select', onSessionSelect);
      session.addEventListener('selectstart', onSessionSelectStart);
      session.addEventListener('selectend', onSessionSelectEnd);
      session.addEventListener('end', onSessionEnd);

      renderer.xr.setReferenceSpaceType('local');
      await renderer.xr.setSession(session);

      try {
        const viewerSpace = await session.requestReferenceSpace('viewer');
        if (typeof session.requestHitTestSource === 'function') {
          hitTestSource = (await session.requestHitTestSource({ space: viewerSpace })) ?? null;
        }
      } catch {
        hitTestSource = null;
      }

      store.setArSessionState(true, 'scanning');
    } catch (error) {
      if (session) {
        session.removeEventListener('select', onSessionSelect);
        session.removeEventListener('selectstart', onSessionSelectStart);
        session.removeEventListener('selectend', onSessionSelectEnd);
        session.removeEventListener('end', onSessionEnd);
        await session.end().catch(() => {});
      }
      activeSession = null;
      hitTestSource = null;
      isPlaced = false;
      isDraggingOnPlane = false;
      lastReportedDistCm = -1;
      reticle.visible = false;
      anchorGroup.position.set(0, 0, 0);
      anchorGroup.rotation.set(0, 0, 0);
      anchorGroup.visible = true;
      throw error;
    } finally {
      isStarting = false;
    }
  }

  async function endSession(): Promise<void> {
    if (!activeSession) return;
    await activeSession.end();
  }

  function placeManualAhead(distanceM: number = DEFAULT_MANUAL_FORWARD_M): boolean {
    if (!activeSession) {
      return false;
    }
    const pose = computeForwardManualAnchorPose(lastViewerPos, lastViewerQuat, distanceM);
    anchorGroup.position.set(pose.position.x, pose.position.y, pose.position.z);
    anchorGroup.rotation.set(0, pose.yawRad, 0);
    anchorGroup.visible = true;
    reticle.visible = false;
    isPlaced = true;
    lastReportedDistCm = -1;
    store.setArSessionState(true, 'placed');
    return true;
  }

  function resetToReticleScanning(): void {
    isPlaced = false;
    hasReceivedHit = false;
    isDraggingOnPlane = false;
    lastReportedDistCm = -1;
    scanStartMs = performance.now();
    reticle.visible = false;
    if (activeSession) {
      anchorGroup.visible = false;
      store.setViewerDistanceM(null);
      store.setArSessionState(true, 'scanning');
    }
  }

  function handleFrame(
    timestamp: number,
    frame: XRFrame | undefined,
    screenCenterOffsetY: number,
  ): void {
    if (!frame || !activeSession) return;
    const refSpace = renderer.xr.getReferenceSpace();
    if (!refSpace) return;

    const viewerPose = frame.getViewerPose(refSpace);
    if (viewerPose) {
      const { position, orientation } = viewerPose.transform;
      lastViewerPos.set(position.x, position.y, position.z);
      lastViewerQuat.set(orientation.x, orientation.y, orientation.z, orientation.w);
    }

    if (hitTestSource && (!isPlaced || isDraggingOnPlane)) {
      const hitResults = frame.getHitTestResults(hitTestSource);
      if (hitResults.length > 0) {
        const hitPose = hitResults[0].getPose(refSpace);
        if (hitPose) {
          hasReceivedHit = true;
          if (!isPlaced) {
            reticle.visible = true;
            reticle.matrix.fromArray(hitPose.transform.matrix);
            if (store.getState().arStatus === 'scanning-slow') {
              store.setArSessionState(true, 'scanning');
            }
          } else if (isDraggingOnPlane) {
            reticlePosition.set(
              hitPose.transform.position.x,
              hitPose.transform.position.y,
              hitPose.transform.position.z,
            );
            anchorGroup.position.copy(reticlePosition);
          }
        }
      } else if (!isPlaced) {
        reticle.visible = false;
      }
    }

    if (!isPlaced && !hasReceivedHit) {
      const now = timestamp > 0 ? timestamp : performance.now();
      if (now - scanStartMs >= SLOW_SCAN_THRESHOLD_MS && store.getState().arStatus === 'scanning') {
        store.setArSessionState(true, 'scanning-slow');
      }
    }

    if (isPlaced && viewerPose) {
      screenCenterWorld.set(
        anchorGroup.position.x,
        anchorGroup.position.y + screenCenterOffsetY,
        anchorGroup.position.z,
      );
      const distM = lastViewerPos.distanceTo(screenCenterWorld);
      const distCm = Math.round(distM * 100);
      if (distCm !== lastReportedDistCm) {
        lastReportedDistCm = distCm;
        store.setViewerDistanceM(distM);
      }
    }
  }

  return {
    detectSupport,
    startSession,
    endSession,
    placeManualAhead,
    resetToReticleScanning,
    handleFrame,
    getAnchorGroup(): THREE.Group {
      return anchorGroup;
    },
    dispose(): void {
      if (activeSession) {
        void activeSession.end().catch(() => {});
      }
      scene.remove(reticle);
      scene.remove(anchorGroup);
      disposeObject3D(reticle);
    },
  };
}
