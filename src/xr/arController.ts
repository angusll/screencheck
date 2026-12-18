import * as THREE from 'three';
import { clampDeskDepthMeters } from '../domain/monitors';
import { disposeObject3D } from '../scene/monitorMesh';
import type {
  CalibrationStage,
  CalibrationTrackingQuality,
  VisualizerStore,
} from '../state/store';
import {
  type HitCandidate,
  createPointStabilizer,
  intersectViewerRayWithHorizontalPlane,
  selectBestHorizontalHit,
} from './measurementFilter';

export interface AnchorPose {
  readonly position: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };
  readonly yawRad: number;
}

export interface CalibratedDeskFrame {
  readonly backEdgePos: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  };
  readonly yawRad: number;
  readonly deskDepthM: number;
}

export interface ArSessionController {
  detectSupport(): Promise<'ready' | 'unsupported' | 'insecure-context'>;
  startSession(): Promise<void>;
  endSession(): Promise<void>;
  placeManualAhead(distanceM?: number): boolean;
  resetToReticleScanning(): void;
  startDeskCalibration(): void;
  captureCalibrationPoint(): boolean;
  cancelDeskCalibration(): void;
  handleFrame(
    timestamp: number,
    frame: XRFrame | undefined,
    screenCenterOffsetY: number,
    monitorLocalZ?: number,
    monitorLocalX?: number,
  ): void;
  getAnchorGroup(): THREE.Group;
  dispose(): void;
}

const DEFAULT_MANUAL_FORWARD_M = 0.7;
const MANUAL_DESK_DROP_M = 0.35;
const SLOW_SCAN_THRESHOLD_MS = 3000;
const MIN_CALIBRATION_SPAN_M = 0.1;
const HIT_GRACE_MS = 1000;
const DRAG_METERS_PER_PX = 0.0018;

export function computeDeskFrameFromEdgePoints(
  frontPoint: THREE.Vector3,
  backPoint: THREE.Vector3,
): CalibratedDeskFrame | null {
  const dx = frontPoint.x - backPoint.x;
  const dz = frontPoint.z - backPoint.z;
  const rawDist = Math.hypot(dx, dz);
  if (!Number.isFinite(rawDist) || rawDist < MIN_CALIBRATION_SPAN_M) {
    return null;
  }

  return {
    backEdgePos: {
      x: backPoint.x,
      y: (frontPoint.y + backPoint.y) / 2,
      z: backPoint.z,
    },
    yawRad: Math.atan2(dx, dz),
    deskDepthM: clampDeskDepthMeters(rawDist),
  };
}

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

const RETICLE_COLOR_LOCKED = 0x38bdf8;
const RETICLE_COLOR_ESTIMATED = 0xf59e0b;

function createReticleMesh(): { group: THREE.Group; ringMat: THREE.MeshBasicMaterial } {
  const group = new THREE.Group();
  group.name = 'ar-reticle';
  group.matrixAutoUpdate = false;
  group.visible = false;

  const ringGeom = new THREE.RingGeometry(0.055, 0.075, 32);
  ringGeom.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: RETICLE_COLOR_LOCKED,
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

  return { group, ringMat };
}

function createCalibrationPinMesh(): THREE.Mesh {
  const geom = new THREE.CircleGeometry(0.02, 20);
  geom.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = 'calibration-start-pin';
  mesh.visible = false;
  return mesh;
}

function createCalibrationTapeLine(): THREE.Line {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.95,
  });
  const line = new THREE.Line(geom, mat);
  line.name = 'calibration-tape-line';
  line.frustumCulled = false;
  line.visible = false;
  return line;
}

function createDeskEdgeGuides(deskDepthM: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'calibrated-desk-guides';
  const halfSpanX = 0.6;
  const y = 0.0015;

  const backGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-halfSpanX, y, 0),
    new THREE.Vector3(halfSpanX, y, 0),
  ]);
  const backMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.8,
  });
  group.add(new THREE.Line(backGeom, backMat));

  const frontGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-halfSpanX, y, deskDepthM),
    new THREE.Vector3(halfSpanX, y, deskDepthM),
  ]);
  const frontMat = new THREE.LineBasicMaterial({
    color: 0x94a3b8,
    transparent: true,
    opacity: 0.6,
  });
  group.add(new THREE.Line(frontGeom, frontMat));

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

  const { group: reticle, ringMat: reticleRingMat } = createReticleMesh();
  scene.add(reticle);

  const startPin = createCalibrationPinMesh();
  scene.add(startPin);

  const tapeLine = createCalibrationTapeLine();
  scene.add(tapeLine);

  let deskGuidesGroup: THREE.Group | null = null;
  let activeSession: XRSession | null = null;
  let isStarting = false;
  let hitTestSource: XRHitTestSource | null = null;
  let isPlaced = false;
  let hasReceivedHit = false;
  let scanStartMs = 0;
  let isDraggingOnPlane = false;
  let isViewportDragging = false;
  let activePointerId: number | null = null;
  let lastDragX = 0;
  let lastDragY = 0;
  let lastReportedDistCm = -1;

  function syncOverlayDragMode(): void {
    const canDrag =
      activeSession !== null &&
      isPlaced &&
      calibrationStage === 'idle' &&
      !store.getState().arOverviewOpen;
    overlayRoot.classList.toggle('ar-drag-active', canDrag);
    if (!canDrag) {
      isViewportDragging = false;
      activePointerId = null;
    }
  }

  const unsubscribeStore = store.subscribe(() => {
    syncOverlayDragMode();
  });
  let calibrationStage: CalibrationStage = 'idle';
  let frontEdgePoint: THREE.Vector3 | null = null;
  let lastMeasuredCm = -1;
  let lastValidHitTimeMs = 0;
  let lastFrameNowMs = 0;
  let lockedDeskPlaneY: number | null = null;
  let currentTrackingQuality: CalibrationTrackingQuality = 'none';
  const calibrationStabilizer = createPointStabilizer();

  const lastViewerPos = new THREE.Vector3(0, 1.15, 0);
  const lastViewerQuat = new THREE.Quaternion();
  const lastValidHitPos = new THREE.Vector3();
  const reticlePosition = new THREE.Vector3();
  const screenCenterWorld = new THREE.Vector3();
  const lookDir = new THREE.Vector3();
  const hitPosScratch = new THREE.Vector3();
  const rayIntersectScratch = new THREE.Vector3();

  function setReticleQuality(quality: CalibrationTrackingQuality): void {
    currentTrackingQuality = quality;
    reticleRingMat.color.setHex(
      quality === 'estimated' ? RETICLE_COLOR_ESTIMATED : RETICLE_COLOR_LOCKED,
    );
  }

  function clearDeskGuides(): void {
    if (deskGuidesGroup) {
      anchorGroup.remove(deskGuidesGroup);
      disposeObject3D(deskGuidesGroup);
      deskGuidesGroup = null;
    }
  }

  function clearCalibrationVisuals(): void {
    calibrationStage = 'idle';
    frontEdgePoint = null;
    lastMeasuredCm = -1;
    calibrationStabilizer.reset();
    setReticleQuality('none');
    startPin.visible = false;
    tapeLine.visible = false;
  }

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
    clearDeskGuides();
    anchorGroup.position.copy(reticlePosition);
    anchorGroup.rotation.set(0, faceViewerHorizontally(reticlePosition), 0);
    anchorGroup.visible = true;
    reticle.visible = false;
    isPlaced = true;
    lastReportedDistCm = -1;
    syncOverlayDragMode();
    store.setDeskDepthM(store.getState().deskDepthM, false);
    store.setArSessionState(true, 'placed');
  }

  function startDeskCalibration(): void {
    if (!activeSession) return;
    calibrationStage = 'pick-front';
    frontEdgePoint = null;
    lastMeasuredCm = -1;
    isDraggingOnPlane = false;
    calibrationStabilizer.reset();
    setReticleQuality('none');
    startPin.visible = false;
    tapeLine.visible = false;
    syncOverlayDragMode();
    store.setCalibrationState('pick-front', null, null, 'none');
  }

  function computeFallbackCalibrationPoint(target: THREE.Vector3): void {
    const deskY =
      lockedDeskPlaneY !== null
        ? lockedDeskPlaneY
        : frontEdgePoint
          ? frontEdgePoint.y
          : lastValidHitTimeMs > 0
            ? lastValidHitPos.y
            : isPlaced
              ? anchorGroup.position.y
              : lastViewerPos.y - MANUAL_DESK_DROP_M;

    if (intersectViewerRayWithHorizontalPlane(lastViewerPos, lastViewerQuat, deskY, target)) {
      return;
    }

    // Phone held nearly level: project 60 cm horizontally ahead on the desk plane
    lookDir.set(0, 0, -1).applyQuaternion(lastViewerQuat);
    lookDir.y = 0;
    if (lookDir.lengthSq() < 1e-6) {
      lookDir.set(0, 0, -1);
    } else {
      lookDir.normalize();
    }
    target.set(
      lastViewerPos.x + lookDir.x * 0.6,
      deskY,
      lastViewerPos.z + lookDir.z * 0.6,
    );
  }

  function getCalibrationPoint(target: THREE.Vector3): void {
    if (
      (currentTrackingQuality === 'locked' || currentTrackingQuality === 'plane-projected') &&
      calibrationStabilizer.getStabilizedPoint(target)
    ) {
      if (calibrationStage === 'pick-back' && frontEdgePoint) {
        target.y = frontEdgePoint.y;
      }
      return;
    }
    if (reticle.visible) {
      target.setFromMatrixPosition(reticle.matrix);
      return;
    }
    const referenceNowMs = lastFrameNowMs > 0 ? lastFrameNowMs : performance.now();
    if (lastValidHitTimeMs > 0 && referenceNowMs - lastValidHitTimeMs <= HIT_GRACE_MS) {
      target.copy(lastValidHitPos);
      return;
    }
    computeFallbackCalibrationPoint(target);
  }

  function updateLiveTapeToPoint(point: THREE.Vector3): void {
    if (!frontEdgePoint) return;
    const posAttr = tapeLine.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setXYZ(0, frontEdgePoint.x, frontEdgePoint.y + 0.003, frontEdgePoint.z);
    posAttr.setXYZ(1, point.x, point.y + 0.003, point.z);
    posAttr.needsUpdate = true;
    tapeLine.visible = true;

    const distM = Math.hypot(point.x - frontEdgePoint.x, point.z - frontEdgePoint.z);
    const distCm = Math.round(distM * 100);
    if (
      distCm !== lastMeasuredCm ||
      store.getState().calibrationTrackingQuality !== currentTrackingQuality
    ) {
      lastMeasuredCm = distCm;
      store.setCalibrationState('pick-back', distM, null, currentTrackingQuality);
    }
  }

  function captureCalibrationPoint(): boolean {
    if (!activeSession || calibrationStage === 'idle') {
      return false;
    }

    getCalibrationPoint(reticlePosition);

    if (calibrationStage === 'pick-front') {
      frontEdgePoint = reticlePosition.clone();
      if (currentTrackingQuality === 'locked' || currentTrackingQuality === 'plane-projected') {
        lockedDeskPlaneY = frontEdgePoint.y;
      }
      calibrationStabilizer.reset();
      startPin.position.set(frontEdgePoint.x, frontEdgePoint.y + 0.002, frontEdgePoint.z);
      startPin.visible = true;
      calibrationStage = 'pick-back';
      lastMeasuredCm = 0;
      store.setCalibrationState('pick-back', 0, null, currentTrackingQuality);
      return true;
    }

    if (calibrationStage === 'pick-back' && frontEdgePoint) {
      const frame = computeDeskFrameFromEdgePoints(frontEdgePoint, reticlePosition);
      if (!frame) {
        store.setCalibrationState(
          'pick-back',
          store.getState().liveMeasureDistanceM,
          'Move at least 10 cm toward the back edge before tapping Set Back Edge.',
          currentTrackingQuality,
        );
        return false;
      }
      clearDeskGuides();
      anchorGroup.position.set(
        frame.backEdgePos.x,
        frame.backEdgePos.y,
        frame.backEdgePos.z,
      );
      anchorGroup.rotation.set(0, frame.yawRad, 0);
      deskGuidesGroup = createDeskEdgeGuides(frame.deskDepthM);
      anchorGroup.add(deskGuidesGroup);
      anchorGroup.visible = true;
      reticle.visible = false;
      isPlaced = true;
      lastReportedDistCm = -1;
      clearCalibrationVisuals();
      syncOverlayDragMode();
      store.setDeskDepthM(frame.deskDepthM, true);
      store.setCalibrationState('idle', null, null, 'none');
      store.setArSessionState(true, 'placed');
      return true;
    }

    return false;
  }

  function cancelDeskCalibration(): void {
    clearCalibrationVisuals();
    if (isPlaced) {
      reticle.visible = false;
    }
    syncOverlayDragMode();
    store.setCalibrationState('idle', null);
  }

  function onSessionSelect(): void {
    if (!activeSession) return;
    if (calibrationStage !== 'idle') {
      captureCalibrationPoint();
      return;
    }
    if (!isPlaced && reticle.visible) {
      placeAtReticle();
    }
  }

  function onSessionSelectStart(): void {
    const state = store.getState();
    if (
      !activeSession ||
      !isPlaced ||
      calibrationStage !== 'idle' ||
      state.deskCalibrated ||
      state.arOverviewOpen
    ) {
      return;
    }
    isDraggingOnPlane = true;
  }

  function onSessionSelectEnd(): void {
    isDraggingOnPlane = false;
  }

  function isHudTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      Boolean(target.closest('.hud-panel, .hud-modal-backdrop'))
    );
  }

  function onOverlayBeforeXrSelect(event: Event): void {
    if (
      activeSession &&
      isPlaced &&
      calibrationStage === 'idle' &&
      !store.getState().arOverviewOpen
    ) {
      event.preventDefault();
    }
  }

  function onViewportPointerDown(event: PointerEvent): void {
    if (
      !activeSession ||
      !isPlaced ||
      calibrationStage !== 'idle' ||
      store.getState().arOverviewOpen
    ) {
      return;
    }
    if (isHudTarget(event.target)) return;
    isViewportDragging = true;
    activePointerId = event.pointerId ?? null;
    lastDragX = event.clientX;
    lastDragY = event.clientY;
    if (
      activePointerId !== null &&
      typeof overlayRoot.setPointerCapture === 'function'
    ) {
      try {
        overlayRoot.setPointerCapture(activePointerId);
      } catch {
        // Synthetic events or unsupported pointer capture
      }
    }
  }

  function onViewportPointerMove(event: PointerEvent): void {
    if (
      !isViewportDragging ||
      !activeSession ||
      !isPlaced ||
      calibrationStage !== 'idle' ||
      store.getState().arOverviewOpen
    ) {
      return;
    }
    if (activePointerId !== null && event.pointerId !== undefined && event.pointerId !== activePointerId) {
      return;
    }
    const dx = event.clientX - lastDragX;
    const dy = event.clientY - lastDragY;
    lastDragX = event.clientX;
    lastDragY = event.clientY;
    if (dx === 0 && dy === 0) return;

    const state = store.getState();
    store.setMonitorDragPosition(
      state.lateralOffsetM + dx * DRAG_METERS_PER_PX,
      state.screenBottomHeightM - dy * DRAG_METERS_PER_PX,
    );
  }

  function onViewportPointerUp(event: PointerEvent): void {
    if (activePointerId !== null && event.pointerId !== undefined && event.pointerId !== activePointerId) {
      return;
    }
    if (
      activePointerId !== null &&
      typeof overlayRoot.releasePointerCapture === 'function'
    ) {
      try {
        overlayRoot.releasePointerCapture(activePointerId);
      } catch {
        // Ignore if not captured
      }
    }
    isViewportDragging = false;
    activePointerId = null;
  }

  overlayRoot.addEventListener('beforexrselect', onOverlayBeforeXrSelect);
  overlayRoot.addEventListener('pointerdown', onViewportPointerDown);
  window.addEventListener('pointermove', onViewportPointerMove);
  window.addEventListener('pointerup', onViewportPointerUp);
  window.addEventListener('pointercancel', onViewportPointerUp);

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
    lastValidHitTimeMs = 0;
    lockedDeskPlaneY = null;
    reticle.visible = false;
    clearCalibrationVisuals();
    clearDeskGuides();
    syncOverlayDragMode();

    // Restore anchor to origin for 3D virtual desk preview
    anchorGroup.position.set(0, 0, 0);
    anchorGroup.rotation.set(0, 0, 0);
    anchorGroup.visible = true;
    store.setDeskDepthM(store.getState().deskDepthM, false);
    store.setCalibrationState('idle', null);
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
      lastValidHitTimeMs = 0;
      lastFrameNowMs = 0;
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
    clearDeskGuides();
    clearCalibrationVisuals();
    const pose = computeForwardManualAnchorPose(lastViewerPos, lastViewerQuat, distanceM);
    anchorGroup.position.set(pose.position.x, pose.position.y, pose.position.z);
    anchorGroup.rotation.set(0, pose.yawRad, 0);
    anchorGroup.visible = true;
    reticle.visible = false;
    isPlaced = true;
    lastReportedDistCm = -1;
    syncOverlayDragMode();
    store.setDeskDepthM(store.getState().deskDepthM, false);
    store.setCalibrationState('idle', null);
    store.setArSessionState(true, 'placed');
    return true;
  }

  function resetToReticleScanning(): void {
    isPlaced = false;
    hasReceivedHit = false;
    isDraggingOnPlane = false;
    lastReportedDistCm = -1;
    lastValidHitTimeMs = 0;
    lastFrameNowMs = 0;
    lockedDeskPlaneY = null;
    scanStartMs = performance.now();
    reticle.visible = false;
    clearDeskGuides();
    clearCalibrationVisuals();
    syncOverlayDragMode();
    if (activeSession) {
      anchorGroup.visible = false;
      store.setArOverviewOpen(false);
      store.setViewerDistanceM(null);
      store.setDeskDepthM(store.getState().deskDepthM, false);
      store.setCalibrationState('idle', null);
      store.setArSessionState(true, 'scanning');
    }
  }

  function handleFrame(
    timestamp: number,
    frame: XRFrame | undefined,
    screenCenterOffsetY: number,
    monitorLocalZ: number = 0,
    monitorLocalX: number = 0,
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

    const nowMs = timestamp > 0 ? timestamp : performance.now();
    lastFrameNowMs = nowMs;
    if (scanStartMs === 0 || nowMs < scanStartMs) {
      scanStartMs = nowMs;
    }
    let gotCalibrationSurface = false;

    if (hitTestSource && (calibrationStage !== 'idle' || !isPlaced || isDraggingOnPlane)) {
      const hitResults = frame.getHitTestResults(hitTestSource);
      if (hitResults.length > 0) {
        if (calibrationStage !== 'idle' || !isPlaced) {
          const candidates: HitCandidate[] = [];
          for (const result of hitResults) {
            const pose = result.getPose(refSpace);
            if (!pose) continue;
            const m = pose.transform.matrix;
            hitPosScratch.set(m[12], m[13], m[14]);
            candidates.push({
              position: hitPosScratch.clone(),
              matrix: m,
            });
          }

          const planeConstraintY =
            calibrationStage === 'pick-back'
              ? (frontEdgePoint ? frontEdgePoint.y : lockedDeskPlaneY)
              : null;
          const bestHit = selectBestHorizontalHit(candidates, planeConstraintY);

          if (bestHit) {
            hasReceivedHit = true;
            lastValidHitPos.copy(bestHit.position);
            lastValidHitTimeMs = nowMs;

            if (calibrationStage !== 'idle') {
              gotCalibrationSurface = true;
              if (calibrationStage === 'pick-front') {
                lockedDeskPlaneY = bestHit.position.y;
              }
              calibrationStabilizer.addSample(bestHit.position, nowMs);
              calibrationStabilizer.getStabilizedPoint(reticlePosition);
              if (calibrationStage === 'pick-back' && frontEdgePoint) {
                reticlePosition.y = frontEdgePoint.y;
              }
              reticle.matrix.makeTranslation(
                reticlePosition.x,
                reticlePosition.y,
                reticlePosition.z,
              );
              reticle.visible = true;
              setReticleQuality('locked');
              if (
                store.getState().calibrationHint ||
                store.getState().calibrationTrackingQuality !== 'locked'
              ) {
                store.setCalibrationState(
                  calibrationStage,
                  store.getState().liveMeasureDistanceM,
                  null,
                  'locked',
                );
              }
              if (calibrationStage === 'pick-back' && frontEdgePoint) {
                updateLiveTapeToPoint(reticlePosition);
              }
            } else {
              lockedDeskPlaneY = bestHit.position.y;
              reticle.visible = true;
              reticle.matrix.fromArray(bestHit.matrix);
              setReticleQuality('locked');
              if (store.getState().arStatus === 'scanning-slow') {
                store.setArSessionState(true, 'scanning');
              }
            }
          } else if (!isPlaced && calibrationStage === 'idle') {
            reticle.visible = false;
            tapeLine.visible = false;
          }
        } else if (isDraggingOnPlane) {
          const hitPose = hitResults[0].getPose(refSpace);
          if (hitPose) {
            hasReceivedHit = true;
            reticlePosition.set(
              hitPose.transform.position.x,
              hitPose.transform.position.y,
              hitPose.transform.position.z,
            );
            anchorGroup.position.copy(reticlePosition);
          }
        }
      } else if (!isPlaced && calibrationStage === 'idle') {
        reticle.visible = false;
        tapeLine.visible = false;
      }
    }

    if (calibrationStage !== 'idle' && !gotCalibrationSurface && viewerPose) {
      const hasLockedPlane = lockedDeskPlaneY !== null;
      const projectionPlaneY =
        calibrationStage === 'pick-back' && frontEdgePoint
          ? frontEdgePoint.y
          : lockedDeskPlaneY;

      if (
        hasLockedPlane &&
        projectionPlaneY !== null &&
        intersectViewerRayWithHorizontalPlane(
          lastViewerPos,
          lastViewerQuat,
          projectionPlaneY,
          rayIntersectScratch,
        )
      ) {
        calibrationStabilizer.addSample(rayIntersectScratch, nowMs);
        calibrationStabilizer.getStabilizedPoint(reticlePosition);
        reticlePosition.y = projectionPlaneY;
        reticle.matrix.makeTranslation(
          reticlePosition.x,
          reticlePosition.y,
          reticlePosition.z,
        );
        reticle.visible = true;
        setReticleQuality('plane-projected');
        if (store.getState().calibrationTrackingQuality !== 'plane-projected') {
          store.setCalibrationState(
            calibrationStage,
            store.getState().liveMeasureDistanceM,
            store.getState().calibrationHint,
            'plane-projected',
          );
        }
      } else {
        computeFallbackCalibrationPoint(reticlePosition);
        reticle.matrix.makeTranslation(
          reticlePosition.x,
          reticlePosition.y,
          reticlePosition.z,
        );
        reticle.visible = true;
        setReticleQuality('estimated');
        if (store.getState().calibrationTrackingQuality !== 'estimated') {
          store.setCalibrationState(
            calibrationStage,
            store.getState().liveMeasureDistanceM,
            store.getState().calibrationHint,
            'estimated',
          );
        }
      }

      if (calibrationStage === 'pick-back' && frontEdgePoint) {
        updateLiveTapeToPoint(reticlePosition);
      }
    }

    if (!isPlaced && !hasReceivedHit) {
      if (nowMs - scanStartMs >= SLOW_SCAN_THRESHOLD_MS && store.getState().arStatus === 'scanning') {
        store.setArSessionState(true, 'scanning-slow');
      }
    }

    if (isPlaced && viewerPose) {
      anchorGroup.updateMatrixWorld(true);
      screenCenterWorld
        .set(monitorLocalX, screenCenterOffsetY, monitorLocalZ)
        .applyMatrix4(anchorGroup.matrixWorld);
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
    startDeskCalibration,
    captureCalibrationPoint,
    cancelDeskCalibration,
    handleFrame,
    getAnchorGroup(): THREE.Group {
      return anchorGroup;
    },
    dispose(): void {
      unsubscribeStore();
      overlayRoot.removeEventListener('beforexrselect', onOverlayBeforeXrSelect);
      overlayRoot.removeEventListener('pointerdown', onViewportPointerDown);
      overlayRoot.classList.remove('ar-drag-active');
      window.removeEventListener('pointermove', onViewportPointerMove);
      window.removeEventListener('pointerup', onViewportPointerUp);
      window.removeEventListener('pointercancel', onViewportPointerUp);
      if (activeSession) {
        void activeSession.end().catch(() => {});
      }
      clearDeskGuides();
      scene.remove(reticle);
      scene.remove(startPin);
      scene.remove(tapeLine);
      scene.remove(anchorGroup);
      disposeObject3D(reticle);
      disposeObject3D(startPin);
      disposeObject3D(tapeLine);
    },
  };
}
