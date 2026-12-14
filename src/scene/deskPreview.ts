import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { disposeObject3D } from './monitorMesh';

export interface DeskPreviewController {
  setEnabled(enabled: boolean): void;
  resetCamera(): void;
  updateAndMeasureDistance(
    anchorWorldPos: THREE.Vector3,
    screenCenterOffsetY: number,
  ): number;
  dispose(): void;
}

const DESK_WIDTH_M = 1.4;
const DESK_DEPTH_M = 0.7;
const DESK_THICKNESS_M = 0.03;

const DEFAULT_CAM_POS = new THREE.Vector3(0, 0.45, 0.85);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.25, 0);

export function buildReferenceDeskGroup(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'reference-desk';

  // Matte desk slab: top surface strictly at y = 0, z in [-0.35, +0.35]
  const slabGeom = new THREE.BoxGeometry(DESK_WIDTH_M, DESK_THICKNESS_M, DESK_DEPTH_M);
  const slabMat = new THREE.MeshStandardMaterial({
    color: 0x1e2530,
    roughness: 0.82,
    metalness: 0.08,
  });
  const slabMesh = new THREE.Mesh(slabGeom, slabMat);
  slabMesh.name = 'desk-slab';
  slabMesh.position.set(0, -DESK_THICKNESS_M / 2, 0);
  slabMesh.receiveShadow = true;
  group.add(slabMesh);

  // 10 cm metric grid on top of desk (y = 0.0005)
  const gridPoints: number[] = [];
  const halfW = DESK_WIDTH_M / 2;
  const halfD = DESK_DEPTH_M / 2;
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
    color: 0x334155,
    transparent: true,
    opacity: 0.7,
  });
  const gridLines = new THREE.LineSegments(gridGeom, gridMat);
  gridLines.name = 'desk-grid';
  group.add(gridLines);

  // Desk mat silhouette (0.80 x 0.35 m) in front of monitor (+z)
  const matGeom = new THREE.BoxGeometry(0.8, 0.003, 0.35);
  const matMaterial = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.95,
    metalness: 0.02,
  });
  const deskMat = new THREE.Mesh(matGeom, matMaterial);
  deskMat.name = 'desk-mat';
  deskMat.position.set(0, 0.0015, 0.15);
  group.add(deskMat);

  // Compact TKL keyboard silhouette (0.36 x 0.14 m) for intuitive human scale
  const kbGeom = new THREE.BoxGeometry(0.36, 0.016, 0.14);
  const kbMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.6,
    metalness: 0.25,
  });
  const keyboard = new THREE.Mesh(kbGeom, kbMat);
  keyboard.name = 'reference-keyboard';
  keyboard.position.set(-0.06, 0.011, 0.18);
  group.add(keyboard);

  // Mouse silhouette (0.065 x 0.12 m) beside keyboard
  const mouseGeom = new THREE.BoxGeometry(0.065, 0.032, 0.115);
  const mouseMesh = new THREE.Mesh(mouseGeom, kbMat);
  mouseMesh.name = 'reference-mouse';
  mouseMesh.position.set(0.22, 0.019, 0.18);
  group.add(mouseMesh);

  return group;
}

export function createDeskPreviewController(
  camera: THREE.PerspectiveCamera,
  domElement: HTMLElement,
  scene: THREE.Scene,
): DeskPreviewController {
  const deskGroup = buildReferenceDeskGroup();
  scene.add(deskGroup);

  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.25;
  controls.maxDistance = 2.6;
  controls.maxPolarAngle = Math.PI / 2 - 0.02;

  const screenCenterWorld = new THREE.Vector3();

  function resetCamera(): void {
    camera.position.copy(DEFAULT_CAM_POS);
    controls.target.copy(DEFAULT_CAM_TARGET);
    controls.update();
  }

  resetCamera();

  return {
    setEnabled(enabled: boolean): void {
      deskGroup.visible = enabled;
      controls.enabled = enabled;
    },

    resetCamera,

    updateAndMeasureDistance(
      anchorWorldPos: THREE.Vector3,
      screenCenterOffsetY: number,
    ): number {
      if (controls.enabled) {
        controls.update();
      }
      screenCenterWorld.set(
        anchorWorldPos.x,
        anchorWorldPos.y + screenCenterOffsetY,
        anchorWorldPos.z,
      );
      return camera.position.distanceTo(screenCenterWorld);
    },

    dispose(): void {
      controls.dispose();
      scene.remove(deskGroup);
      disposeObject3D(deskGroup);
    },
  };
}
