import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULT_DESK_DEPTH_M, clampDeskDepthMeters } from '../domain/monitors';
import type { CameraPresetKey } from '../state/store';
import { disposeObject3D } from './monitorMesh';

export interface CameraFramingContext {
  readonly monitorChordWidthM: number;
  readonly screenCenterY: number;
  readonly screenZ: number;
}

export interface CameraFramingParams extends CameraFramingContext {
  readonly aspect: number;
  readonly vFovDeg: number;
  readonly deskWidthM: number;
  readonly deskDepthM: number;
  readonly preset: CameraPresetKey;
}

export interface CameraPose {
  readonly position: THREE.Vector3;
  readonly target: THREE.Vector3;
}

export interface DeskPreviewController {
  setEnabled(enabled: boolean): void;
  setDeskDepthM(deskDepthM: number): void;
  resetCamera(): void;
  applyCameraPreset(preset: CameraPresetKey, framing: CameraFramingContext): void;
  handleResize(framing: CameraFramingContext): void;
  updateAndMeasureDistance(
    anchorWorldPos: THREE.Vector3,
    screenCenterOffsetY: number,
    monitorLocalZ?: number,
    monitorLocalX?: number,
  ): number;
  dispose(): void;
}

export const REFERENCE_DESK_WIDTH_M = 1.4;
const DESK_WIDTH_M = REFERENCE_DESK_WIDTH_M;
const DESK_THICKNESS_M = 0.03;

const DEFAULT_CAM_POS = new THREE.Vector3(0, 0.45, 0.85);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.25, 0);

export function computeFramedCameraPose(params: CameraFramingParams): CameraPose {
  const safeAspect =
    Number.isFinite(params.aspect) && params.aspect > 0
      ? Math.max(0.25, Math.min(4, params.aspect))
      : 1;
  const safeVFovDeg = Number.isFinite(params.vFovDeg)
    ? Math.max(20, Math.min(100, params.vFovDeg))
    : 55;
  const safeDeskWidth =
    Number.isFinite(params.deskWidthM) && params.deskWidthM > 0.2
      ? params.deskWidthM
      : DESK_WIDTH_M;
  const safeDeskDepth = clampDeskDepthMeters(params.deskDepthM);
  const safeChordWidth =
    Number.isFinite(params.monitorChordWidthM) && params.monitorChordWidthM > 0
      ? params.monitorChordWidthM
      : 0.61;
  const safeCenterY = Number.isFinite(params.screenCenterY)
    ? Math.max(0.1, Math.min(1.2, params.screenCenterY))
    : 0.3;
  const safeScreenZ = Number.isFinite(params.screenZ) ? params.screenZ : -0.15;

  const tanHalfV = Math.tan(THREE.MathUtils.degToRad(safeVFovDeg) / 2);
  const tanHalfH = tanHalfV * safeAspect;

  if (params.preset === 'chair') {
    const eyeY = Math.max(0.38, safeCenterY);
    return {
      position: new THREE.Vector3(0, eyeY, safeScreenZ + 0.72),
      target: new THREE.Vector3(0, safeCenterY, safeScreenZ),
    };
  }

  if (params.preset === 'top-down') {
    const fitWidth = Math.max(safeDeskWidth, safeChordWidth + 0.2) * 1.18;
    const fitDepth = (safeDeskDepth + 0.25) * 1.18;
    const distH = fitWidth / 2 / tanHalfH;
    const distV = fitDepth / 2 / tanHalfV;
    const dist = Math.max(1.2, Math.min(4.8, Math.max(distH, distV)));
    const polarRad = 0.08;
    const target = new THREE.Vector3(0, 0.05, 0);
    return {
      position: new THREE.Vector3(
        0,
        target.y + dist * Math.cos(polarRad),
        target.z + dist * Math.sin(polarRad),
      ),
      target,
    };
  }

  // 'overview' (default)
  const fitWidth = Math.max(safeDeskWidth, safeChordWidth + 0.24) * 1.18;
  const distH = fitWidth / 2 / tanHalfH;
  const distV = 0.45 / tanHalfV;
  const dist = Math.max(1.15, Math.min(4.6, Math.max(distH, distV)));
  const pitchRad = THREE.MathUtils.degToRad(28);
  const azimRad = THREE.MathUtils.degToRad(16);
  const target = new THREE.Vector3(0, safeCenterY * 0.65, 0);
  const horiz = dist * Math.cos(pitchRad);

  return {
    position: new THREE.Vector3(
      target.x + horiz * Math.sin(azimRad),
      target.y + dist * Math.sin(pitchRad),
      target.z + horiz * Math.cos(azimRad),
    ),
    target,
  };
}

export function buildReferenceDeskGroup(
  deskDepthM: number = DEFAULT_DESK_DEPTH_M,
): THREE.Group {
  const safeDepthM = clampDeskDepthMeters(deskDepthM);
  const group = new THREE.Group();
  group.name = 'reference-desk';

  // Matte desk slab: top surface strictly at y = 0, z in [-safeDepthM/2, +safeDepthM/2]
  const slabGeom = new THREE.BoxGeometry(DESK_WIDTH_M, DESK_THICKNESS_M, safeDepthM);
  const slabMat = new THREE.MeshStandardMaterial({
    color: 0x262421,
    roughness: 0.78,
    metalness: 0.06,
  });
  const slabMesh = new THREE.Mesh(slabGeom, slabMat);
  slabMesh.name = 'desk-slab';
  slabMesh.position.set(0, -DESK_THICKNESS_M / 2, 0);
  slabMesh.receiveShadow = true;
  group.add(slabMesh);

  // 10 cm metric grid on top of desk (y = 0.0005)
  const gridPoints: number[] = [];
  const halfW = DESK_WIDTH_M / 2;
  const halfD = safeDepthM / 2;
  const gridY = 0.0005;

  for (let x = -halfW; x <= halfW + 1e-6; x += 0.1) {
    const cx = Math.min(halfW, Math.max(-halfW, x));
    gridPoints.push(cx, gridY, -halfD, cx, gridY, halfD);
  }
  for (let z = -halfD; z <= halfD + 1e-6; z += 0.1) {
    const cz = Math.min(halfD, Math.max(-halfD, z));
    gridPoints.push(-halfW, gridY, cz, halfW, gridY, cz);
  }

  const gridGeom = new THREE.BufferGeometry();
  gridGeom.setAttribute('position', new THREE.Float32BufferAttribute(gridPoints, 3));
  const gridMat = new THREE.LineBasicMaterial({
    color: 0x44403b,
    transparent: true,
    opacity: 0.48,
  });
  const gridLines = new THREE.LineSegments(gridGeom, gridMat);
  gridLines.name = 'desk-grid';
  group.add(gridLines);

  // Desk mat silhouette scaled to stay comfortably within desk depth
  const matDepth = Math.min(0.35, safeDepthM * 0.5);
  const matZ = halfD - matDepth / 2 - 0.03;
  const matGeom = new THREE.BoxGeometry(0.8, 0.003, matDepth);
  const matMaterial = new THREE.MeshStandardMaterial({
    color: 0x161514,
    roughness: 0.95,
    metalness: 0.02,
  });
  const deskMat = new THREE.Mesh(matGeom, matMaterial);
  deskMat.name = 'desk-mat';
  deskMat.position.set(0, 0.0015, matZ);
  group.add(deskMat);

  // Compact TKL keyboard silhouette (0.36 x 0.14 m) near front edge for scale
  const kbZ = Math.min(halfD - 0.1, matZ + 0.02);
  const kbGeom = new THREE.BoxGeometry(0.36, 0.016, 0.14);
  const kbMat = new THREE.MeshStandardMaterial({
    color: 0x3a3835,
    roughness: 0.55,
    metalness: 0.32,
  });
  const keyboard = new THREE.Mesh(kbGeom, kbMat);
  keyboard.name = 'reference-keyboard';
  keyboard.position.set(-0.06, 0.011, kbZ);
  group.add(keyboard);

  // Mouse silhouette (0.065 x 0.115 m) beside keyboard
  const mouseGeom = new THREE.BoxGeometry(0.065, 0.032, 0.115);
  const mouseMesh = new THREE.Mesh(mouseGeom, kbMat);
  mouseMesh.name = 'reference-mouse';
  mouseMesh.position.set(0.22, 0.019, kbZ);
  group.add(mouseMesh);

  return group;
}

export function createDeskPreviewController(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  scene: THREE.Scene,
): DeskPreviewController {
  let currentDeskDepthM = DEFAULT_DESK_DEPTH_M;
  let isEnabled = true;
  let deskGroup = buildReferenceDeskGroup(currentDeskDepthM);
  scene.add(deskGroup);

  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.25;
  controls.maxDistance = 5.0;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;

  let activePreset: CameraPresetKey = 'overview';
  let hasUserOrbited = false;
  const onOrbitStart = (): void => {
    hasUserOrbited = true;
  };
  controls.addEventListener('start', onOrbitStart);

  const screenCenterWorld = new THREE.Vector3();

  function applyFramedPose(preset: CameraPresetKey, framing: CameraFramingContext): void {
    const pose = computeFramedCameraPose({
      aspect: camera.aspect,
      vFovDeg: camera.fov,
      deskWidthM: DESK_WIDTH_M,
      deskDepthM: currentDeskDepthM,
      monitorChordWidthM: framing.monitorChordWidthM,
      screenCenterY: framing.screenCenterY,
      screenZ: framing.screenZ,
      preset,
    });
    camera.position.copy(pose.position);
    controls.target.copy(pose.target);
    controls.update();
  }

  function resetCamera(): void {
    hasUserOrbited = false;
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.update();
  }

  resetCamera();

  return {
    setEnabled(enabled: boolean): void {
      isEnabled = enabled;
      deskGroup.visible = enabled;
      controls.enabled = enabled;
    },

    setDeskDepthM(deskDepthM: number): void {
      const nextDepthM = clampDeskDepthMeters(deskDepthM);
      if (Math.abs(nextDepthM - currentDeskDepthM) < 1e-4) {
        return;
      }
      currentDeskDepthM = nextDepthM;
      scene.remove(deskGroup);
      disposeObject3D(deskGroup);
      deskGroup = buildReferenceDeskGroup(currentDeskDepthM);
      deskGroup.visible = isEnabled;
      scene.add(deskGroup);
    },

    resetCamera,

    applyCameraPreset(preset: CameraPresetKey, framing: CameraFramingContext): void {
      activePreset = preset;
      hasUserOrbited = false;
      applyFramedPose(preset, framing);
    },

    handleResize(framing: CameraFramingContext): void {
      if (!hasUserOrbited) {
        applyFramedPose(activePreset, framing);
      }
    },

    updateAndMeasureDistance(
      anchorWorldPos: THREE.Vector3,
      screenCenterOffsetY: number,
      monitorLocalZ: number = 0,
      monitorLocalX: number = 0,
    ): number {
      if (controls.enabled) {
        controls.update();
      }
      screenCenterWorld.set(
        anchorWorldPos.x + monitorLocalX,
        anchorWorldPos.y + screenCenterOffsetY,
        anchorWorldPos.z + monitorLocalZ,
      );
      return camera.position.distanceTo(screenCenterWorld);
    },

    dispose(): void {
      controls.removeEventListener('start', onOrbitStart);
      controls.dispose();
      scene.remove(deskGroup);
      disposeObject3D(deskGroup);
    },
  };
}
