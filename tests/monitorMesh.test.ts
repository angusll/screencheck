import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MONITOR_PRESETS, computeMonitorMetrics } from '../src/domain/monitors';
import { isAllowedModelUrl } from '../src/scene/modelLoader';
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
