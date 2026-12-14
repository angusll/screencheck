import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { computeDeskPlacementMetrics, computeMonitorMetrics } from '../domain/monitors';
import type { CameraPresetKey, VisualizerState } from '../state/store';
import { clearChildren } from '../ui/dom';
import {
  REFERENCE_DESK_WIDTH_M,
  buildReferenceDeskGroup,
  computeFramedCameraPose,
} from './deskPreview';
import {
  buildGhostGroup,
  buildMonitorGroup,
  disposeObject3D,
  getScreenCenterLocalY,
} from './monitorMesh';

export interface ArOverviewController {
  open(state: VisualizerState): void;
  sync(state: VisualizerState): void;
  reframe(state: VisualizerState): void;
  close(): void;
  isOpen(): boolean;
  dispose(): void;
}

export interface ArOverviewOptions {
  readonly container: HTMLElement;
  readonly createRenderer?: () => THREE.WebGLRenderer;
}

function defaultCreateRenderer(): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.setClearColor(0x111110, 1);
  return renderer;
}

export function createArOverviewController(options: ArOverviewOptions): ArOverviewController {
  const { container, createRenderer = defaultCreateRenderer } = options;

  let openState = false;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.PerspectiveCamera | null = null;
  let controls: OrbitControls | null = null;
  let deskGroup: THREE.Group | null = null;
  let monitorGroup: THREE.Group | null = null;
  let ghostGroup: THREE.Group | null = null;
  let rafId: number | null = null;

  let lastDeskDepthKey = -1;
  let lastMonitorKey = '';
  let lastGhostKey = '';
  let lastCameraPreset: CameraPresetKey | null = null;
  let lastState: VisualizerState | null = null;
  let hasUserOrbited = false;

  const stopPointerPropagation = (event: Event): void => {
    event.stopPropagation();
  };
  const preventXrSelect = (event: Event): void => {
    event.preventDefault();
  };

  container.addEventListener('pointerdown', stopPointerPropagation);
  container.addEventListener('pointermove', stopPointerPropagation);
  container.addEventListener('pointerup', stopPointerPropagation);
  container.addEventListener('click', stopPointerPropagation);
  container.addEventListener('beforexrselect', preventXrSelect);

  function getContainerDimensions(): { width: number; height: number } {
    const width = container.clientWidth || window.innerWidth || 390;
    const height = container.clientHeight || window.innerHeight || 844;
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }

  function applyFraming(state: VisualizerState): void {
    if (!camera || !controls) return;
    const metrics = computeMonitorMetrics(state.spec, state.curvature, state.mountMode);
    const placement = computeDeskPlacementMetrics(
      metrics,
      state.mountMode,
      state.deskDepthM,
      state.depthOffsetM,
    );
    const screenCenterY = getScreenCenterLocalY(metrics, state.screenBottomHeightM);
    const screenZ = -state.deskDepthM / 2 + placement.screenZFromBackEdgeM;

    const pose = computeFramedCameraPose({
      aspect: camera.aspect,
      vFovDeg: camera.fov,
      deskWidthM: REFERENCE_DESK_WIDTH_M,
      deskDepthM: state.deskDepthM,
      monitorChordWidthM: metrics.chordWidthM,
      screenCenterY,
      screenZ,
      preset: state.cameraPreset,
    });
    camera.position.copy(pose.position);
    controls.target.copy(pose.target);
    controls.update();
    hasUserOrbited = false;
  }

  const onOrbitStart = (): void => {
    hasUserOrbited = true;
  };

  const onWindowResize = (): void => {
    if (!openState || !renderer || !camera) return;
    const { width, height } = getContainerDimensions();
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    if (!hasUserOrbited && lastState) {
      applyFraming(lastState);
    }
    if (scene) {
      renderer.render(scene, camera);
    }
  };

  function tick(): void {
    if (!openState || !renderer || !scene || !camera || !controls) {
      rafId = null;
      return;
    }
    controls.update();
    renderer.render(scene, camera);
    if (typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function sync(state: VisualizerState): void {
    if (!openState || !scene || !camera || !renderer) return;
    lastState = state;

    if (Math.abs(state.deskDepthM - lastDeskDepthKey) > 1e-4) {
      if (deskGroup) {
        scene.remove(deskGroup);
        disposeObject3D(deskGroup);
      }
      deskGroup = buildReferenceDeskGroup(state.deskDepthM);
      scene.add(deskGroup);
      lastDeskDepthKey = state.deskDepthM;
    }

    const metrics = computeMonitorMetrics(state.spec, state.curvature, state.mountMode);
    const placement = computeDeskPlacementMetrics(
      metrics,
      state.mountMode,
      state.deskDepthM,
      state.depthOffsetM,
    );
    const yawRad = THREE.MathUtils.degToRad(state.yawDeg);

    const monitorKey = `${state.spec.id}|${state.spec.label}|${state.curvature}|${state.mountMode}|${state.screenBottomHeightM}`;
    if (monitorKey !== lastMonitorKey) {
      if (monitorGroup) {
        scene.remove(monitorGroup);
        disposeObject3D(monitorGroup);
      }
      monitorGroup = buildMonitorGroup({
        spec: state.spec,
        curvature: state.curvature,
        mountMode: state.mountMode,
        screenBottomHeightM: state.screenBottomHeightM,
      });
      scene.add(monitorGroup);
      lastMonitorKey = monitorKey;
    }
    if (monitorGroup) {
      monitorGroup.position.set(
        state.lateralOffsetM,
        0,
        -state.deskDepthM / 2 + placement.screenZFromBackEdgeM,
      );
      monitorGroup.rotation.y = yawRad;
    }

    const ghostKey = state.ghost
      ? `${state.ghost.spec.id}|${state.ghost.spec.label}|${state.ghost.curvature}|${state.ghost.mountMode}|${state.ghost.screenBottomHeightM}`
      : '';
    if (ghostKey !== lastGhostKey) {
      if (ghostGroup) {
        scene.remove(ghostGroup);
        disposeObject3D(ghostGroup);
        ghostGroup = null;
      }
      if (state.ghost) {
        ghostGroup = buildGhostGroup(state.ghost);
        scene.add(ghostGroup);
      }
      lastGhostKey = ghostKey;
    }
    if (ghostGroup && state.ghost) {
      const ghostMetrics = computeMonitorMetrics(
        state.ghost.spec,
        state.ghost.curvature,
        state.ghost.mountMode,
      );
      const ghostPlacement = computeDeskPlacementMetrics(
        ghostMetrics,
        state.ghost.mountMode,
        state.deskDepthM,
        state.ghost.depthOffsetM,
      );
      ghostGroup.position.set(
        state.ghost.lateralOffsetM,
        0,
        -state.deskDepthM / 2 + ghostPlacement.screenZFromBackEdgeM,
      );
      ghostGroup.rotation.y = yawRad;
    }

    if (lastCameraPreset !== state.cameraPreset) {
      lastCameraPreset = state.cameraPreset;
      applyFraming(state);
    }

    renderer.render(scene, camera);
  }

  function open(state: VisualizerState): void {
    if (openState) {
      sync(state);
      return;
    }
    openState = true;
    container.hidden = false;

    const { width, height } = getContainerDimensions();
    scene = new THREE.Scene();

    // Studio lighting matching main 3D preview
    const hemiLight = new THREE.HemisphereLight(0xf5f2ec, 0x262421, 1.05);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.25);
    keyLight.position.set(1.2, 2.2, 1.6);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xd6d1c9, 0.48);
    rimLight.position.set(-1.5, 1.4, -1.2);
    scene.add(rimLight);

    camera = new THREE.PerspectiveCamera(55, width / height, 0.02, 30);
    renderer = createRenderer();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    clearChildren(container);
    container.appendChild(renderer.domElement);

    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.25;
    controls.maxDistance = 5.0;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.addEventListener('start', onOrbitStart);

    lastDeskDepthKey = -1;
    lastMonitorKey = '';
    lastGhostKey = '';
    lastCameraPreset = null;
    hasUserOrbited = false;

    window.addEventListener('resize', onWindowResize);
    sync(state);

    if (typeof window.requestAnimationFrame === 'function') {
      rafId = window.requestAnimationFrame(tick);
    }
  }

  function close(): void {
    if (!openState) return;
    openState = false;

    if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    window.removeEventListener('resize', onWindowResize);

    if (controls) {
      controls.removeEventListener('start', onOrbitStart);
      controls.dispose();
      controls = null;
    }
    if (scene) {
      disposeObject3D(scene);
      scene = null;
    }
    deskGroup = null;
    monitorGroup = null;
    ghostGroup = null;
    camera = null;

    if (renderer) {
      renderer.dispose();
      if (typeof renderer.forceContextLoss === 'function') {
        renderer.forceContextLoss();
      }
      renderer = null;
    }

    clearChildren(container);
    container.hidden = true;
    lastDeskDepthKey = -1;
    lastMonitorKey = '';
    lastGhostKey = '';
    lastCameraPreset = null;
    lastState = null;
    hasUserOrbited = false;
  }

  return {
    open,
    sync,
    reframe(state: VisualizerState): void {
      if (!openState) return;
      lastCameraPreset = state.cameraPreset;
      applyFraming(state);
      if (renderer && scene && camera) {
        renderer.render(scene, camera);
      }
    },
    close,
    isOpen(): boolean {
      return openState;
    },
    dispose(): void {
      close();
      container.removeEventListener('pointerdown', stopPointerPropagation);
      container.removeEventListener('pointermove', stopPointerPropagation);
      container.removeEventListener('pointerup', stopPointerPropagation);
      container.removeEventListener('click', stopPointerPropagation);
      container.removeEventListener('beforexrselect', preventXrSelect);
    },
  };
}
