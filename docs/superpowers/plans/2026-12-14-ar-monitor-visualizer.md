# AR Monitor Visualizer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a static WebXR + Three.js web app for Google Pixel 11 Pro that places true-to-scale (`1 unit = 1.000 m`) flat and curved 3D monitors on a real desk with one-tap size switching, Ghost Compare wireframe overlay, live camera-to-screen distance/FOV readout, and glossy-desk + 3D virtual-desk fallbacks.

**Architecture:** Pure client-side TypeScript + Vite + Three.js application organized into five focused layers: pure metric monitor math & input validation (`src/domain`), an observable immutable state store (`src/state`), procedural `1:1` Three.js flat/curved monitor & ghost mesh builders (`src/scene`), WebXR `immersive-ar` hit-test + manual 70 cm placement & desktop virtual-desk controllers (`src/xr`, `src/scene/deskPreview.ts`), and an XSS-safe DOM-API HUD (`src/ui`) mounted as the WebXR `dom-overlay` root.

**Tech Stack:** TypeScript 5.x, Vite 6.x, Three.js (`three`, `@types/three`), Vitest + `jsdom`.

**Spec:** `docs/superpowers/specs/2026-12-14-ar-monitor-visualizer-design.md`

## Global Constraints

- World scale MUST strictly enforce `1 Three.js unit = 1.000 meter`; never expose pinch-to-scale on the monitor mesh.
- Local anchor origin `(0, 0, 0)` MUST sit on the desk surface (`y = 0`) directly beneath the horizontal center of the active screen face (`z = 0`), with the screen facing `+z`.
- Bezel and chassis constants: `4 mm` (`0.004 m`) top/left/right bezel, `14 mm` (`0.014 m`) bottom chin, `18 mm` (`0.018 m`) panel thickness.
- Curvature radii: `'flat'` (`null`), `'1800R'` (`1.8 m`), `'1500R'` (`1.5 m`), `'1000R'` (`1.0 m`); curved panel arc length equals active screen width $W$ ($\theta = W / R$), center stays at `z = 0`, left/right edges curve toward `+z` by sagitta $s = R(1 - \cos(\theta / 2))$.
- Custom inputs MUST be validated against frozen allow-lists (`AspectRatioKey`: `'16:9' | '16:10' | '21:9' | '32:9'`, `CurvatureKey`: `'flat' | '1800R' | '1500R' | '1000R'`, `MountMode`: `'stand' | 'arm'`) with finite numeric clamping: diagonal `[15, 65]` inches, screen bottom height `[0.05, 0.35]` meters (default `0.12 m`), yaw `[-180, 180]` degrees.
- Local dev and preview servers MUST bind strictly to `127.0.0.1` on port `5173` (NEVER `0.0.0.0`).
- Zero unsafe DOM APIs (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`) and zero blocking native dialogs (`alert`, `confirm`, `prompt`).
- Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`) and HTTP security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(self), xr-spatial-tracking=(self), microphone=(), geolocation=()`).
- Before adding npm dependencies in Task 1, run the `scan_dependencies` skill on `three`, `@types/three`, `vite`, `typescript`, `vitest`, and `jsdom`.

## Review Focus

- Malformed or out-of-bounds custom specs (`NaN`, `""`, `-10`, `200`, or unknown aspect `"4:3"`): `sanitizeCustomSpec` falls back to `27"` for non-finite inputs, clamps diagonal to `[15, 65]`, and defaults unrecognized aspect strings to `'16:9'`.
- Extreme curvature and close camera inspection (`49"` `32:9` at `1000R`, or camera leaning closer than curved edge sagitta `d <= s`): `computeHorizontalFovDeg` clamps effective eye-to-chord distance `d - s` to `>= 0.05 m` and returns `0` when `d <= 0`, never emitting `NaN` or `>= 180°`.
- Ghost snapshot isolation across subsequent edits: pinning a ghost freezes `{ spec, curvature, mountMode, screenBottomHeightM }` at pin time so cycling presets, curves, mount modes, or height afterward mutates only the live monitor until unpinned.
- WebGL geometry/material/texture memory leaks on mobile during rapid preset tapping: replacing monitor or ghost meshes disposes every child `BufferGeometry`, `Material`, and `Texture` via `disposeObject3D`, while keeping the anchor group's world position and yaw intact.
- Missing WebXR, insecure HTTP origin, or glossy/black desk failing `hit-test`: missing/unsupported `navigator.xr` boots smoothly into the 3D Virtual Desk Preview without unhandled rejections; `window.isSecureContext === false` surfaces `'insecure-context'` status pointing to the `adb reverse` setup modal; `>= 3000 ms` in AR without a `hit-test` plane transitions `arStatus` to `'scanning-slow'` to highlight `"Place 70 cm Ahead"`.

---

## File Map

- `package.json` — scripts (`dev`, `build`, `preview`, `test`, `typecheck`) and dependencies.
- `tsconfig.json` — strict ES2022 + DOM + WebXR TypeScript config.
- `vite.config.ts` — `127.0.0.1:5173` server/preview binding, security response headers, Vitest `jsdom` config.
- `index.html` — viewport meta, meta CSP, `#canvas-container` and `#hud-root` WebXR DOM-overlay mount points.
- `src/domain/monitors.ts` — monitor types, 6 presets, allow-list validators, metric geometry & curved FOV math.
- `src/state/store.ts` — immutable state store, preset/custom/curve/mount/ghost/AR transitions.
- `src/scene/monitorMesh.ts` — `1:1` Three.js flat & curved monitor builder, stand footprint, ghost wireframe, procedural `<canvas>` screen texture, and GPU resource disposal.
- `src/scene/deskPreview.ts` — `140 × 70 cm` 3D virtual reference desk (`10 cm` grid, keyboard/mat scale silhouettes) and `OrbitControls` camera/distance controller.
- `src/xr/arController.ts` — WebXR `immersive-ar` session lifecycle, `hit-test` reticle & tap/drag placement, `Place 70 cm Ahead` horizontal fallback math, 3-second glossy-desk timer, and viewer-pose distance measurement.
- `src/ui/dom.ts` — safe `createElement` / `textContent` / `replaceChildren` / `createElementNS` helpers.
- `src/ui/hud.ts` — glassmorphic HUD bars, custom spec popover, height/yaw sliders, and Pixel 11 Pro setup modal.
- `src/styles.css` — mobile-first dark glassmorphic overlay styles (`44px+` touch targets, `pointer-events` pass-through to AR canvas).
- `src/main.ts` — bootstrap wiring renderer, scene lighting, store, desk preview, AR controller, and HUD.
- `tests/monitors.test.ts`, `tests/store.test.ts`, `tests/monitorMesh.test.ts`, `tests/arController.test.ts`, `tests/hud.test.ts` — unit & component tests.

---

### Task 1: Project Scaffold, Security Config & Metric Monitor Domain Math

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vite.config.ts`
- Create: `index.html`
- Create: `src/domain/monitors.ts`
- Test: `tests/monitors.test.ts`

**Interfaces:**
- Consumes: none (foundation task)
- Produces (`src/domain/monitors.ts`):
  - `export type AspectRatioKey = '16:9' | '16:10' | '21:9' | '32:9';`
  - `export type CurvatureKey = 'flat' | '1800R' | '1500R' | '1000R';`
  - `export type MountMode = 'stand' | 'arm';`
  - `export interface MonitorSpec { readonly id: string; readonly label: string; readonly diagonalInches: number; readonly aspect: AspectRatioKey; }`
  - `export interface MonitorMetrics { readonly activeWidthM: number; readonly activeHeightM: number; readonly outerWidthM: number; readonly outerHeightM: number; readonly chordWidthM: number; readonly sagittaM: number; readonly curvatureRadiusM: number | null; readonly panelThicknessM: number; readonly bezelTopSideM: number; readonly bezelBottomM: number; readonly standWidthM: number; readonly standDepthM: number; readonly totalDepthM: number; }`
  - `export const MONITOR_PRESETS: readonly MonitorSpec[];` (ids: `'24-16x9'`, `'27-16x9'`, `'32-16x9'`, `'34-21x9'`, `'38-21x9'`, `'49-32x9'`)
  - `export const CURVATURE_SEQUENCE: readonly CurvatureKey[];` (`['flat', '1800R', '1500R', '1000R']`)
  - `export function sanitizeCustomSpec(diagonalInput: unknown, aspectInput: unknown): MonitorSpec`
  - `export function clampHeightMeters(value: unknown): number`
  - `export function clampYawDegrees(value: unknown): number`
  - `export function computeMonitorMetrics(spec: MonitorSpec, curvature: CurvatureKey, mountMode: MountMode): MonitorMetrics`
  - `export function computeHorizontalFovDeg(metrics: MonitorMetrics, distanceM: number): number`
  - `export function metersToCm(m: number): number`
  - `export function metersToInches(m: number): number`

- [ ] **Step 1: Validate npm dependencies & initialize git + project scaffold**

Run the `scan_dependencies` skill for `npm` packages `three`, `@types/three`, `vite`, `typescript`, `vitest`, `jsdom` (and `@types/webxr` if used). Initialize git (`git init` if `.git` is absent), create `package.json`, `tsconfig.json`, `vite.config.ts` (`server.host = '127.0.0.1'`, `server.port = 5173`, `server.strictPort = true`, `preview.host = '127.0.0.1'`, `preview.port = 5173`, security headers on both `server.headers` and `preview.headers`, Vitest `environment: 'jsdom'`), and `index.html` (with `<meta http-equiv="Content-Security-Policy" ...>`), then run `npm install`.

- [ ] **Step 2: Write the failing metric math & sanitizer tests in `tests/monitors.test.ts`**

```typescript
import { describe, expect, it } from 'vitest';
import {
  MONITOR_PRESETS,
  clampHeightMeters,
  clampYawDegrees,
  computeHorizontalFovDeg,
  computeMonitorMetrics,
  sanitizeCustomSpec,
} from '../src/domain/monitors';

describe('monitors domain math', () => {
  it('computes exact metric active and outer dimensions for 27" 16:9 flat', () => {
    const preset27 = MONITOR_PRESETS.find((p) => p.id === '27-16x9')!;
    const m = computeMonitorMetrics(preset27, 'flat', 'stand');
    // 27 * 0.0254 * (16 / sqrt(337)) = 0.59773 m; (9 / sqrt(337)) = 0.33623 m
    expect(m.activeWidthM).toBeCloseTo(0.5977, 3);
    expect(m.activeHeightM).toBeCloseTo(0.3362, 3);
    expect(m.outerWidthM).toBeCloseTo(m.activeWidthM + 0.008, 4);
    expect(m.outerHeightM).toBeCloseTo(m.activeHeightM + 0.018, 4);
    expect(m.chordWidthM).toBeCloseTo(m.outerWidthM, 4);
    expect(m.sagittaM).toBe(0);
    expect(m.standDepthM).toBeGreaterThanOrEqual(0.2);
  });

  it('computes cylindrical chord and forward sagitta for 34" 21:9 at 1800R and arm mount', () => {
    const preset34 = MONITOR_PRESETS.find((p) => p.id === '34-21x9')!;
    const m = computeMonitorMetrics(preset34, '1800R', 'arm');
    const theta = m.activeWidthM / 1.8;
    expect(m.curvatureRadiusM).toBe(1.8);
    expect(m.chordWidthM).toBeCloseTo(2 * 1.8 * Math.sin(theta / 2), 4);
    expect(m.sagittaM).toBeCloseTo(1.8 * (1 - Math.cos(theta / 2)), 4);
    expect(m.standDepthM).toBe(0);
  });

  it('sanitizes malformed custom specs and clamps height and yaw bounds', () => {
    expect(sanitizeCustomSpec('not-a-number', '4:3')).toEqual({
      id: 'custom',
      label: '27" 16:9',
      diagonalInches: 27,
      aspect: '16:9',
    });
    expect(sanitizeCustomSpec(5, '21:9').diagonalInches).toBe(15);
    expect(sanitizeCustomSpec(120, '32:9').diagonalInches).toBe(65);
    expect(clampHeightMeters(0.01)).toBe(0.05);
    expect(clampHeightMeters(0.9)).toBe(0.35);
    expect(clampHeightMeters(NaN)).toBe(0.12);
    expect(clampYawDegrees(-250)).toBe(-180);
    expect(clampYawDegrees(250)).toBe(180);
  });

  it('computes horizontal FOV safely for flat, curved, and close-up viewer distances', () => {
    const preset49 = MONITOR_PRESETS.find((p) => p.id === '49-32x9')!;
    const flat49 = computeMonitorMetrics(preset49, 'flat', 'stand');
    const curved49 = computeMonitorMetrics(preset49, '1000R', 'stand');
    expect(computeHorizontalFovDeg(flat49, 0.7)).toBeGreaterThan(75);
    expect(computeHorizontalFovDeg(curved49, 0.7)).toBeGreaterThan(
      computeHorizontalFovDeg(flat49, 0.7),
    );
    // Review Focus: camera closer than curved sagitta or zero distance never emits NaN
    const closeFov = computeHorizontalFovDeg(curved49, 0.02);
    expect(Number.isFinite(closeFov)).toBe(true);
    expect(closeFov).toBeLessThan(180);
    expect(computeHorizontalFovDeg(curved49, 0)).toBe(0);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/monitors.test.ts`
Expected: FAIL with cannot resolve `../src/domain/monitors`.

- [ ] **Step 4: Implement `src/domain/monitors.ts`**

Implement the exact exported types, `MONITOR_PRESETS` (`24" 16:9`, `27" 16:9`, `32" 16:9`, `34" 21:9`, `38" 21:9`, `49" 32:9`), `CURVATURE_SEQUENCE`, allow-list sanitizers, metric active/outer/chord/sagitta calculations (with proportional stand width `clamp(0.24..0.44)` and stand depth `0.20..0.28 m` when `mountMode === 'stand'`, `0` when `'arm'`), and `computeHorizontalFovDeg` per the spec formulas.

- [ ] **Step 5: Run tests to verify they pass**

Run: `npx vitest run tests/monitors.test.ts`
Expected: PASS (4 passed).

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json vite.config.ts index.html src/domain/monitors.ts tests/monitors.test.ts
git commit -m "feat: scaffold Vite project with security headers and metric monitor math"
```

---

### Task 2: Observable Visualizer State & Ghost Compare Store

**Files:**
- Create: `src/state/store.ts`
- Test: `tests/store.test.ts`

**Interfaces:**
- Consumes (`src/domain/monitors.ts`): `AspectRatioKey`, `CurvatureKey`, `MountMode`, `MonitorSpec`, `MONITOR_PRESETS`, `CURVATURE_SEQUENCE`, `sanitizeCustomSpec`, `clampHeightMeters`, `clampYawDegrees`
- Produces (`src/state/store.ts`):
  - `export type ArStatus = 'unsupported' | 'insecure-context' | 'ready' | 'scanning' | 'scanning-slow' | 'placed';`
  - `export interface GhostSnapshot { readonly spec: MonitorSpec; readonly curvature: CurvatureKey; readonly mountMode: MountMode; readonly screenBottomHeightM: number; }`
  - `export interface VisualizerState { readonly spec: MonitorSpec; readonly curvature: CurvatureKey; readonly mountMode: MountMode; readonly screenBottomHeightM: number; readonly yawDeg: number; readonly ghost: GhostSnapshot | null; readonly arStatus: ArStatus; readonly isArActive: boolean; readonly viewerDistanceM: number | null; readonly helpModalOpen: boolean; readonly customPopoverOpen: boolean; }`
  - `export interface VisualizerStore { getState(): VisualizerState; subscribe(listener: (state: VisualizerState) => void): () => void; selectPreset(presetId: string): void; applyCustomSpec(diagonalInput: unknown, aspectInput: unknown): void; cycleCurvature(): void; toggleMountMode(): void; togglePinGhost(): void; setScreenBottomHeightM(heightM: unknown): void; setYawDeg(yawDeg: unknown): void; setArSessionState(isArActive: boolean, arStatus: ArStatus): void; setViewerDistanceM(distanceM: number | null): void; setHelpModalOpen(open: boolean): void; setCustomPopoverOpen(open: boolean): void; resetTransform(): void; }`
  - `export function createVisualizerStore(): VisualizerStore`

- [ ] **Step 1: Write the failing state store tests in `tests/store.test.ts`**

```typescript
import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';

describe('VisualizerStore', () => {
  it('defaults to 27" 16:9 flat stand at 12 cm height and switches presets in place', () => {
    const store = createVisualizerStore();
    expect(store.getState().spec.id).toBe('27-16x9');
    expect(store.getState().screenBottomHeightM).toBe(0.12);
    expect(store.getState().curvature).toBe('flat');
    expect(store.getState().mountMode).toBe('stand');

    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    store.selectPreset('34-21x9');
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('freezes ghost snapshot at pin time while active monitor continues changing', () => {
    const store = createVisualizerStore();
    store.selectPreset('27-16x9');
    store.togglePinGhost();

    expect(store.getState().ghost?.spec.id).toBe('27-16x9');
    expect(store.getState().ghost?.curvature).toBe('flat');

    store.selectPreset('34-21x9');
    store.cycleCurvature(); // -> 1800R
    store.toggleMountMode(); // -> arm
    store.setScreenBottomHeightM(0.22);

    // Ghost remains locked to 27" flat stand at 0.12 m
    expect(store.getState().ghost).toEqual({
      spec: expect.objectContaining({ id: '27-16x9' }),
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
    });
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(store.getState().curvature).toBe('1800R');
    expect(store.getState().mountMode).toBe('arm');

    store.togglePinGhost();
    expect(store.getState().ghost).toBeNull();
  });

  it('cycles curvature through flat -> 1800R -> 1500R -> 1000R -> flat and ignores unknown preset ids', () => {
    const store = createVisualizerStore();
    store.selectPreset('does-not-exist');
    expect(store.getState().spec.id).toBe('27-16x9');

    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1800R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1500R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1000R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('flat');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL with cannot resolve `../src/state/store`.

- [ ] **Step 3: Implement `createVisualizerStore()` in `src/state/store.ts`**

Implement immutable state updates notifying subscribed listeners only when state changes; `resetTransform()` resets `screenBottomHeightM` to `0.12` and `yawDeg` to `0`; `applyCustomSpec` closes `customPopoverOpen` and sets `spec` via `sanitizeCustomSpec`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/store.test.ts`
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
git add src/state/store.ts tests/store.test.ts
git commit -m "feat: add observable visualizer store with ghost snapshot isolation"
```

---

### Task 3: Procedural 1:1 Three.js Monitor, Curved Arc, Stand Footprint & Ghost Mesh Builder

**Files:**
- Create: `src/scene/monitorMesh.ts`
- Test: `tests/monitorMesh.test.ts`

**Interfaces:**
- Consumes:
  - `src/domain/monitors.ts`: `CurvatureKey`, `MountMode`, `MonitorMetrics`, `MonitorSpec`, `computeMonitorMetrics`, `metersToCm`, `metersToInches`
  - `src/state/store.ts`: `GhostSnapshot`
- Produces (`src/scene/monitorMesh.ts`):
  - `export interface MonitorRenderConfig { readonly spec: MonitorSpec; readonly curvature: CurvatureKey; readonly mountMode: MountMode; readonly screenBottomHeightM: number; }`
  - `export function getScreenCenterLocalY(metrics: MonitorMetrics, screenBottomHeightM: number): number`
  - `export function createScreenTexture(spec: MonitorSpec, metrics: MonitorMetrics, curvature: CurvatureKey): THREE.CanvasTexture`
  - `export function buildMonitorGroup(config: MonitorRenderConfig): THREE.Group`
  - `export function buildGhostGroup(snapshot: GhostSnapshot): THREE.Group`
  - `export function disposeObject3D(root: THREE.Object3D): void`

- [ ] **Step 1: Write the failing 3D geometry & resource disposal tests in `tests/monitorMesh.test.ts`**

```typescript
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { MONITOR_PRESETS, computeMonitorMetrics } from '../src/domain/monitors';
import {
  buildGhostGroup,
  buildMonitorGroup,
  disposeObject3D,
  getScreenCenterLocalY,
} from '../src/scene/monitorMesh';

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
    });
    expect(ghost.children.length).toBeGreaterThan(0);

    const geomSpy = vi.fn();
    const matSpy = vi.fn();
    monitor.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose = geomSpy;
        if (!Array.isArray(obj.material)) {
          obj.material.dispose = matSpy;
        }
      }
    });

    disposeObject3D(monitor);
    expect(geomSpy).toHaveBeenCalled();
    expect(matSpy).toHaveBeenCalled();
    expect(getScreenCenterLocalY(computeMonitorMetrics(spec, 'flat', 'stand'), 0.12)).toBeCloseTo(
      0.12 + computeMonitorMetrics(spec, 'flat', 'stand').outerHeightM / 2,
      4,
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/monitorMesh.test.ts`
Expected: FAIL with cannot resolve `../src/scene/monitorMesh`.

- [ ] **Step 3: Implement `src/scene/monitorMesh.ts`**

Build procedural `THREE.Group` meshes in meters:
- Flat panel: `BoxGeometry(outerWidthM, outerHeightM, panelThicknessM)` centered at `(0, screenBottomHeightM + outerHeightM / 2, -panelThicknessM / 2)` with front active display `PlaneGeometry(activeWidthM, activeHeightM)` at `z = 0.0005` shifted up by `(bezelBottomM - bezelTopSideM) / 2`.
- Curved panel (`R` in meters): segmented curved chassis strip & active display arc (`CylinderGeometry` open-ended segment or custom displaced plane vertices with `48` radial segments) spanning `[ -theta/2, +theta/2 ]` translated along `z` so the arc midpoint sits at `z = 0` and left/right edges curve toward `+z` (`z(angle) = R * (1 - cos(angle))`).
- `mountMode === 'stand'`: rear vertical spine (`z < -panelThicknessM`), flat base plate resting on `y = 0`, and a named `'stand-footprint'` `LineLoop` outline on `y = 0.001` showing the exact desk area consumed; `mountMode === 'arm'`: compact rear VESA block only (no floor geometry below `screenBottomHeightM`).
- `createScreenTexture`: draws crisp dark reference card onto an offscreen `<canvas>` (gracefully returning a solid fallback `DataTexture` if jsdom lacks 2D canvas context in unit tests) showing preset label, `cm`/`in` width × height, aspect grid lines, and curvature badge.
- `buildGhostGroup`: builds `EdgesGeometry` / `LineSegments` in high-contrast translucent cyan (`0x38bdf8`, `opacity: 0.85`) for both the outer panel shell (flat or curved arc perimeter) and, when `snapshot.mountMode === 'stand'`, the `y = 0` stand footprint outline.
- `disposeObject3D`: traverses all descendants, disposing `geometry`, `material` (single or array), and any `map` textures on materials.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/monitorMesh.test.ts`
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
git add src/scene/monitorMesh.ts tests/monitorMesh.test.ts
git commit -m "feat: add 1:1 flat/curved Three.js monitor, stand footprint, and ghost mesh builder"
```

---

### Task 4: 3D Virtual Desk Preview & WebXR `immersive-ar` Controller

**Files:**
- Create: `src/scene/deskPreview.ts`
- Create: `src/xr/arController.ts`
- Test: `tests/arController.test.ts`

**Interfaces:**
- Consumes:
  - `src/state/store.ts`: `VisualizerStore`, `ArStatus`
- Produces:
  - `src/scene/deskPreview.ts`:
    - `export function buildReferenceDeskGroup(): THREE.Group`
    - `export interface DeskPreviewController { setEnabled(enabled: boolean): void; resetCamera(): void; updateAndMeasureDistance(anchorWorldPos: THREE.Vector3, screenCenterOffsetY: number): number; dispose(): void; }`
    - `export function createDeskPreviewController(camera: THREE.PerspectiveCamera, domElement: HTMLElement, scene: THREE.Scene): DeskPreviewController`
  - `src/xr/arController.ts`:
    - `export interface AnchorPose { readonly position: { readonly x: number; readonly y: number; readonly z: number }; readonly yawRad: number; }`
    - `export function computeForwardManualAnchorPose(viewerPos: THREE.Vector3, viewerQuat: THREE.Quaternion, forwardDistanceM?: number): AnchorPose`
    - `export interface ArSessionController { detectSupport(): Promise<'ready' | 'unsupported' | 'insecure-context'>; startSession(): Promise<void>; endSession(): Promise<void>; placeManualAhead(distanceM?: number): boolean; resetToReticleScanning(): void; handleFrame(timestamp: number, frame: XRFrame | undefined, screenCenterOffsetY: number): void; getAnchorGroup(): THREE.Group; dispose(): void; }`
    - `export function createArSessionController(options: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; overlayRoot: HTMLElement; store: VisualizerStore; }): ArSessionController`

- [ ] **Step 1: Write the failing WebXR support, manual 70 cm placement & 3-second glossy-desk fallback tests in `tests/arController.test.ts`**

```typescript
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import { buildReferenceDeskGroup } from '../src/scene/deskPreview';
import {
  computeForwardManualAnchorPose,
  createArSessionController,
} from '../src/xr/arController';

describe('arController & deskPreview', () => {
  it('projects manual 70 cm placement horizontally level ahead of tilted phone camera and faces viewer', () => {
    const viewerPos = new THREE.Vector3(0, 1.15, 0);
    // Camera pitched downward -25 deg looking at desk, yawed 0 deg (looking down -Z)
    const viewerQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(-THREE.MathUtils.degToRad(25), 0, 0, 'YXZ'),
    );
    const pose = computeForwardManualAnchorPose(viewerPos, viewerQuat, 0.7);

    expect(pose.position.x).toBeCloseTo(0, 4);
    expect(pose.position.z).toBeCloseTo(-0.7, 3);
    // Dropped slightly below eye level (~desk height offset -0.35 m) so monitor sits at natural desk level
    expect(pose.position.y).toBeCloseTo(1.15 - 0.35, 3);
    // Monitor +Z faces back toward viewer at z = 0 -> yaw = 0
    expect(pose.yawRad).toBeCloseTo(0, 4);
  });

  it('reports unsupported cleanly when navigator.xr is absent and builds 1.40 x 0.70 m virtual desk', async () => {
    const store = createVisualizerStore();
    const renderer = { xr: { enabled: true, getSession: () => null } } as unknown as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const overlayRoot = document.createElement('div');

    const ctrl = createArSessionController({ renderer, scene, overlayRoot, store });
    const status = await ctrl.detectSupport();
    expect(['unsupported', 'insecure-context']).toContain(status);

    const desk = buildReferenceDeskGroup();
    const box = new THREE.Box3().setFromObject(desk);
    expect(box.max.x - box.min.x).toBeCloseTo(1.4, 2);
    expect(box.max.z - box.min.z).toBeCloseTo(0.7, 2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/arController.test.ts`
Expected: FAIL with cannot resolve `../src/scene/deskPreview` or `../src/xr/arController`.

- [ ] **Step 3: Implement `src/scene/deskPreview.ts` and `src/xr/arController.ts`**

- In `src/scene/deskPreview.ts`: build a `1.40 m × 0.70 m` matte desk slab whose top surface lies at `y = 0` (`z` from `-0.35` to `+0.35`), a `10 cm` metric grid overlay, and a compact tenkeyless keyboard (`0.36 × 0.14 m`) + desk mat (`0.80 × 0.35 m`) silhouette in front of the anchor (`+z`) for instant human scale intuition; wrap `OrbitControls` from `three/examples/jsm/controls/OrbitControls.js` starting camera at `(0, 0.45, 0.85)` targeting `(0, 0.25, 0)`.
- In `src/xr/arController.ts`:
  - `detectSupport()`: returns `'insecure-context'` if `!window.isSecureContext`, `'unsupported'` if `!navigator.xr`, else awaits `navigator.xr.isSessionSupported('immersive-ar')` (catching rejections safely -> `'unsupported'`) and updates `store.setArSessionState(false, result)`.
  - `startSession()`: requests `immersive-ar` with `requiredFeatures: ['local']`, `optionalFeatures: ['hit-test', 'dom-overlay']`, `domOverlay: { root: overlayRoot }`, creates viewer `requestHitTestSource`, creates a circular desk reticle mesh, records scan start timestamp, and listens for WebXR `'select'` (plus single-finger drag on overlay canvas area outside HUD controls) to place/move `anchorGroup` at the latest hit-test pose oriented toward the viewer horizontally.
  - `handleFrame()`: updates hit-test reticle when unplaced; if `>= 3000 ms` elapses without any hit-test result while unplaced, sets `arStatus` to `'scanning-slow'`; when placed, computes exact 3D Euclidean distance from `viewerPose.transform.position` to `(anchorPos.x, anchorPos.y + screenCenterOffsetY, anchorPos.z)` and updates `store.setViewerDistanceM(dist)`.
  - `placeManualAhead(0.7)`: uses `computeForwardManualAnchorPose` from the latest viewer pose (`0.70 m` horizontally forward, `-0.35 m` vertical desk offset below phone lens) to anchor immediately on glossy/glass desks and transitions `arStatus` to `'placed'`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/arController.test.ts`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add src/scene/deskPreview.ts src/xr/arController.ts tests/arController.test.ts
git commit -m "feat: add 3D reference desk preview and WebXR immersive-ar hit-test controller"
```

---

### Task 5: XSS-Safe Glassmorphic HUD, Pixel 11 Pro Setup Modal, Main Entry & Security Audit

**Files:**
- Create: `src/ui/dom.ts`
- Create: `src/ui/hud.ts`
- Create: `src/styles.css`
- Create: `src/main.ts`
- Test: `tests/hud.test.ts`

**Interfaces:**
- Consumes:
  - `src/domain/monitors.ts`: `MONITOR_PRESETS`, `AspectRatioKey`, `computeMonitorMetrics`, `computeHorizontalFovDeg`, `metersToCm`, `metersToInches`
  - `src/state/store.ts`: `VisualizerStore`, `createVisualizerStore`
  - `src/scene/monitorMesh.ts`: `buildMonitorGroup`, `buildGhostGroup`, `disposeObject3D`, `getScreenCenterLocalY`
  - `src/scene/deskPreview.ts`: `createDeskPreviewController`
  - `src/xr/arController.ts`: `createArSessionController`
- Produces:
  - `src/ui/dom.ts`:
    - `export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Record<string, string>, children?: readonly (Node | string)[]): HTMLElementTagNameMap[K]`
    - `export function clearChildren(node: Element): void`
  - `src/ui/hud.ts`:
    - `export interface HudActions { onToggleAr(): void; onPlaceManualAhead(): void; onReanchor(): void; }`
    - `export function createHud(overlayRoot: HTMLElement, store: VisualizerStore, actions: HudActions): { destroy(): void }`

- [ ] **Step 1: Write the failing HUD interaction & XSS-safe rendering tests in `tests/hud.test.ts`**

```typescript
import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import { createHud } from '../src/ui/hud';

describe('HUD controls and XSS-safe DOM updates', () => {
  it('renders preset buttons, switches sizes in one tap, and updates cm/in + distance/FOV readout', () => {
    const store = createVisualizerStore();
    store.setViewerDistanceM(0.68);
    const root = document.createElement('div');
    const actions = {
      onToggleAr: vi.fn(),
      onPlaceManualAhead: vi.fn(),
      onReanchor: vi.fn(),
    };

    const hud = createHud(root, store, actions);
    expect(root.textContent).toContain('27"');
    expect(root.textContent).toContain('68 cm');
    expect(root.textContent).toContain('FOV');

    const btn34 = root.querySelector<HTMLButtonElement>('[data-preset-id="34-21x9"]')!;
    btn34.click();
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(root.textContent).toContain('21:9');

    const ghostBtn = root.querySelector<HTMLButtonElement>('[data-action="toggle-ghost"]')!;
    ghostBtn.click();
    expect(store.getState().ghost?.spec.id).toBe('34-21x9');
    hud.destroy();
  });

  it('promotes Place 70 cm Ahead button during slow AR surface scan and opens Pixel setup modal safely', () => {
    const store = createVisualizerStore();
    store.setArSessionState(true, 'scanning-slow');
    const root = document.createElement('div');
    const onPlaceManualAhead = vi.fn();
    createHud(root, store, {
      onToggleAr: vi.fn(),
      onPlaceManualAhead,
      onReanchor: vi.fn(),
    });

    const manualBtn = root.querySelector<HTMLButtonElement>('[data-action="place-ahead"]')!;
    expect(manualBtn.hidden).toBe(false);
    manualBtn.click();
    expect(onPlaceManualAhead).toHaveBeenCalledTimes(1);

    const helpBtn = root.querySelector<HTMLButtonElement>('[data-action="open-help"]')!;
    helpBtn.click();
    expect(root.textContent).toContain('adb reverse tcp:5173 tcp:5173');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/hud.test.ts`
Expected: FAIL with cannot resolve `../src/ui/hud`.

- [ ] **Step 3: Implement `src/ui/dom.ts`, `src/ui/hud.ts`, `src/styles.css`, and `src/main.ts`**

- `src/ui/dom.ts`: implement `el` (using `document.createElement`, `setAttribute`, `document.createTextNode`) and `clearChildren` (`node.replaceChildren()`). Never touch `innerHTML`.
- `src/ui/hud.ts`: build top status bar (dimensions in `cm` & `in`, live `viewerDistanceM` in `cm`/`in` + `FOV °`, `Start AR` / `Exit AR` CTA, `Re-place` & `Reset`, `?` setup modal button), center prompt banner when `isArActive && arStatus !== 'placed'` (with `[data-action="place-ahead"]` `"Place 70 cm Ahead"` button always accessible during AR scanning and visually highlighted when `arStatus === 'scanning-slow'`), bottom controls (height slider `5–35 cm`, yaw slider `-180°..+180°`, `Ghost` toggle `[data-action="toggle-ghost"]`, `Curve` cycle button, `Stand / Arm` toggle, and horizontal pill bar for all 6 `MONITOR_PRESETS` `[data-preset-id="..."]` + `Custom` popover form), and the non-blocking Pixel 11 Pro help modal documenting `adb reverse tcp:5173 tcp:5173` -> `http://localhost:5173` and HTTPS static hosting. Call `event.stopPropagation()` on HUD pointer/click events so WebXR `'select'` taps on HUD buttons do not re-anchor the monitor!
- `src/styles.css`: translucent dark glassmorphic HUD (`backdrop-filter: blur(12px)`), `min-height: 44px` touch pills, `env(safe-area-inset-bottom)` padding for Pixel gesture bar, `#hud-root { pointer-events: none }` with interactive panels set to `pointer-events: auto`.
- `src/main.ts`: initialize `THREE.WebGLRenderer({ antialias: true, alpha: true })` with `renderer.xr.enabled = true`, hemisphere + directional lighting, attach active monitor + optional ghost groups to `arController.getAnchorGroup()` (calling `disposeObject3D` before every mesh swap and applying `yawDeg` rotation around local Y), toggle `deskPreview.setEnabled(!state.isArActive)`, and run `renderer.setAnimationLoop(...)`.

- [ ] **Step 4: Run full test suite, typecheck, and production build**

Run: `npx vitest run && npm run typecheck && npm run build`
Expected: All 5 test files PASS, `tsc --noEmit` exits `0`, and `vite build` produces static `dist/` bundle cleanly.

- [ ] **Step 5: Verify zero unsafe DOM sinks or `0.0.0.0` bindings**

Run: `grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|document\\.write|alert\\(|confirm\\(|prompt\\(|0\\.0\\.0\\.0" src/ index.html vite.config.ts || echo "CLEAN"`
Expected: `CLEAN`

- [ ] **Step 6: Commit**

```bash
git add src/ui/dom.ts src/ui/hud.ts src/styles.css src/main.ts tests/hud.test.ts
git commit -m "feat: add WebXR DOM-overlay HUD, Pixel 11 Pro setup guide, and main scene loop"
```

---

## Verification Plan

### Functional & Unit Verification

- **Unit & Component Suite (`npx vitest run`)**: Verifies exact `1:1` metric active/outer/curved chord & sagitta dimensions, curved & close-range horizontal FOV stability, custom spec allow-list sanitization, Ghost Compare snapshot isolation, Three.js GPU resource disposal, manual `70 cm` horizontal forward placement math, and HUD interactions.
- **Type & Bundle Check (`npm run typecheck && npm run build`)**: Confirms strict TypeScript compilation and clean static asset generation in `dist/`.
- **Local Server Binding Check**: Start `npm run dev` (bound strictly to `127.0.0.1:5173`), verify `http://127.0.0.1:5173` responds with `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Permissions-Policy` headers, and verify 3D Virtual Desk Preview + preset/curve/stand/ghost switching in the browser.

### Automated Security Check

- **Dependency Validation (`scan_dependencies`)**: Scan all npm packages (`three`, `@types/three`, `vite`, `typescript`, `vitest`, `jsdom`) prior to installation in Task 1.
- **Security Guidelines Enforcement (`mandatory-secure-web-skills`)**:
  - Confirm zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `alert()`, `confirm()`, or `prompt()` across `src/` and `index.html`.
  - Confirm strict CSP without `unsafe-inline` or `unsafe-eval` in `script-src`, anti-clickjacking headers (`X-Frame-Options: DENY`, `frame-ancestors 'none'`), and least-privilege `Permissions-Policy` (`camera=(self), xr-spatial-tracking=(self), microphone=(), geolocation=()`).
  - Confirm dev/preview servers listen exclusively on `127.0.0.1` (never `0.0.0.0`).
- **Security Scanner**: Run a scan on all newly created files using the `run-security-scanner` skill to identify common vulnerabilities (e.g., XSS, SQL injection, unsafe configs). If findings are detected, auto-apply the fix and document the results.
- **Security Audit**: Audit the new code for design-level security issues (input validation, secrets handling, DOM safety, headers). Document findings and remediations in the `walkthrough.md` artifact using the `generate-security-audit-report` skill.
