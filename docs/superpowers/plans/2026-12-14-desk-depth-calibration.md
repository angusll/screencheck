# AR Desk Depth Calibration & Stand/Arm Placement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a Measure-app-style 2-point AR desk depth calibration flow that locks the real desk's back edge and depth (`40–120 cm`), aligns the monitor flush against the back edge so toggling **Desk Stand ↔ Floating Arm** physically shifts the screen forward/back, and adds a **Depth** slider + live **Front Space** readout across AR and 3D Virtual Desk Preview.

**Architecture:** Extend the existing 5-layer TypeScript + Three.js architecture without breaking existing `1:1` monitor geometry: add pure back-edge clearance & front-space math in `src/domain/monitors.ts`, desk-depth & calibration state in `src/state/store.ts`, a 2-point WebXR tape-measure + back-edge frame in `src/xr/arController.ts` with dynamic desk resizing in `src/scene/deskPreview.ts`, and XSS-safe calibration controls + Depth/Desk-Depth sliders in `src/ui/hud.ts` wired into `src/main.ts`.

**Tech Stack:** TypeScript 5.x, Vite 6.x, Three.js, Vitest + `jsdom`.

**Spec:** `docs/superpowers/specs/2026-12-14-desk-depth-calibration-design.md`

## Global Constraints

- Keep `monitorMesh.ts` local `(0, 0, 0)` at the screen face center; apply back-edge-relative forward Z offset on the monitor/ghost groups in `src/main.ts`.
- Numeric bounds: `deskDepthM` clamped to `[0.40, 1.20]` m (default `0.70` m), `depthOffsetM` clamped to `[0, maxForwardOffsetM]` where `maxForwardOffsetM = Math.max(0, deskDepthM - backClearanceM - 0.05)`.
- Back-edge clearance constants: `'arm'` = `0.06` m (`6 cm`); `'stand'` = `Math.max(metrics.standDepthM - 0.03, metrics.panelThicknessM + 0.055)`.
- Minimum horizontal calibration span: reject accidental double-taps (`< 0.10 m` horizontal distance between front and back points) without collapsing the desk.
- Zero unsafe DOM sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `alert`, `confirm`, `prompt`), `beforexrselect` prevented on all new HUD panels/buttons, and `127.0.0.1:5173` server binding unchanged.

## Review Focus

- Accidental double-tap during calibration (`frontPoint` and `backPoint` `< 0.10 m` apart): `computeDeskFrameFromEdgePoints` returns `null` and `captureCalibrationPoint()` returns `false` while staying in `'pick-back'` so the user can move to the real back edge.
- Shallow desk (`40 cm`) with a large monitor stand (`49"` `32:9`, `standDepthM = 0.28 m`) and large `depthOffsetM` (`0.50 m`): `computeDeskPlacementMetrics` clamps `clampedDepthOffsetM` to `maxForwardOffsetM` and keeps `frontSpaceM >= 0`, never negative or `NaN`.
- Ghost Compare across Stand ↔ Arm toggle: pinning a ghost freezes `{ spec, curvature, mountMode, screenBottomHeightM, depthOffsetM }` so switching Stand ↔ Arm shifts only the live monitor along local `+Z` while the ghost stays at its pinned depth.
- Rapid desk-depth slider dragging in 3D Virtual Desk Preview: rebuilding the reference desk calls `disposeObject3D` on the previous desk group so no Three.js geometries or materials leak.
- Cancelling or ending AR mid-calibration (`'pick-front'` or `'pick-back'`): hides and resets the 3D tape line & start pin, resets `calibrationStage` to `'idle'` and `liveMeasureDistanceM` to `null`, and restores normal placement cleanly.

---

## File Map

- Modify: `src/domain/monitors.ts` — back-edge clearance, forward depth placement, front desk space, and depth clamping helpers.
- Modify: `src/state/store.ts` — `deskDepthM`, `deskCalibrated`, `depthOffsetM`, `calibrationStage`, `liveMeasureDistanceM`, and `GhostSnapshot.depthOffsetM`.
- Modify: `src/xr/arController.ts` — `computeDeskFrameFromEdgePoints`, 2-point AR calibration state machine, 3D tape line + endpoint pin + calibrated desk-edge guide lines.
- Modify: `src/scene/deskPreview.ts` — parameterized `buildReferenceDeskGroup(deskDepthM)` and `setDeskDepthM(deskDepthM)` with GPU disposal.
- Modify: `src/ui/hud.ts` — `Calibrate Desk` CTA, 2-step calibration prompt banner with live tape distance, `Depth` slider, desktop `Desk Depth` slider, and live `Front Space` readout.
- Modify: `src/styles.css` — layout polish for calibration banner and 3rd slider on mobile/desktop.
- Modify: `src/main.ts` — back-edge-relative Z placement for active & ghost monitors, desk preview depth sync, and calibration action wiring.
- Modify: `tests/monitors.test.ts`, `tests/store.test.ts`, `tests/arController.test.ts`, `tests/hud.test.ts` — unit & component tests for all new logic and Review Focus cases.

---

### Task 1: Desk Depth & Back-Edge Clearance Domain Math

**Files:**
- Modify: `src/domain/monitors.ts`
- Test: `tests/monitors.test.ts`

**Interfaces:**
- Consumes: existing `MonitorMetrics`, `MountMode`, `computeMonitorMetrics` in `src/domain/monitors.ts`
- Produces (`src/domain/monitors.ts`):
  - `export const DEFAULT_DESK_DEPTH_M = 0.7;`
  - `export const MIN_DESK_DEPTH_M = 0.4;`
  - `export const MAX_DESK_DEPTH_M = 1.2;`
  - `export const ARM_BACK_CLEARANCE_M = 0.06;`
  - `export interface DeskPlacementMetrics { readonly backClearanceM: number; readonly maxForwardOffsetM: number; readonly clampedDepthOffsetM: number; readonly screenZFromBackEdgeM: number; readonly frontSpaceM: number; }`
  - `export function clampDeskDepthMeters(value: unknown): number`
  - `export function clampDepthOffsetMeters(value: unknown): number`
  - `export function computeBackClearanceM(metrics: MonitorMetrics, mountMode: MountMode): number`
  - `export function computeDeskPlacementMetrics(metrics: MonitorMetrics, mountMode: MountMode, deskDepthM: number, depthOffsetM: number): DeskPlacementMetrics`

- [ ] **Step 1: Add failing desk-depth & Stand vs. Arm clearance tests in `tests/monitors.test.ts`**

```typescript
  it('computes back-edge clearance and front desk space so Stand shifts screen forward vs Arm', () => {
    const preset34 = MONITOR_PRESETS.find((p) => p.id === '34-21x9')!;
    const standMetrics = computeMonitorMetrics(preset34, '1800R', 'stand');
    const armMetrics = computeMonitorMetrics(preset34, '1800R', 'arm');

    const standPlacement = computeDeskPlacementMetrics(standMetrics, 'stand', 0.7, 0);
    const armPlacement = computeDeskPlacementMetrics(armMetrics, 'arm', 0.7, 0);

    expect(armPlacement.backClearanceM).toBeCloseTo(0.06, 4);
    expect(standPlacement.backClearanceM).toBeGreaterThan(armPlacement.backClearanceM + 0.1);
    expect(standPlacement.screenZFromBackEdgeM).toBeGreaterThan(armPlacement.screenZFromBackEdgeM);
    expect(armPlacement.frontSpaceM).toBeGreaterThan(standPlacement.frontSpaceM);
  });

  it('clamps desk depth, depth offset, and front space safely on shallow desks', () => {
    expect(clampDeskDepthMeters(0.2)).toBe(0.4);
    expect(clampDeskDepthMeters(2.0)).toBe(1.2);
    expect(clampDeskDepthMeters(NaN)).toBe(0.7);
    expect(clampDepthOffsetMeters(-0.1)).toBe(0);

    const preset49 = MONITOR_PRESETS.find((p) => p.id === '49-32x9')!;
    const stand49 = computeMonitorMetrics(preset49, '1000R', 'stand');
    const shallow = computeDeskPlacementMetrics(stand49, 'stand', 0.4, 0.5);
    expect(shallow.clampedDepthOffsetM).toBeCloseTo(shallow.maxForwardOffsetM, 4);
    expect(shallow.frontSpaceM).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(shallow.frontSpaceM)).toBe(true);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/monitors.test.ts`
Expected: FAIL with missing exports (`computeDeskPlacementMetrics`, `clampDeskDepthMeters`, `clampDepthOffsetMeters`).

- [ ] **Step 3: Implement desk depth & back-edge clearance helpers in `src/domain/monitors.ts`**

Implement the exported constants, `clampDeskDepthMeters` (`[0.4, 1.2]`, fallback `0.7`), `clampDepthOffsetMeters` (`[0, 1.0]`, fallback `0`), `computeBackClearanceM` (`0.06` for `'arm'`, `Math.max(metrics.standDepthM - 0.03, metrics.panelThicknessM + 0.055)` for `'stand'`), and `computeDeskPlacementMetrics` (`maxForwardOffsetM = Math.max(0, safeDeskDepth - backClearanceM - 0.05)`, `frontExtentM = mountMode === 'stand' ? Math.max(0.03, metrics.sagittaM) : metrics.sagittaM`, `frontSpaceM = Math.max(0, safeDeskDepth - screenZFromBackEdgeM - frontExtentM)`).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/monitors.test.ts`
Expected: PASS (6 passed).

- [ ] **Step 5: Commit**

```bash
git add src/domain/monitors.ts tests/monitors.test.ts
git commit -m "feat: add desk depth clamping and back-edge Stand vs Arm clearance math"
```

---

### Task 2: Store Desk Depth, Depth Offset & Calibration State

**Files:**
- Modify: `src/state/store.ts`
- Test: `tests/store.test.ts`

**Interfaces:**
- Consumes (`src/domain/monitors.ts`): `DEFAULT_DESK_DEPTH_M`, `clampDeskDepthMeters`, `clampDepthOffsetMeters`
- Produces (`src/state/store.ts`):
  - `export type CalibrationStage = 'idle' | 'pick-front' | 'pick-back';`
  - `GhostSnapshot` adds `readonly depthOffsetM: number;`
  - `VisualizerState` adds `readonly deskDepthM: number; readonly deskCalibrated: boolean; readonly depthOffsetM: number; readonly calibrationStage: CalibrationStage; readonly liveMeasureDistanceM: number | null;`
  - `VisualizerStore` adds `setDeskDepthM(depthM: unknown, calibrated?: boolean): void; setDepthOffsetM(offsetM: unknown): void; setCalibrationState(stage: CalibrationStage, liveDistanceM?: number | null): void;`

- [ ] **Step 1: Add failing store tests for desk depth, calibration state, and ghost depth isolation in `tests/store.test.ts`**

```typescript
  it('tracks desk depth, calibration stage, and freezes depthOffsetM inside ghost snapshot', () => {
    const store = createVisualizerStore();
    expect(store.getState().deskDepthM).toBe(0.7);
    expect(store.getState().deskCalibrated).toBe(false);
    expect(store.getState().depthOffsetM).toBe(0);
    expect(store.getState().calibrationStage).toBe('idle');

    store.setDeskDepthM(0.62, true);
    store.setDepthOffsetM(0.14);
    store.togglePinGhost();

    expect(store.getState().deskDepthM).toBeCloseTo(0.62, 4);
    expect(store.getState().deskCalibrated).toBe(true);
    expect(store.getState().ghost?.depthOffsetM).toBeCloseTo(0.14, 4);

    store.setDepthOffsetM(0.02);
    store.toggleMountMode();
    expect(store.getState().ghost?.depthOffsetM).toBeCloseTo(0.14, 4);
    expect(store.getState().ghost?.mountMode).toBe('stand');

    store.setCalibrationState('pick-back', 0.58);
    expect(store.getState().calibrationStage).toBe('pick-back');
    expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.58, 4);

    store.resetTransform();
    expect(store.getState().depthOffsetM).toBe(0);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/store.test.ts`
Expected: FAIL with missing `setDeskDepthM` / `deskDepthM`.

- [ ] **Step 3: Extend `src/state/store.ts` with desk depth & calibration state**

Add `CalibrationStage`, new `VisualizerState` fields (defaults: `deskDepthM: DEFAULT_DESK_DEPTH_M`, `deskCalibrated: false`, `depthOffsetM: 0`, `calibrationStage: 'idle'`, `liveMeasureDistanceM: null`), include `depthOffsetM` in `togglePinGhost()` snapshot, reset `depthOffsetM: 0` in `resetTransform()`, and implement `setDeskDepthM`, `setDepthOffsetM`, and `setCalibrationState`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/store.test.ts`
Expected: PASS (4 passed).

- [ ] **Step 5: Commit**

```bash
git add src/state/store.ts tests/store.test.ts
git commit -m "feat: track desk depth, calibration stage, and ghost depth offset in store"
```

---

### Task 3: 2-Point AR Tape Measure, Back-Edge Frame & Dynamic Desk Preview

**Files:**
- Modify: `src/xr/arController.ts`
- Modify: `src/scene/deskPreview.ts`
- Test: `tests/arController.test.ts`

**Interfaces:**
- Consumes:
  - `src/domain/monitors.ts`: `DEFAULT_DESK_DEPTH_M`, `clampDeskDepthMeters`
  - `src/state/store.ts`: `VisualizerStore`, `CalibrationStage`
- Produces:
  - `src/xr/arController.ts`:
    - `export interface CalibratedDeskFrame { readonly backEdgePos: { readonly x: number; readonly y: number; readonly z: number }; readonly yawRad: number; readonly deskDepthM: number; }`
    - `export function computeDeskFrameFromEdgePoints(frontPoint: THREE.Vector3, backPoint: THREE.Vector3): CalibratedDeskFrame | null`
    - `ArSessionController` adds `startDeskCalibration(): void; captureCalibrationPoint(): boolean; cancelDeskCalibration(): void;`
  - `src/scene/deskPreview.ts`:
    - `export function buildReferenceDeskGroup(deskDepthM?: number): THREE.Group`
    - `DeskPreviewController` adds `setDeskDepthM(deskDepthM: number): void;`

- [ ] **Step 1: Add failing 2-point calibration & dynamic desk preview tests in `tests/arController.test.ts`**

```typescript
  it('computes calibrated back-edge frame from front and back desk points and rejects double-taps < 10 cm', () => {
    const front = new THREE.Vector3(0, 0.75, 0.35);
    const back = new THREE.Vector3(0, 0.77, -0.30);
    const frame = computeDeskFrameFromEdgePoints(front, back)!;

    expect(frame).not.toBeNull();
    expect(frame.deskDepthM).toBeCloseTo(0.65, 3);
    expect(frame.backEdgePos.x).toBeCloseTo(0, 4);
    expect(frame.backEdgePos.y).toBeCloseTo(0.76, 4);
    expect(frame.backEdgePos.z).toBeCloseTo(-0.30, 4);
    // +Z points from back (-0.30) toward front (+0.35) -> yaw = 0
    expect(frame.yawRad).toBeCloseTo(0, 4);

    // Review Focus: accidental double-tap < 10 cm returns null
    expect(computeDeskFrameFromEdgePoints(front, new THREE.Vector3(0.02, 0.75, 0.33))).toBeNull();
  });

  it('runs 2-step AR desk calibration, aligns anchor to back edge, and handles cancel cleanly', async () => {
    const mockSession = createMockXrSession();
    const prevXr = Object.getOwnPropertyDescriptor(navigator, 'xr');
    Object.defineProperty(navigator, 'xr', {
      value: {
        isSessionSupported: vi.fn(async () => true),
        requestSession: vi.fn(async () => mockSession),
      },
      configurable: true,
    });

    try {
      const store = createVisualizerStore();
      const refSpace = {};
      const renderer = {
        xr: {
          enabled: true,
          setReferenceSpaceType: vi.fn(),
          setSession: vi.fn(async () => {}),
          getReferenceSpace: vi.fn(() => refSpace),
        },
      } as unknown as THREE.WebGLRenderer;
      const scene = new THREE.Scene();
      const ctrl = createArSessionController({
        renderer,
        scene,
        overlayRoot: document.createElement('div'),
        store,
      });

      await ctrl.startSession();
      ctrl.startDeskCalibration();
      expect(store.getState().calibrationStage).toBe('pick-front');

      const makeHitFrame = (x: number, y: number, z: number) =>
        ({
          getViewerPose: () => ({
            transform: { position: { x: 0, y: 1.15, z: 0.5 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
          }),
          getHitTestResults: () => [
            {
              getPose: () => ({
                transform: {
                  position: { x, y, z },
                  matrix: new THREE.Matrix4().makeTranslation(x, y, z).elements,
                },
              }),
            },
          ],
        }) as unknown as XRFrame;

      // Step 1: capture front edge
      ctrl.handleFrame(100, makeHitFrame(0, 0.75, 0.32), 0.3);
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('pick-back');

      // Step 2: move to back edge and check live tape distance
      ctrl.handleFrame(200, makeHitFrame(0, 0.75, -0.32), 0.3);
      expect(store.getState().liveMeasureDistanceM).toBeCloseTo(0.64, 2);

      // Capture back edge -> finishes calibration and places anchor at back edge
      expect(ctrl.captureCalibrationPoint()).toBe(true);
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().deskCalibrated).toBe(true);
      expect(store.getState().deskDepthM).toBeCloseTo(0.64, 2);
      expect(store.getState().arStatus).toBe('placed');
      expect(ctrl.getAnchorGroup().position.z).toBeCloseTo(-0.32, 3);

      // Starting and cancelling calibration resets stage cleanly
      ctrl.startDeskCalibration();
      expect(store.getState().calibrationStage).toBe('pick-front');
      ctrl.cancelDeskCalibration();
      expect(store.getState().calibrationStage).toBe('idle');
      expect(store.getState().liveMeasureDistanceM).toBeNull();
    } finally {
      if (prevXr) Object.defineProperty(navigator, 'xr', prevXr);
      else delete (navigator as unknown as Record<string, unknown>).xr;
    }
  });

  it('builds dynamic reference desk depth matching calibrated deskDepthM', () => {
    const desk = buildReferenceDeskGroup(0.9);
    const box = new THREE.Box3().setFromObject(desk);
    expect(box.max.z - box.min.z).toBeCloseTo(0.9, 2);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/arController.test.ts`
Expected: FAIL with missing `computeDeskFrameFromEdgePoints` / `startDeskCalibration`.

- [ ] **Step 3: Implement 2-point calibration in `src/xr/arController.ts` and dynamic depth in `src/scene/deskPreview.ts`**

- In `src/xr/arController.ts`:
  - Implement `computeDeskFrameFromEdgePoints(frontPoint, backPoint)`: horizontal vector `dx = front.x - back.x`, `dz = front.z - back.z`, `rawDist = Math.hypot(dx, dz)`. If `rawDist < 0.1` return `null`. Return `{ backEdgePos: { x: back.x, y: (front.y + back.y) / 2, z: back.z }, yawRad: Math.atan2(dx, dz), deskDepthM: clampDeskDepthMeters(rawDist) }`.
  - Add 3D tape measure visuals (`startPin` cyan circle/ring, `tapeLine` `THREE.Line` updating its 2 vertex positions live during `'pick-back'`, and subtle calibrated front/back desk-edge guide lines attached to `anchorGroup` on `y = 0.001` spanning `±0.6 m` along X at `z = 0` and `z = deskDepthM`). Dispose all calibration/guide geometries in `dispose()`.
  - Implement `startDeskCalibration()`, `captureCalibrationPoint()`, and `cancelDeskCalibration()`, keeping hit-test reticle active during calibration and throttling `liveMeasureDistanceM` updates to `1 cm` steps. Clean up calibration state in `onSessionEnd()`.
- In `src/scene/deskPreview.ts`:
  - Parameterize `buildReferenceDeskGroup(deskDepthM = DEFAULT_DESK_DEPTH_M)` with clamped depth so slab & `10 cm` grid span `z ∈ [-deskDepthM / 2, +deskDepthM / 2]` and keyboard/mat stay positioned comfortably near the front half (`+z`).
  - Add `setDeskDepthM(deskDepthM: number)` on `DeskPreviewController` that replaces and disposes `deskGroup` only when depth changes.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/arController.test.ts`
Expected: PASS (8 passed).

- [ ] **Step 5: Commit**

```bash
git add src/xr/arController.ts src/scene/deskPreview.ts tests/arController.test.ts
git commit -m "feat: add 2-point AR desk depth tape measure and dynamic reference desk depth"
```

---

### Task 4: HUD Calibration Flow, Depth Slider, Front Space Readout & Main Scene Wiring

**Files:**
- Modify: `src/ui/hud.ts`
- Modify: `src/styles.css`
- Modify: `src/main.ts`
- Test: `tests/hud.test.ts`

**Interfaces:**
- Consumes:
  - `src/domain/monitors.ts`: `computeDeskPlacementMetrics`, `metersToCm`, `metersToInches`
  - `src/state/store.ts`: `VisualizerStore`, `VisualizerState`
  - `src/xr/arController.ts`: `ArSessionController` (`startDeskCalibration`, `captureCalibrationPoint`, `cancelDeskCalibration`)
  - `src/scene/deskPreview.ts`: `DeskPreviewController` (`setDeskDepthM`)
- Produces (`src/ui/hud.ts`):
  - `HudActions` adds `onStartCalibration(): void; onCaptureCalibrationPoint(): void; onCancelCalibration(): void;`

- [ ] **Step 1: Add failing HUD calibration & Depth slider tests in `tests/hud.test.ts`**

```typescript
  it('renders front desk space, Depth slider, desktop Desk Depth slider, and AR calibration prompts', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const actions = {
      onToggleAr: vi.fn(),
      onPlaceManualAhead: vi.fn(),
      onReanchor: vi.fn(),
      onStartCalibration: vi.fn(),
      onCaptureCalibrationPoint: vi.fn(),
      onCancelCalibration: vi.fn(),
    };

    const hud = createHud(root, store, actions);
    expect(root.textContent).toContain('Front');

    // Desktop desk depth slider updates store.deskDepthM
    const deskDepthSlider = root.querySelector<HTMLInputElement>('[data-control="desk-depth"]')!;
    expect(deskDepthSlider.hidden).toBe(false);
    deskDepthSlider.value = '80';
    deskDepthSlider.dispatchEvent(new Event('input'));
    expect(store.getState().deskDepthM).toBeCloseTo(0.8, 3);

    // Depth offset slider updates store.depthOffsetM
    const depthSlider = root.querySelector<HTMLInputElement>('[data-control="depth-offset"]')!;
    depthSlider.value = '10';
    depthSlider.dispatchEvent(new Event('input'));
    expect(store.getState().depthOffsetM).toBeCloseTo(0.1, 3);

    // In AR calibration mode, banner shows Set Front Edge -> Set Back Edge with live distance
    store.setArSessionState(true, 'scanning');
    const calBtn = root.querySelector<HTMLButtonElement>('[data-action="start-calibration"]')!;
    calBtn.click();
    expect(actions.onStartCalibration).toHaveBeenCalledTimes(1);

    store.setCalibrationState('pick-back', 0.65);
    const captureBtn = root.querySelector<HTMLButtonElement>('[data-action="capture-calibration"]')!;
    expect(captureBtn.hidden).toBe(false);
    expect(root.textContent).toContain('65 cm');
    captureBtn.click();
    expect(actions.onCaptureCalibrationPoint).toHaveBeenCalledTimes(1);

    const cancelBtn = root.querySelector<HTMLButtonElement>('[data-action="cancel-calibration"]')!;
    cancelBtn.click();
    expect(actions.onCancelCalibration).toHaveBeenCalledTimes(1);
    hud.destroy();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/hud.test.ts`
Expected: FAIL with missing `[data-control="desk-depth"]` / `[data-action="start-calibration"]`.

- [ ] **Step 3: Implement HUD calibration controls, Depth sliders, CSS, and `src/main.ts` back-edge placement**

- In `src/ui/hud.ts`:
  - Update `HudActions` with `onStartCalibration`, `onCaptureCalibrationPoint`, `onCancelCalibration` (and update existing tests in `tests/hud.test.ts` to pass those callbacks).
  - Top bar: add `[data-action="start-calibration"]` (`Calibrate Desk`, visible when `isArActive`) and display `Front <cm> cm (<in>") · Desk <cm> cm` from `computeDeskPlacementMetrics` in `ergoEl` or `dimsEl`.
  - Center calibration banner (with `stopArPassthrough` so `beforexrselect` is prevented): shown when `state.calibrationStage !== 'idle'`, displaying instructions + live tape distance in `'pick-back'`, `[data-action="capture-calibration"]` (`Set Front Edge` / `Set Back Edge`), and `[data-action="cancel-calibration"]` (`Cancel`). Hide normal scan banner while calibrating.
  - Bottom dock sliders: add `Depth` slider (`[data-control="depth-offset"]`, `0..maxForwardCm`) and desktop-only `Desk Depth` slider (`[data-control="desk-depth"]`, `40..120 cm`, hidden when `state.isArActive`).
- In `src/styles.css`:
  - Support responsive 2-or-3-column `.hud-sliders-row` (`grid-template-columns: repeat(auto-fit, minmax(110px, 1fr))`) and `.hud-calibration-actions` flex row.
- In `src/main.ts`:
  - Compute `activePlacement = computeDeskPlacementMetrics(metrics, state.mountMode, state.deskDepthM, state.depthOffsetM)`.
  - Position `activeMonitorGroup.position.z`:
    - `!state.isArActive`: `-state.deskDepthM / 2 + activePlacement.screenZFromBackEdgeM`
    - `state.isArActive && state.deskCalibrated`: `activePlacement.screenZFromBackEdgeM`
    - `state.isArActive && !state.deskCalibrated`: `activePlacement.clampedDepthOffsetM`
  - Position `ghostMonitorGroup.position.z` identically using `state.ghost`'s frozen `mountMode` and `depthOffsetM` so toggling Stand ↔ Arm separates active and ghost along Z.
  - Call `deskPreview.setDeskDepthM(state.deskDepthM)` in `syncScene` and pass `onStartCalibration`, `onCaptureCalibrationPoint`, `onCancelCalibration` to `createHud`.

- [ ] **Step 4: Run full test suite, typecheck, build, and security grep**

Run: `npx vitest run && npm run typecheck && npm run build && (grep -rnE "innerHTML|outerHTML|insertAdjacentHTML|document\\.write|alert\\(|confirm\\(|prompt\\(|0\\.0\\.0\\.0" src/ index.html vite.config.ts || echo "CLEAN")`
Expected: All 5 test files PASS, `tsc --noEmit` exits `0`, `vite build` succeeds, grep prints `CLEAN`.

- [ ] **Step 5: Commit**

```bash
git add src/ui/hud.ts src/styles.css src/main.ts tests/hud.test.ts
git commit -m "feat: add HUD desk calibration flow, depth sliders, and back-edge Stand vs Arm placement"
```
