import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MONITOR_PRESETS, computeBackClearanceM, computeMonitorMetrics } from '../src/domain/monitors';
import {
  clearMonitorModelCacheForTests,
  cloneModelInstance,
  isAllowedModelUrl,
  loadMonitorModel,
} from '../src/scene/modelLoader';
import {
  buildGhostGroup,
  buildMonitorGroup,
  disposeObject3D,
  getScreenCenterLocalY,
} from '../src/scene/monitorMesh';
import { createVisualizerStore } from '../src/state/store';

describe('monitorMesh procedural 1:1 builder', () => {
  it('builds flat monitor at exact 1:1 meter bounding width and places stand base at y = 0', () => {
    const spec = MONITOR_PRESETS.find((p) => p.id === '27-16x9')!;
    const metrics = computeMonitorMetrics(spec, 'flat', 'stand');
    const group = buildMonitorGroup({
      spec,
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
    });

    const box = new THREE.Box3().setFromObject(group);
    expect(box.max.x - box.min.x).toBeCloseTo(metrics.outerWidthM, 2);
    expect(box.min.y).toBeCloseTo(0, 2); // stand rests on desk y = 0
    expect(box.max.y).toBeCloseTo(0.12 + metrics.outerHeightM, 2);
    expect(group.getObjectByName('stand-footprint')).toBeTruthy();
  });

  it('omits desk stand footprint in floating arm mode so min.y equals screenBottomHeightM', () => {
    const spec = MONITOR_PRESETS.find((p) => p.id === '34-21x9')!;
    const group = buildMonitorGroup({
      spec,
      curvature: '1800R',
      mountMode: 'arm',
      screenBottomHeightM: 0.15,
    });

    const box = new THREE.Box3().setFromObject(group);
    expect(group.getObjectByName('stand-footprint')).toBeUndefined();
    expect(box.min.y).toBeGreaterThanOrEqual(0.14);
    // Curved edges extend forward (+z) while panel center remains anchored near z = 0
    expect(box.max.z).toBeGreaterThan(0.03);
  });

  it('builds ghost wireframe group and disposes geometries, materials, and textures cleanly', () => {
    const spec = MONITOR_PRESETS.find((p) => p.id === '32-16x9')!;
    const monitor = buildMonitorGroup({
      spec,
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
    });
    const ghost = buildGhostGroup({
      spec,
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
      depthOffsetM: 0,
      lateralOffsetM: 0,
    });
    expect(ghost.children.length).toBeGreaterThan(0);

    const geomSpy = vi.fn();
    const matSpy = vi.fn();
    const texSpy = vi.fn();
    const lineGeomSpy = vi.fn();
    monitor.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose = geomSpy;
        if (!Array.isArray(obj.material)) {
          obj.material.dispose = matSpy;
          const stdMat = obj.material as THREE.MeshStandardMaterial;
          if (stdMat.map) {
            stdMat.map.dispose = texSpy;
          }
        }
      } else if (obj instanceof THREE.LineLoop) {
        obj.geometry.dispose = lineGeomSpy;
      }
    });

    disposeObject3D(monitor);
    expect(geomSpy).toHaveBeenCalled();
    expect(matSpy).toHaveBeenCalled();
    expect(texSpy).toHaveBeenCalled();
    expect(lineGeomSpy).toHaveBeenCalled();
    expect(getScreenCenterLocalY(computeMonitorMetrics(spec, 'flat', 'stand'), 0.12)).toBeCloseTo(
      0.12 + computeMonitorMetrics(spec, 'flat', 'stand').outerHeightM / 2,
      4,
    );
  });

  it('registers all 7 real GLB monitor presets with valid /models/*.glb URLs', () => {
    const glbPresets = MONITOR_PRESETS.filter((p) => typeof p.modelUrl === 'string');
    expect(glbPresets.map((p) => p.diagonalInches)).toEqual([24, 27, 32, 34, 39, 45, 49]);
    for (const preset of glbPresets) {
      expect(isAllowedModelUrl(preset.modelUrl!)).toBe(true);
    }

    const store = createVisualizerStore();
    store.selectPreset('lg-39gx950b');
    const state = store.getState();

    expect(state.spec.id).toBe('lg-39gx950b');
    expect(state.spec.modelUrl).toBe('/models/lg-39gx950b.glb');
    expect(state.curvature).toBe('1500R');

    expect(isAllowedModelUrl('https://evil.example/models/a.glb')).toBe(false);
    expect(isAllowedModelUrl('/models/../secret.glb')).toBe(false);
    expect(isAllowedModelUrl('/models/script.js')).toBe(false);
  });
});

function createFakeGlbTemplate(params: {
  standMinZ: number;
  standMaxZ: number;
  panelMinZ: number;
  defaultBottomY: number;
}): THREE.Group {
  const root = new THREE.Group();
  root.name = 'FakeMonitor';

  const panelAssembly = new THREE.Group();
  panelAssembly.name = 'PanelAssembly';
  panelAssembly.position.y = params.defaultBottomY;
  const panelGeom = new THREE.BoxGeometry(0.8, 0.36, Math.abs(params.panelMinZ));
  panelGeom.translate(0, 0.18, params.panelMinZ / 2);
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const panelMesh = new THREE.Mesh(panelGeom, panelMat);
  panelMesh.name = 'Panel_Shell';
  panelAssembly.add(panelMesh);
  root.add(panelAssembly);

  const standAssembly = new THREE.Group();
  standAssembly.name = 'StandAssembly';

  const baseDepth = params.standMaxZ - params.standMinZ;
  const baseGeom = new THREE.BoxGeometry(0.4, 0.01, baseDepth);
  baseGeom.translate(0, 0.005, (params.standMinZ + params.standMaxZ) / 2);
  const baseMesh = new THREE.Mesh(baseGeom, new THREE.MeshStandardMaterial());
  baseMesh.name = 'Stand_Base';
  standAssembly.add(baseMesh);

  const pillarHeight = params.defaultBottomY + 0.22 - 0.01;
  const pillarGeom = new THREE.BoxGeometry(0.08, pillarHeight, 0.04);
  pillarGeom.translate(0, 0.01 + pillarHeight / 2, params.standMinZ + 0.03);
  const pillarMesh = new THREE.Mesh(pillarGeom, new THREE.MeshStandardMaterial());
  pillarMesh.name = 'Stand_Pillar';
  standAssembly.add(pillarMesh);

  const neckGeom = new THREE.BoxGeometry(0.08, 0.08, 0.05);
  neckGeom.translate(0, params.defaultBottomY + 0.18, params.panelMinZ - 0.025);
  const neckMesh = new THREE.Mesh(neckGeom, new THREE.MeshStandardMaterial());
  neckMesh.name = 'Stand_NeckBracket';
  standAssembly.add(neckMesh);

  root.add(standAssembly);
  return root;
}

describe('GLB monitor loading, alignment, height tracking, and disposal', () => {
  afterEach(() => {
    clearMonitorModelCacheForTests();
    vi.restoreAllMocks();
  });

  it('aligns GLB stand and arm at exact local z = 0, tracks height on pillar/neck, and deduplicates loads', async () => {
    const g9Spec = MONITOR_PRESETS.find((p) => p.id === 'samsung-odyssey-oled-g9-g95sc')!;
    const template = createFakeGlbTemplate({
      standMinZ: -0.1349,
      standMaxZ: 0.0251,
      panelMinZ: -0.0786,
      defaultBottomY: 0.11,
    });

    const loadSpy = vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, onLoad) => {
      onLoad({ scene: template } as never);
    });

    // Deduplicated concurrent loads hit GLTFLoader only once
    const [a, b] = await Promise.all([
      loadMonitorModel(g9Spec.modelUrl!),
      loadMonitorModel(g9Spec.modelUrl!),
    ]);
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a).not.toBe(b);
    disposeObject3D(a!);
    disposeObject3D(b!);

    // Cached synchronous attach in Stand mode with raised height (0.28 m)
    const raisedGroup = buildMonitorGroup({
      spec: g9Spec,
      curvature: '1800R',
      mountMode: 'stand',
      screenBottomHeightM: 0.28,
    });
    const glbModel = raisedGroup.getObjectByName('monitor-glb-model')!;
    expect(glbModel).toBeTruthy();
    expect(glbModel.position.z).toBeCloseTo(0, 3);
    expect(glbModel.position.y).toBeCloseTo(0, 3);

    const standBase = glbModel.getObjectByName('Stand_Base')!;
    const standBox = new THREE.Box3().setFromObject(standBase);
    const metrics = computeMonitorMetrics(g9Spec, '1800R', 'stand');
    expect(standBox.min.y).toBeCloseTo(0, 3);
    expect(standBox.min.z).toBeCloseTo(-computeBackClearanceM(metrics, 'stand'), 3);

    // Pillar bottom stays planted on stand base while neck & pillar top move up with screenBottomHeightM
    const pillar = glbModel.getObjectByName('Stand_Pillar')!;
    const pillarBox = new THREE.Box3().setFromObject(pillar);
    expect(pillarBox.min.y).toBeCloseTo(0.01, 3);
    expect(pillarBox.max.y).toBeGreaterThan(0.45);
    const neck = glbModel.getObjectByName('Stand_NeckBracket')!;
    expect(neck.position.y).toBeCloseTo(0.28 - 0.11, 3);
    disposeObject3D(raisedGroup);

    // Arm mode hides stand and keeps screen face anchored at z = 0
    const armGroup = buildMonitorGroup({
      spec: g9Spec,
      curvature: '1800R',
      mountMode: 'arm',
      screenBottomHeightM: 0.18,
    });
    const armGlb = armGroup.getObjectByName('monitor-glb-model')!;
    expect(armGlb.getObjectByName('StandAssembly')?.visible).toBe(false);
    expect(armGlb.position.z).toBeCloseTo(0, 3);
    disposeObject3D(armGroup);
  });

  it('prevents async GLB attachment when an ancestor scene is disposed mid-load', async () => {
    const u24Spec = MONITOR_PRESETS.find((p) => p.id === 'dell-u2424h')!;
    let resolveLoad!: (gltf: unknown) => void;
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, onLoad) => {
      resolveLoad = onLoad as (gltf: unknown) => void;
    });

    const scene = new THREE.Scene();
    const monitorGroup = buildMonitorGroup({
      spec: u24Spec,
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
    });
    scene.add(monitorGroup);

    // Simulate arOverview.close() calling disposeObject3D(scene) before GLB resolves
    disposeObject3D(scene);
    expect(monitorGroup.userData.__disposed).toBe(true);

    resolveLoad({
      scene: createFakeGlbTemplate({
        standMinZ: -0.1818,
        standMaxZ: -0.002,
        panelMinZ: -0.0489,
        defaultBottomY: 0.11,
      }),
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(monitorGroup.getObjectByName('monitor-glb-model')).toBeUndefined();
  });

  it('preserves cached template textures when disposing a cloned GLB instance', () => {
    const template = new THREE.Group();
    const tex = new THREE.Texture();
    const texDisposeSpy = vi.spyOn(tex, 'dispose');
    const mat = new THREE.MeshStandardMaterial({ map: tex });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), mat);
    template.add(mesh);

    const clone = cloneModelInstance(template);
    disposeObject3D(clone);

    expect(texDisposeSpy).not.toHaveBeenCalled();
    tex.dispose();
  });

  it('returns null gracefully when GLTFLoader errors', async () => {
    vi.spyOn(GLTFLoader.prototype, 'load').mockImplementation((_url, _onLoad, _onProgress, onError) => {
      onError?.(new Error('network error'));
    });

    const result = await loadMonitorModel('/models/dell-u2424h.glb');
    expect(result).toBeNull();
  });
});
