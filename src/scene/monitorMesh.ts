import * as THREE from 'three';
import {
  type CurvatureKey,
  type MonitorMetrics,
  type MonitorSpec,
  type MountMode,
  computeMonitorMetrics,
  metersToCm,
  metersToInches,
} from '../domain/monitors';
import type { GhostSnapshot } from '../state/store';

export interface MonitorRenderConfig {
  readonly spec: MonitorSpec;
  readonly curvature: CurvatureKey;
  readonly mountMode: MountMode;
  readonly screenBottomHeightM: number;
}

const CURVE_SEGMENTS = 48;
const SCREEN_Z_OFFSET = 0.0006;

export function getScreenCenterLocalY(
  metrics: MonitorMetrics,
  screenBottomHeightM: number,
): number {
  return screenBottomHeightM + metrics.outerHeightM / 2;
}

function createCurvedBoxGeometry(
  arcWidthM: number,
  heightM: number,
  thicknessM: number,
  radiusM: number,
): THREE.BufferGeometry {
  const geom = new THREE.BoxGeometry(
    arcWidthM,
    heightM,
    thicknessM,
    CURVE_SEGMENTS,
    1,
    1,
  );
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const angle = x / radiusM;
    const radialOffset = z - thicknessM / 2; // 0 on front face, -thicknessM on back
    const r = radiusM - radialOffset;
    pos.setX(i, r * Math.sin(angle));
    pos.setZ(i, radiusM - r * Math.cos(angle));
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function createCurvedScreenGeometry(
  arcWidthM: number,
  heightM: number,
  radiusM: number,
): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(arcWidthM, heightM, CURVE_SEGMENTS, 1);
  const pos = geom.attributes.position;
  const r = radiusM - SCREEN_Z_OFFSET;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const angle = x / radiusM;
    pos.setX(i, r * Math.sin(angle));
    pos.setZ(i, radiusM - r * Math.cos(angle));
  }
  pos.needsUpdate = true;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

function getStandCenterZ(metrics: MonitorMetrics): number {
  return -metrics.standDepthM / 2 + 0.03;
}

function createStandFootprintLoop(
  metrics: MonitorMetrics,
  color: number,
  y: number,
  opacity: number,
): THREE.LineLoop {
  const halfW = metrics.standWidthM / 2;
  const centerZ = getStandCenterZ(metrics);
  const halfD = metrics.standDepthM / 2;

  const points = [
    new THREE.Vector3(-halfW, y, centerZ - halfD),
    new THREE.Vector3(halfW, y, centerZ - halfD),
    new THREE.Vector3(halfW, y, centerZ + halfD),
    new THREE.Vector3(-halfW, y, centerZ + halfD),
  ];
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
  const loop = new THREE.LineLoop(geometry, material);
  loop.name = 'stand-footprint';
  return loop;
}

export function createScreenTexture(
  spec: MonitorSpec,
  metrics: MonitorMetrics,
  curvature: CurvatureKey,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  const widthPx = 1024;
  const aspectRatio = metrics.activeWidthM / Math.max(0.01, metrics.activeHeightM);
  const heightPx = Math.max(256, Math.min(1024, Math.round(widthPx / aspectRatio)));
  canvas.width = widthPx;
  canvas.height = heightPx;

  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }

  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, widthPx, heightPx);
    grad.addColorStop(0, '#0b1324');
    grad.addColorStop(0.5, '#13203a');
    grad.addColorStop(1, '#0d172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, widthPx, heightPx);

    // 10 cm metric grid
    const pxPerMeterX = widthPx / metrics.activeWidthM;
    const pxPerMeterY = heightPx / metrics.activeHeightM;
    const stepX = pxPerMeterX * 0.1;
    const stepY = pxPerMeterY * 0.1;

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = widthPx / 2; x <= widthPx; x += stepX) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, heightPx);
    }
    for (let x = widthPx / 2 - stepX; x >= 0; x -= stepX) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, heightPx);
    }
    for (let y = heightPx / 2; y <= heightPx; y += stepY) {
      ctx.moveTo(0, y);
      ctx.lineTo(widthPx, y);
    }
    for (let y = heightPx / 2 - stepY; y >= 0; y -= stepY) {
      ctx.moveTo(0, y);
      ctx.lineTo(widthPx, y);
    }
    ctx.stroke();

    // Active screen border
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, widthPx - 8, heightPx - 8);

    // Center crosshair
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(widthPx / 2 - 20, heightPx / 2);
    ctx.lineTo(widthPx / 2 + 20, heightPx / 2);
    ctx.moveTo(widthPx / 2, heightPx / 2 - 20);
    ctx.lineTo(widthPx / 2, heightPx / 2 + 20);
    ctx.stroke();

    // Spec typography
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const titleSize = Math.round(Math.min(72, heightPx * 0.16));
    ctx.font = `700 ${titleSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(spec.label, widthPx / 2, heightPx * 0.44);

    const wCm = metersToCm(metrics.activeWidthM).toFixed(1);
    const hCm = metersToCm(metrics.activeHeightM).toFixed(1);
    const wIn = metersToInches(metrics.activeWidthM).toFixed(1);
    const hIn = metersToInches(metrics.activeHeightM).toFixed(1);
    const subSize = Math.round(Math.min(30, heightPx * 0.075));
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 ${subSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(
      `Active: ${wCm} × ${hCm} cm  (${wIn}" × ${hIn}")`,
      widthPx / 2,
      heightPx * 0.6,
    );

    const badgeText = curvature === 'flat' ? 'FLAT · 1:1 SCALE' : `${curvature} CURVED · 1:1 SCALE`;
    ctx.fillStyle = '#38bdf8';
    ctx.font = `600 ${Math.round(subSize * 0.85)}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(badgeText, widthPx / 2, heightPx * 0.74);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function buildMonitorGroup(config: MonitorRenderConfig): THREE.Group {
  const metrics = computeMonitorMetrics(config.spec, config.curvature, config.mountMode);
  const group = new THREE.Group();
  group.name = 'active-monitor';

  const panelCenterY = getScreenCenterLocalY(metrics, config.screenBottomHeightM);
  const activeOffsetY = (metrics.bezelBottomM - metrics.bezelTopSideM) / 2;

  const chassisMaterial = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.45,
    metalness: 0.35,
  });

  const screenTexture = createScreenTexture(config.spec, metrics, config.curvature);
  const screenMaterial = new THREE.MeshStandardMaterial({
    map: screenTexture,
    roughness: 0.25,
    metalness: 0.05,
    emissive: new THREE.Color(0x0b1628),
    emissiveIntensity: 0.35,
  });

  if (metrics.curvatureRadiusM === null) {
    const chassisGeom = new THREE.BoxGeometry(
      metrics.outerWidthM,
      metrics.outerHeightM,
      metrics.panelThicknessM,
    );
    const chassisMesh = new THREE.Mesh(chassisGeom, chassisMaterial);
    chassisMesh.name = 'monitor-chassis';
    chassisMesh.position.set(0, panelCenterY, -metrics.panelThicknessM / 2);
    group.add(chassisMesh);

    const screenGeom = new THREE.PlaneGeometry(metrics.activeWidthM, metrics.activeHeightM);
    const screenMesh = new THREE.Mesh(screenGeom, screenMaterial);
    screenMesh.name = 'monitor-screen';
    screenMesh.position.set(0, panelCenterY + activeOffsetY, SCREEN_Z_OFFSET);
    group.add(screenMesh);
  } else {
    const chassisGeom = createCurvedBoxGeometry(
      metrics.outerWidthM,
      metrics.outerHeightM,
      metrics.panelThicknessM,
      metrics.curvatureRadiusM,
    );
    const chassisMesh = new THREE.Mesh(chassisGeom, chassisMaterial);
    chassisMesh.name = 'monitor-chassis';
    chassisMesh.position.set(0, panelCenterY, 0);
    group.add(chassisMesh);

    const screenGeom = createCurvedScreenGeometry(
      metrics.activeWidthM,
      metrics.activeHeightM,
      metrics.curvatureRadiusM,
    );
    const screenMesh = new THREE.Mesh(screenGeom, screenMaterial);
    screenMesh.name = 'monitor-screen';
    screenMesh.position.set(0, panelCenterY + activeOffsetY, 0);
    group.add(screenMesh);
  }

  const hardwareMaterial = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.4,
    metalness: 0.55,
  });

  if (config.mountMode === 'stand') {
    const baseHeight = 0.008;
    const standCenterZ = getStandCenterZ(metrics);

    const baseGeom = new THREE.BoxGeometry(
      metrics.standWidthM,
      baseHeight,
      metrics.standDepthM,
    );
    const baseMesh = new THREE.Mesh(baseGeom, hardwareMaterial);
    baseMesh.name = 'stand-base';
    baseMesh.position.set(0, baseHeight / 2, standCenterZ);
    group.add(baseMesh);

    const spineTopY = panelCenterY;
    const spineHeight = Math.max(0.05, spineTopY - baseHeight);
    const spineZ = -metrics.panelThicknessM - 0.04;
    const spineGeom = new THREE.BoxGeometry(0.06, spineHeight, 0.03);
    const spineMesh = new THREE.Mesh(spineGeom, hardwareMaterial);
    spineMesh.name = 'stand-spine';
    spineMesh.position.set(0, baseHeight + spineHeight / 2, spineZ);
    group.add(spineMesh);

    const neckDepth = Math.abs(spineZ) - metrics.panelThicknessM + 0.015;
    const neckGeom = new THREE.BoxGeometry(0.08, 0.08, neckDepth);
    const neckMesh = new THREE.Mesh(neckGeom, hardwareMaterial);
    neckMesh.name = 'stand-neck';
    neckMesh.position.set(0, spineTopY, -metrics.panelThicknessM - neckDepth / 2 + 0.005);
    group.add(neckMesh);

    group.add(createStandFootprintLoop(metrics, 0x38bdf8, 0.001, 0.9));
  } else {
    const vesaSize = Math.min(0.1, metrics.outerHeightM * 0.6);
    const vesaDepth = 0.022;
    const vesaGeom = new THREE.BoxGeometry(vesaSize, vesaSize, vesaDepth);
    const vesaMesh = new THREE.Mesh(vesaGeom, hardwareMaterial);
    vesaMesh.name = 'vesa-mount';
    vesaMesh.position.set(0, panelCenterY, -metrics.panelThicknessM - vesaDepth / 2);
    group.add(vesaMesh);
  }

  return group;
}

export function buildGhostGroup(snapshot: GhostSnapshot): THREE.Group {
  const metrics = computeMonitorMetrics(
    snapshot.spec,
    snapshot.curvature,
    snapshot.mountMode,
  );
  const group = new THREE.Group();
  group.name = 'ghost-monitor';

  const panelCenterY = getScreenCenterLocalY(metrics, snapshot.screenBottomHeightM);

  const shellGeom =
    metrics.curvatureRadiusM === null
      ? new THREE.BoxGeometry(
          metrics.outerWidthM,
          metrics.outerHeightM,
          metrics.panelThicknessM,
        )
      : createCurvedBoxGeometry(
          metrics.outerWidthM,
          metrics.outerHeightM,
          metrics.panelThicknessM,
          metrics.curvatureRadiusM,
        );

  const edgesGeom = new THREE.EdgesGeometry(shellGeom, 15);
  shellGeom.dispose();

  const wireMaterial = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
  });

  const wireMesh = new THREE.LineSegments(edgesGeom, wireMaterial);
  wireMesh.name = 'ghost-wireframe';
  wireMesh.position.set(
    0,
    panelCenterY,
    metrics.curvatureRadiusM === null ? -metrics.panelThicknessM / 2 : 0,
  );
  group.add(wireMesh);

  if (snapshot.mountMode === 'stand') {
    const footprint = createStandFootprintLoop(metrics, 0x38bdf8, 0.002, 0.85);
    footprint.name = 'ghost-stand-footprint';
    group.add(footprint);
  }

  return group;
}

const TEXTURE_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
] as const;

function disposeMaterial(material: THREE.Material): void {
  const matRecord = material as unknown as Record<string, unknown>;
  for (const key of TEXTURE_KEYS) {
    const value = matRecord[key];
    if (value instanceof THREE.Texture) {
      value.dispose();
    }
  }
  material.dispose();
}

export function disposeObject3D(root: THREE.Object3D): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();

  root.traverse((obj) => {
    const renderable = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };

    if (renderable.geometry && !disposedGeometries.has(renderable.geometry)) {
      disposedGeometries.add(renderable.geometry);
      renderable.geometry.dispose();
    }

    if (renderable.material) {
      const mats = Array.isArray(renderable.material)
        ? renderable.material
        : [renderable.material];
      for (const mat of mats) {
        if (!disposedMaterials.has(mat)) {
          disposedMaterials.add(mat);
          disposeMaterial(mat);
        }
      }
    }
  });
}
