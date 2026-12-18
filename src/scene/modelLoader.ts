import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const SAFE_MODEL_URL_PATTERN = /^\/models\/[a-z0-9][a-z0-9._-]*\.glb$/i;

const resolvedCache = new Map<string, THREE.Group>();
const pendingCache = new Map<string, Promise<THREE.Group | null>>();
let sharedLoader: GLTFLoader | null = null;

export function isAllowedModelUrl(url: string): boolean {
  return SAFE_MODEL_URL_PATTERN.test(url) && !url.includes('..');
}

function getLoader(): GLTFLoader {
  if (!sharedLoader) {
    sharedLoader = new GLTFLoader();
  }
  return sharedLoader;
}

function cloneMaterialWithSharedTextures(material: THREE.Material): THREE.Material {
  const cloned = material.clone();
  cloned.userData = { ...cloned.userData, __sharedTextures: true };
  return cloned;
}

/**
 * Deep-clone a cached model template including geometries and materials so
 * callers can safely pass the clone to `disposeObject3D` without affecting the cache.
 */
export function cloneModelInstance(template: THREE.Group): THREE.Group {
  const clone = template.clone(true);
  clone.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry = mesh.geometry.clone();
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((m) => cloneMaterialWithSharedTextures(m));
      } else if (mesh.material) {
        mesh.material = cloneMaterialWithSharedTextures(mesh.material);
      }
    }
  });
  return clone;
}

export function getCachedMonitorModel(url: string): THREE.Group | null {
  if (!isAllowedModelUrl(url)) {
    return null;
  }
  const cached = resolvedCache.get(url);
  return cached ? cloneModelInstance(cached) : null;
}

export function loadMonitorModel(url: string): Promise<THREE.Group | null> {
  if (!isAllowedModelUrl(url)) {
    return Promise.resolve(null);
  }
  const existing = resolvedCache.get(url);
  if (existing) {
    return Promise.resolve(cloneModelInstance(existing));
  }
  const inFlight = pendingCache.get(url);
  if (inFlight) {
    return inFlight.then((tpl) => (tpl ? cloneModelInstance(tpl) : null));
  }
  if (typeof fetch !== 'function') {
    return Promise.resolve(null);
  }

  const promise = new Promise<THREE.Group | null>((resolve) => {
    try {
      getLoader().load(
        url,
        (gltf) => {
          const template = gltf.scene;
          resolvedCache.set(url, template);
          pendingCache.delete(url);
          resolve(template);
        },
        undefined,
        () => {
          pendingCache.delete(url);
          resolve(null);
        },
      );
    } catch {
      pendingCache.delete(url);
      resolve(null);
    }
  });

  pendingCache.set(url, promise);
  return promise.then((tpl) => (tpl ? cloneModelInstance(tpl) : null));
}

export function clearMonitorModelCacheForTests(): void {
  resolvedCache.clear();
  pendingCache.clear();
}
