# Mobile Collapsible HUD & Zoomed-Out 3D Overview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Free up mobile screen space with a collapsible HUD and give phone users clear spatial context via aspect-aware zoomed-out 3D framing, camera view presets, and an anchor-preserving full-screen `3D View` overlay inside AR.

**Architecture:** Extend `VisualizerStore` with `hudCollapsed`, `cameraPreset`, and `arOverviewOpen` plus state invariants; extract pure aspect-aware camera framing (`computeFramedCameraPose`) in `deskPreview.ts` shared by both the main 3D Studio Preview and a new lazy-mounted `arOverview.ts` overlay renderer inside `#hud-root`; update `hud.ts`, `styles.css`, `arController.ts`, and `main.ts` to coordinate collapsible mobile controls, view preset pills, and anchor-safe AR ↔ 3D switching.

**Tech Stack:** TypeScript, Vite, Three.js (`PerspectiveCamera`, `OrbitControls`, `WebGLRenderer`), WebXR DOM Overlay, Vitest + jsdom.

**Spec:** [2026-12-14-mobile-spatial-view-design.md](file:///home/angus/ar_monitor/docs/superpowers/specs/2026-12-14-mobile-spatial-view-design.md)

## Global Constraints
- Safe DOM construction only (`el`, `svgIcon`, `textContent`, `replaceChildren`); never use `innerHTML`, `outerHTML`, or inline event handlers.
- Keep styles in external `src/styles.css` (loaded via `<link>` in `index.html`, never imported from `src/main.ts`) to satisfy strict `style-src` CSP.
- Every interactive HUD panel and the in-AR 3D overlay container must call `event.preventDefault()` on `beforexrselect` and stop pointer propagation so touch input never leaks into WebXR select/drag.
- Never end or restart the WebXR `immersive-ar` session when toggling `3D View`.
- Strictly clamp all finite numeric camera, aspect, and offset values; `npm run typecheck`, `npm test`, and `npm run build` must all pass.

## Review Focus
1. **Extreme or invalid viewport aspect ratios** (`0.42` portrait phone, `0`, `NaN`, `Infinity`) in `computeFramedCameraPose` — must clamp aspect ≥ `0.25`, produce finite coordinates, and fit the full 1.40 m desk + monitor width with margin. *(Tested in Task 2)*
2. **Touch orbiting inside in-AR `3D View`** — must disable `ar-drag-active`, prevent `beforexrselect`, and stop pointer propagation so the AR monitor anchor never drifts. *(Tested in Task 3)*
3. **Entering Desk Calibration, tapping Re-place, or exiting AR while `3D View` is open or HUD is collapsed** — must automatically set `arOverviewOpen = false` (disposing the overlay renderer) and force `hudCollapsed = false` when entering calibration so prompts remain visible. *(Tested in Task 1 & Task 3)*
4. **Repeatedly opening and closing `3D View` in AR** — must lazily create the secondary `WebGLRenderer` on open and call `dispose()` + remove the canvas on close without leaking contexts or event listeners. *(Tested in Task 3)*
5. **Live state sync while `3D View` is open** — changing monitor preset, curvature, mount mode, ghost, or sliders while `arOverviewOpen === true` must update the overview scene immediately and preserve calibrated `deskDepthM`. *(Tested in Task 3 & Task 4)*

---

### Task 1: Store State & Invariants for Collapsible HUD, Camera Presets, and In-AR 3D View

**Files:**
- Modify: `src/state/store.ts`
- Test: `tests/store.test.ts`

**Interfaces:**
- Consumes: existing `VisualizerState`, `VisualizerStore`, `ArStatus`, `CalibrationStage` in `src/state/store.ts`.
- Produces:
  - `export type CameraPresetKey = 'overview' | 'top-down' | 'chair';`
  - `VisualizerState` fields: `readonly hudCollapsed: boolean; readonly cameraPreset: CameraPresetKey; readonly arOverviewOpen: boolean;`
  - `VisualizerStore` methods:
    - `setHudCollapsed(collapsed: boolean): void;`
    - `toggleHudCollapsed(): void;`
    - `setCameraPreset(preset: CameraPresetKey): void;`
    - `setArOverviewOpen(open: boolean): void;`
    - `toggleArOverview(): void;`

- [ ] **Step 1: Write the failing tests in `tests/store.test.ts`**

```ts
it('manages hudCollapsed, cameraPreset, and arOverviewOpen with AR/calibration invariants', () => {
  const store = createVisualizerStore();
  expect(store.getState().hudCollapsed).toBe(false);
  expect(store.getState().cameraPreset).toBe('overview');
  expect(store.getState().arOverviewOpen).toBe(false);

  // arOverviewOpen cannot open when AR is inactive
  store.setArOverviewOpen(true);
  expect(store.getState().arOverviewOpen).toBe(false);

  // Camera presets switch cleanly
  store.setCameraPreset('top-down');
  expect(store.getState().cameraPreset).toBe('top-down');
  store.setCameraPreset('chair');
  expect(store.getState().cameraPreset).toBe('chair');

  // HUD collapse toggles cleanly
  store.toggleHudCollapsed();
  expect(store.getState().hudCollapsed).toBe(true);

  // When AR is active and idle, 3D View can open
  store.setArSessionState(true, 'placed');
  store.toggleArOverview();
  expect(store.getState().arOverviewOpen).toBe(true);

  // Starting calibration closes 3D View and expands HUD so prompts stay visible
  store.setCalibrationState('pick-front');
  expect(store.getState().arOverviewOpen).toBe(false);
  expect(store.getState().hudCollapsed).toBe(false);

  // Cannot reopen 3D View during calibration
  store.setArOverviewOpen(true);
  expect(store.getState().arOverviewOpen).toBe(false);

  // Ending AR session closes 3D View
  store.setCalibrationState('idle');
  store.setArOverviewOpen(true);
  expect(store.getState().arOverviewOpen).toBe(true);
  store.setArSessionState(false, 'ready');
  expect(store.getState().arOverviewOpen).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL because `setHudCollapsed`, `setCameraPreset`, and `setArOverviewOpen` do not exist yet.

- [ ] **Step 3: Implement store state and invariants in `src/state/store.ts`**

Add `CameraPresetKey` and default state (`hudCollapsed: false`, `cameraPreset: 'overview'`, `arOverviewOpen: false`). Enforce:
- `setArOverviewOpen(open)` / `toggleArOverview()` only allows `true` when `state.isArActive && state.calibrationStage === 'idle'`.
- `setCalibrationState(stage, ...)`: when `stage !== 'idle'`, also patch `arOverviewOpen: false, hudCollapsed: false`.
- `setArSessionState(isArActive, arStatus)`: when `!isArActive`, also patch `arOverviewOpen: false`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/state/store.ts tests/store.test.ts
git commit -m "feat(store): add collapsible HUD, camera preset, and AR overview state"
```

---

### Task 2: Aspect-Aware 3D Camera Framing & View Presets in `deskPreview.ts`

**Files:**
- Modify: `src/scene/deskPreview.ts`
- Test: `tests/deskPreview.test.ts` (Create)

**Interfaces:**
- Consumes: `CameraPresetKey` from `src/state/store.ts`; `DEFAULT_DESK_DEPTH_M`, `clampDeskDepthMeters` from `src/domain/monitors.ts`.
- Produces:
  - `export interface CameraFramingParams { readonly aspect: number; readonly vFovDeg: number; readonly deskWidthM: number; readonly deskDepthM: number; readonly monitorChordWidthM: number; readonly screenCenterY: number; readonly screenZ: number; readonly preset: CameraPresetKey; }`
  - `export interface CameraPose { readonly position: THREE.Vector3; readonly target: THREE.Vector3; }`
  - `export function computeFramedCameraPose(params: CameraFramingParams): CameraPose`
  - Extended `DeskPreviewController` methods:
    - `applyCameraPreset(preset: CameraPresetKey, framing: { monitorChordWidthM: number; screenCenterY: number; screenZ: number }): void;`
    - `handleResize(framing: { monitorChordWidthM: number; screenCenterY: number; screenZ: number }): void;`

- [ ] **Step 1: Write the failing tests in `tests/deskPreview.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import { computeFramedCameraPose } from '../src/scene/deskPreview';

describe('computeFramedCameraPose', () => {
  it('pulls overview camera farther back on narrow portrait phones than on desktop so the full 1.40 m desk fits', () => {
    const desktop = computeFramedCameraPose({
      aspect: 16 / 9,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.81,
      screenCenterY: 0.3,
      screenZ: -0.15,
      preset: 'overview',
    });
    const portrait = computeFramedCameraPose({
      aspect: 9 / 19.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.81,
      screenCenterY: 0.3,
      screenZ: -0.15,
      preset: 'overview',
    });

    const desktopDist = desktop.position.distanceTo(desktop.target);
    const portraitDist = portrait.position.distanceTo(portrait.target);
    expect(portraitDist).toBeGreaterThan(desktopDist * 1.8);
    expect(portraitDist).toBeGreaterThanOrEqual(2.5);
    expect(portraitDist).toBeLessThanOrEqual(4.6);
  });

  it('positions top-down nearly overhead and chair at seated eye-level distance', () => {
    const topDown = computeFramedCameraPose({
      aspect: 0.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.8,
      monitorChordWidthM: 1.2,
      screenCenterY: 0.3,
      screenZ: -0.2,
      preset: 'top-down',
    });
    expect(topDown.position.y).toBeGreaterThan(1.8);
    expect(Math.abs(topDown.position.z - topDown.target.z)).toBeLessThan(0.35);

    const chair = computeFramedCameraPose({
      aspect: 0.5,
      vFovDeg: 55,
      deskWidthM: 1.4,
      deskDepthM: 0.7,
      monitorChordWidthM: 0.61,
      screenCenterY: 0.32,
      screenZ: -0.15,
      preset: 'chair',
    });
    expect(chair.position.z - (-0.15)).toBeCloseTo(0.72, 2);
    expect(chair.position.y).toBeGreaterThanOrEqual(0.38);
  });

  it('handles non-finite or zero aspect ratios safely without NaN', () => {
    for (const badAspect of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const pose = computeFramedCameraPose({
        aspect: badAspect,
        vFovDeg: 55,
        deskWidthM: 1.4,
        deskDepthM: 0.7,
        monitorChordWidthM: 0.61,
        screenCenterY: 0.3,
        screenZ: -0.15,
        preset: 'overview',
      });
      expect(Number.isFinite(pose.position.x)).toBe(true);
      expect(Number.isFinite(pose.position.y)).toBe(true);
      expect(Number.isFinite(pose.position.z)).toBe(true);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/deskPreview.test.ts`
Expected: FAIL with `computeFramedCameraPose is not a function`.

- [ ] **Step 3: Implement `computeFramedCameraPose` and update `createDeskPreviewController` in `src/scene/deskPreview.ts`**

- Implement `computeFramedCameraPose(params)` with:
  - Safe aspect clamp (`Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, Math.min(4, aspect)) : 1`) and `vFovDeg` clamp (`[20, 100]`).
  - `hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * safeAspect)`.
  - `overview`: fit `Math.max(deskWidthM, monitorChordWidthM + 0.24)` horizontally with `1.18` padding, clamped to `[1.15, 4.6]`, elevated at `28°` pitch and `16°` azimuth aimed at `(0, screenCenterY * 0.65, 0)`.
  - `top-down`: fit both `Math.max(deskWidthM, monitorChordWidthM + 0.2)` horizontally and `deskDepthM + 0.25` vertically with `1.18` padding, clamped to `[1.2, 4.8]`, polar angle `0.08 rad` (+Z) aimed at `(0, 0.05, 0)`.
  - `chair`: position `(0, Math.max(0.38, screenCenterY), screenZ + 0.72)`, target `(0, screenCenterY, screenZ)`.
- Increase `controls.maxDistance` to `5.0`.
- Track `hasUserOrbited` via `controls.addEventListener('start', ...)` so `handleResize` re-frames automatically until the user manually orbits, and `applyCameraPreset` resets `hasUserOrbited = false` and snaps cleanly to the requested preset.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/deskPreview.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/scene/deskPreview.ts tests/deskPreview.test.ts
git commit -m "feat(preview): add aspect-aware 3D camera framing and view presets"
```

---

### Task 3: Anchor-Preserving In-AR 3D Overview Module & AR Drag Coordination

**Files:**
- Create: `src/scene/arOverview.ts`
- Modify: `src/xr/arController.ts`
- Test: `tests/arOverview.test.ts` (Create)
- Test: `tests/arController.test.ts`

**Interfaces:**
- Consumes:
  - `VisualizerState` from `src/state/store.ts`
  - `computeDeskPlacementMetrics`, `computeMonitorMetrics` from `src/domain/monitors.ts`
  - `buildReferenceDeskGroup`, `computeFramedCameraPose` from `src/scene/deskPreview.ts`
  - `buildMonitorGroup`, `buildGhostGroup`, `disposeObject3D`, `getScreenCenterLocalY` from `src/scene/monitorMesh.ts`
- Produces:
  - `export interface ArOverviewController { open(state: VisualizerState): void; sync(state: VisualizerState): void; close(): void; isOpen(): boolean; dispose(): void; }`
  - `export function createArOverviewController(options: { container: HTMLElement; createRenderer?: () => THREE.WebGLRenderer }): ArOverviewController`

- [ ] **Step 1: Write the failing tests in `tests/arOverview.test.ts` and `tests/arController.test.ts`**

In `tests/arOverview.test.ts`:
- Test lazy renderer creation on `open(state)`, canvas mounted into `container`, `container.hidden === false`.
- Test `sync(state)` updates desk depth, monitor preset, ghost, and camera preset while open.
- Test `close()` disposes the renderer, removes the canvas, sets `container.hidden = true`, and supports reopening cleanly without leaking.
- Test `beforexrselect` on `container` calls `event.preventDefault()` and `pointerdown` calls `event.stopPropagation()`.

In `tests/arController.test.ts`:
- Test that when `store.setArOverviewOpen(true)` is active on a placed AR monitor, `overlayRoot.classList.contains('ar-drag-active')` becomes `false` and viewport pointer drags do not mutate `lateralOffsetM` or `screenBottomHeightM`; closing `arOverviewOpen` restores `ar-drag-active`.
- Test that calling `resetToReticleScanning()` or `startDeskCalibration()` closes `arOverviewOpen`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/arOverview.test.ts tests/arController.test.ts`
Expected: FAIL (module not found / drag not paused when `arOverviewOpen`).

- [ ] **Step 3: Implement `src/scene/arOverview.ts` and update `src/xr/arController.ts`**

- In `src/scene/arOverview.ts`:
  - Accept injectable `createRenderer` (defaults to `new THREE.WebGLRenderer({ antialias: true, alpha: false })`) so jsdom unit tests can verify full lifecycle without headless WebGL.
  - On `open(state)`: mount canvas into `container`, build warm studio lighting matching `main.ts`, `PerspectiveCamera(55, aspect, 0.02, 30)`, `OrbitControls` with `maxDistance = 5.0`, `requestAnimationFrame` loop, and `window` resize handler; call `sync(state)` and frame camera with `computeFramedCameraPose`.
  - On `sync(state)`: rebuild desk/monitor/ghost meshes only when their keys change; apply `lateralOffsetM`, back-edge-aligned `Z` (`-deskDepthM / 2 + screenZFromBackEdgeM`), and `yawDeg`; when `cameraPreset` changes, re-apply `computeFramedCameraPose`.
  - On `close()`: cancel rAF, remove resize listener, dispose `OrbitControls`, `disposeObject3D(scene)`, call `renderer.dispose()`, clear canvas, hide container.
  - Attach `beforexrselect` (`preventDefault`) and pointer `stopPropagation` listeners on `container`.
- In `src/xr/arController.ts`:
  - Subscribe to `store` (or check `store.getState().arOverviewOpen`) inside `syncOverlayDragMode()` and `onViewportPointerDown`/`Move` so `canDrag` is `activeSession !== null && isPlaced && calibrationStage === 'idle' && !store.getState().arOverviewOpen`.
  - Ensure `resetToReticleScanning()` calls `store.setArOverviewOpen(false)` and `dispose()` unsubscribes from `store`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/arOverview.test.ts tests/arController.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/scene/arOverview.ts src/xr/arController.ts tests/arOverview.test.ts tests/arController.test.ts
git commit -m "feat(ar): add anchor-preserving in-AR 3D overview and pause AR drag while open"
```

---

### Task 4: Collapsible Mobile HUD, Camera Preset Strip & `3D View` Toggle

**Files:**
- Modify: `src/ui/hud.ts`
- Modify: `src/styles.css`
- Test: `tests/hud.test.ts`

**Interfaces:**
- Consumes: `VisualizerStore` (`hudCollapsed`, `cameraPreset`, `arOverviewOpen` + setters/toggles) from `src/state/store.ts`.
- Produces:
  - Extended `HudActions`: optional or required `onSelectCameraPreset?(preset: CameraPresetKey): void` (defaulting to `store.setCameraPreset(preset)` if omitted, or wired explicitly in `main.ts`).
  - HUD DOM controls with stable `data-action` / `data-camera-preset` attributes:
    - `[data-action="toggle-hud"]` (collapse/expand button in top bar + floating `Controls` pill when collapsed)
    - `[data-action="toggle-ar-overview"]` (`3D View` / `Back to AR` button visible when `isArActive && calibrationStage === 'idle'`)
    - `[data-camera-preset="overview" | "top-down" | "chair"]` pill bar visible when `!isArActive || arOverviewOpen`
    - `.hud-ar-overview-layer` full-screen mount container returned from `createHud` (`{ destroy(): void; arOverviewContainer: HTMLElement }`) positioned behind HUD panels (`z-index: 1`) while panels sit above (`z-index: 2`).

- [ ] **Step 1: Write the failing tests in `tests/hud.test.ts`**

Add tests verifying:
1. Tapping `[data-action="toggle-hud"]` toggles `store.getState().hudCollapsed`, hides `.hud-bottom-dock`, shows the compact floating pill (`.hud-collapsed-bar`) with monitor label + front space, and tapping the floating `Controls` pill expands the dock again.
2. Camera preset pills (`Overview`, `Top-Down`, `Chair`) are visible in 3D Preview and in AR `3D View`, hidden during normal AR camera view, and clicking one updates `store.getState().cameraPreset`.
3. `[data-action="toggle-ar-overview"]` is hidden outside AR, visible in AR (`3D View`), toggles `store.getState().arOverviewOpen` and switches label to `Back to AR`, and `Escape` closes `arOverviewOpen`.
4. All new panels/pills prevent `beforexrselect`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/hud.test.ts`
Expected: FAIL because new controls and `arOverviewContainer` do not exist yet.

- [ ] **Step 3: Implement collapsible HUD, camera presets, and `3D View` toggle in `src/ui/hud.ts` and `src/styles.css`**

- In `src/ui/hud.ts`:
  - Create `.hud-ar-overview-layer` (hidden by default) as the first child of `overlayRoot` and return `arOverviewContainer` from `createHud`.
  - Add a compact `.hud-panel.hud-collapsed-bar` shown when `state.hudCollapsed && !isCalibrating`: displays monitor title, compact metric (`Front XX cm`), `3D View` / `Back to AR` button (when `isArActive`), `Controls` expand button, and `Exit AR` / `Start AR`.
  - Add a subtle collapse button (`Hide` / chevron-down icon) in `.hud-top-bar` and a `3D View` / `Back to AR` button in `.hud-top-actions`.
  - Add a sleek `.hud-camera-bar` with `Overview`, `Top-Down`, and `Chair` pills shown when `!state.isArActive || state.arOverviewOpen`.
  - When `state.hudCollapsed` is true (and not calibrating), hide `.hud-top-bar`, `.hud-bottom-dock`, and `.hud-custom-popover`, showing only `.hud-collapsed-bar` (and `.hud-camera-bar` if in 3D Preview or `3D View`) plus scan banner if scanning.
  - Extend `Escape` handler to close `arOverviewOpen` when open.
- In `src/styles.css`:
  - Style `.hud-ar-overview-layer` (`position: fixed; inset: 0; z-index: 1; background: radial-gradient(...)`), ensure `.hud-panel` and `.hud-camera-bar` sit at `z-index: 2`, style `.hud-collapsed-bar` as a slim single-row floating pill at the top with a floating `Controls` pill or compact inline button, and refine `@media (max-width: 520px)` + landscape styles so collapsed mode frees ~90% of the viewport.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/hud.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ui/hud.ts src/styles.css tests/hud.test.ts
git commit -m "feat(hud): add collapsible mobile HUD, camera presets, and 3D View toggle"
```

---

### Task 5: Wire `main.ts` Integration, Mobile Auto-Collapse & Full Verification

**Files:**
- Modify: `src/main.ts`
- Modify: `tests/hud.test.ts` (verify CSP / no inline style import still holds)

**Interfaces:**
- Consumes: `createArOverviewController` (`src/scene/arOverview.ts`), updated `DeskPreviewController` (`src/scene/deskPreview.ts`), updated `createHud` (`src/ui/hud.ts`), updated `VisualizerStore` (`src/state/store.ts`).
- Produces: Complete end-to-end app wiring in `src/main.ts`.

- [ ] **Step 1: Wire `src/main.ts`**

- Instantiate `arOverview = createArOverviewController({ container: hud.arOverviewContainer })`.
- In `syncScene(state)`:
  - Compute active monitor `metrics` and `activePlacement`, then sync `arOverview`:
    - If `state.arOverviewOpen && !arOverview.isOpen()`, call `arOverview.open(state)`.
    - Else if `!state.arOverviewOpen && arOverview.isOpen()`, call `arOverview.close()`.
    - Else if `state.arOverviewOpen`, call `arOverview.sync(state)`.
  - Track `lastCameraPreset`: when `state.cameraPreset !== lastCameraPreset` (or on initial bootstrap), call `deskPreview.applyCameraPreset(state.cameraPreset, { monitorChordWidthM: metrics.chordWidthM, screenCenterY: currentScreenCenterLocalY, screenZ: targetMonitorZ })`.
  - Auto-collapse HUD on mobile viewports (`window.matchMedia('(max-width: 768px), (pointer: coarse)').matches`) when `arStatus` transitions from non-`'placed'` to `'placed'` (only on the transition, so the user can re-expand freely).
- In `window.addEventListener('resize', ...)`: after updating `camera.aspect` and `renderer.setSize(...)`, call `deskPreview.handleResize(...)`.
- In `HudActions`: wire `onSelectCameraPreset(preset)` so clicking an already-selected preset pill still re-frames the camera back to that preset cleanly.

- [ ] **Step 2: Run full verification suite**

Run:
```bash
npm run typecheck
npm test
npm run build
```
Expected: All three exit with code `0` and all unit tests pass.

- [ ] **Step 3: Commit**

```bash
git add src/main.ts tests/hud.test.ts
git commit -m "feat: integrate collapsible mobile HUD, portrait 3D framing, and in-AR 3D view"
```
