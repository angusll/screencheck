import * as THREE from 'three';
import { computeDeskPlacementMetrics, computeMonitorMetrics } from './domain/monitors';
import { createArOverviewController } from './scene/arOverview';
import { createDeskPreviewController } from './scene/deskPreview';
import {
  buildGhostGroup,
  buildMonitorGroup,
  disposeObject3D,
  getScreenCenterLocalY,
} from './scene/monitorMesh';
import {
  type ArStatus,
  type CameraPresetKey,
  type VisualizerState,
  createVisualizerStore,
} from './state/store';
import { createHud } from './ui/hud';
import { createArSessionController } from './xr/arController';

function bootstrap(): void {
  const canvasContainer = document.getElementById('canvas-container');
  const hudRoot = document.getElementById('hud-root');
  if (!canvasContainer || !hudRoot) {
    return;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    55,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.02,
    30,
  );

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.xr.enabled = true;
  canvasContainer.appendChild(renderer.domElement);

  // Neutral warm studio lighting that reads cleanly in both AR passthrough and 3D desk preview
  const hemiLight = new THREE.HemisphereLight(0xf5f2ec, 0x262421, 1.05);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.25);
  keyLight.position.set(1.2, 2.2, 1.6);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xd6d1c9, 0.48);
  rimLight.position.set(-1.5, 1.4, -1.2);
  scene.add(rimLight);

  const store = createVisualizerStore();
  const deskPreview = createDeskPreviewController(camera, renderer.domElement, scene);
  const arController = createArSessionController({
    renderer,
    scene,
    overlayRoot: hudRoot,
    store,
  });

  // Child group under anchorGroup so user yawDeg composes cleanly with AR anchor yaw
  const yawGroup = new THREE.Group();
  yawGroup.name = 'monitor-yaw-container';
  arController.getAnchorGroup().add(yawGroup);

  let activeMonitorGroup: THREE.Group | null = null;
  let ghostMonitorGroup: THREE.Group | null = null;
  let lastMonitorKey = '';
  let lastGhostKey = '';
  let currentScreenCenterLocalY = 0.3;
  let targetMonitorX = 0;
  let targetMonitorZ = 0;
  let targetMonitorYawRad = 0;
  let smoothedMonitorX = 0;
  let smoothedMonitorZ = 0;
  let smoothedMonitorYawRad = 0;
  let hasInitializedPose = false;
  let hasFramedPreview = false;
  let lastCameraPreset: CameraPresetKey | null = null;
  let lastArStatus: ArStatus = store.getState().arStatus;

  function isMobileViewport(): boolean {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 768px), (pointer: coarse)').matches
    );
  }

  function getCurrentFraming(state: VisualizerState): {
    monitorChordWidthM: number;
    screenCenterY: number;
    screenZ: number;
  } {
    const metrics = computeMonitorMetrics(state.spec, state.curvature, state.mountMode);
    const placement = computeDeskPlacementMetrics(
      metrics,
      state.mountMode,
      state.deskDepthM,
      state.depthOffsetM,
    );
    return {
      monitorChordWidthM: metrics.chordWidthM,
      screenCenterY: getScreenCenterLocalY(metrics, state.screenBottomHeightM),
      screenZ: -state.deskDepthM / 2 + placement.screenZFromBackEdgeM,
    };
  }

  function computeMonitorLocalZ(
    state: VisualizerState,
    backClearanceM: number,
    screenZFromBackEdgeM: number,
    depthOffsetM: number,
  ): number {
    if (!state.isArActive) {
      return -state.deskDepthM / 2 + screenZFromBackEdgeM;
    }
    if (state.deskCalibrated) {
      return backClearanceM + depthOffsetM;
    }
    return depthOffsetM;
  }

  function syncScene(state: VisualizerState): void {
    const metrics = computeMonitorMetrics(state.spec, state.curvature, state.mountMode);
    const activePlacement = computeDeskPlacementMetrics(
      metrics,
      state.mountMode,
      state.deskDepthM,
      state.depthOffsetM,
    );
    currentScreenCenterLocalY = getScreenCenterLocalY(metrics, state.screenBottomHeightM);

    const monitorKey = `${state.spec.id}|${state.spec.label}|${state.curvature}|${state.mountMode}|${state.screenBottomHeightM}`;
    if (monitorKey !== lastMonitorKey) {
      if (activeMonitorGroup) {
        yawGroup.remove(activeMonitorGroup);
        disposeObject3D(activeMonitorGroup);
      }
      activeMonitorGroup = buildMonitorGroup({
        spec: state.spec,
        curvature: state.curvature,
        mountMode: state.mountMode,
        screenBottomHeightM: state.screenBottomHeightM,
      });
      yawGroup.add(activeMonitorGroup);
      lastMonitorKey = monitorKey;
    }
    const yawRad = THREE.MathUtils.degToRad(state.yawDeg);
    targetMonitorX = state.lateralOffsetM;
    targetMonitorZ = computeMonitorLocalZ(
      state,
      activePlacement.backClearanceM,
      activePlacement.screenZFromBackEdgeM,
      state.depthOffsetM,
    );
    targetMonitorYawRad = yawRad;

    if (!hasInitializedPose) {
      smoothedMonitorX = targetMonitorX;
      smoothedMonitorZ = targetMonitorZ;
      smoothedMonitorYawRad = targetMonitorYawRad;
      hasInitializedPose = true;
    }

    if (activeMonitorGroup) {
      activeMonitorGroup.position.x = smoothedMonitorX;
      activeMonitorGroup.position.z = smoothedMonitorZ;
      activeMonitorGroup.rotation.y = smoothedMonitorYawRad;
    }

    const ghostKey = state.ghost
      ? `${state.ghost.spec.id}|${state.ghost.spec.label}|${state.ghost.curvature}|${state.ghost.mountMode}|${state.ghost.screenBottomHeightM}`
      : '';
    if (ghostKey !== lastGhostKey) {
      if (ghostMonitorGroup) {
        yawGroup.remove(ghostMonitorGroup);
        disposeObject3D(ghostMonitorGroup);
        ghostMonitorGroup = null;
      }
      if (state.ghost) {
        ghostMonitorGroup = buildGhostGroup(state.ghost);
        yawGroup.add(ghostMonitorGroup);
      }
      lastGhostKey = ghostKey;
    }
    if (ghostMonitorGroup && state.ghost) {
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
      ghostMonitorGroup.position.x = state.ghost.lateralOffsetM;
      ghostMonitorGroup.position.z = computeMonitorLocalZ(
        state,
        ghostPlacement.backClearanceM,
        ghostPlacement.screenZFromBackEdgeM,
        state.ghost.depthOffsetM,
      );
      ghostMonitorGroup.rotation.y = yawRad;
    }

    deskPreview.setDeskDepthM(state.deskDepthM);
    deskPreview.setEnabled(!state.isArActive);

    if (!hasFramedPreview || lastCameraPreset !== state.cameraPreset) {
      hasFramedPreview = true;
      lastCameraPreset = state.cameraPreset;
      deskPreview.applyCameraPreset(state.cameraPreset, {
        monitorChordWidthM: metrics.chordWidthM,
        screenCenterY: currentScreenCenterLocalY,
        screenZ: -state.deskDepthM / 2 + activePlacement.screenZFromBackEdgeM,
      });
    }

    if (state.arOverviewOpen && !arOverview.isOpen()) {
      arOverview.open(state);
    } else if (!state.arOverviewOpen && arOverview.isOpen()) {
      arOverview.close();
    } else if (state.arOverviewOpen) {
      arOverview.sync(state);
    }

    const prevArStatus = lastArStatus;
    lastArStatus = state.arStatus;
    if (
      state.isArActive &&
      state.arStatus === 'placed' &&
      prevArStatus !== 'placed' &&
      state.calibrationStage === 'idle' &&
      !state.hudCollapsed &&
      isMobileViewport()
    ) {
      store.setHudCollapsed(true);
    }
  }

  const hud = createHud(hudRoot, store, {
    onToggleAr(): void {
      if (store.getState().isArActive) {
        void arController.endSession().catch(() => {
          store.setArSessionState(false, 'ready');
        });
      } else {
        void arController.startSession().catch(() => {
          void arController.detectSupport();
        });
      }
    },
    onPlaceManualAhead(): void {
      arController.placeManualAhead(0.7);
    },
    onReanchor(): void {
      arController.resetToReticleScanning();
    },
    onStartCalibration(): void {
      arController.startDeskCalibration();
    },
    onCaptureCalibrationPoint(): void {
      arController.captureCalibrationPoint();
    },
    onCancelCalibration(): void {
      arController.cancelDeskCalibration();
    },
    onSelectCameraPreset(preset: CameraPresetKey): void {
      store.setCameraPreset(preset);
      const nextState = store.getState();
      if (nextState.arOverviewOpen) {
        arOverview.reframe(nextState);
      } else {
        deskPreview.applyCameraPreset(preset, getCurrentFraming(nextState));
      }
    },
  });

  const arOverview = createArOverviewController({
    container: hud.arOverviewContainer,
  });

  syncScene(store.getState());
  store.subscribe(syncScene);

  void arController.detectSupport();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    deskPreview.handleResize(getCurrentFraming(store.getState()));
  });

  let lastPreviewDistCm = -1;
  let lastFrameMs = 0;
  const SMOOTH_SPEED = 16;

  renderer.setAnimationLoop((timestamp: number, frame: XRFrame | undefined) => {
    const dtSec =
      lastFrameMs > 0 && timestamp > lastFrameMs
        ? Math.min(0.05, (timestamp - lastFrameMs) / 1000)
        : 1 / 60;
    lastFrameMs = timestamp;
    const alpha = 1 - Math.exp(-SMOOTH_SPEED * dtSec);

    smoothedMonitorX =
      Math.abs(targetMonitorX - smoothedMonitorX) < 1e-4
        ? targetMonitorX
        : smoothedMonitorX + (targetMonitorX - smoothedMonitorX) * alpha;
    smoothedMonitorZ =
      Math.abs(targetMonitorZ - smoothedMonitorZ) < 1e-4
        ? targetMonitorZ
        : smoothedMonitorZ + (targetMonitorZ - smoothedMonitorZ) * alpha;
    smoothedMonitorYawRad =
      Math.abs(targetMonitorYawRad - smoothedMonitorYawRad) < 1e-4
        ? targetMonitorYawRad
        : smoothedMonitorYawRad + (targetMonitorYawRad - smoothedMonitorYawRad) * alpha;

    if (activeMonitorGroup) {
      activeMonitorGroup.position.x = smoothedMonitorX;
      activeMonitorGroup.position.z = smoothedMonitorZ;
      activeMonitorGroup.rotation.y = smoothedMonitorYawRad;
    }
    if (ghostMonitorGroup) {
      ghostMonitorGroup.rotation.y = smoothedMonitorYawRad;
    }

    const state = store.getState();
    if (state.isArActive) {
      arController.handleFrame(
        timestamp,
        frame,
        currentScreenCenterLocalY,
        smoothedMonitorZ,
        smoothedMonitorX,
      );
    } else {
      const distM = deskPreview.updateAndMeasureDistance(
        arController.getAnchorGroup().position,
        currentScreenCenterLocalY,
        smoothedMonitorZ,
      );
      const distCm = Math.round(distM * 100);
      if (distCm !== lastPreviewDistCm) {
        lastPreviewDistCm = distCm;
        store.setViewerDistanceM(distM);
      }
    }
    renderer.render(scene, camera);
  });
}

bootstrap();
