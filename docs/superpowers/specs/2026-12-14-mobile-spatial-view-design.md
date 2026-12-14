# Mobile Collapsible HUD & Zoomed-Out 3D Overview — Design Document

## 1. Intent and Why
On a phone screen, ScreenCheck feels cramped for two reasons:
1. **HUD crowding:** On mobile viewports, the top readout bar and bottom control dock stay permanently expanded, occupying roughly half of the screen height and blocking the view of the desk.
2. **Narrow spatial framing:** In AR, the phone's camera window crops wider monitors (32"–49") at sitting distance, making it hard to judge how the monitor sits relative to the whole desk. In the 3D Virtual Desk Preview, the camera is positioned 85 cm from the desk with a fixed 55° vertical FOV—which on a portrait phone (~9:19.5 aspect) narrows the horizontal FOV to ~27° (~40 cm visible width), cropping even a 27" monitor and most of the 140 cm desk.

This feature frees up the phone viewport with a collapsible HUD and adds an aspect-aware, zoomed-out interactive 3D Overview—including a one-tap `3D View` inside active AR sessions that preserves the user's real-world desk anchor.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Collapsible Mobile HUD:**
  - Add a compact/expanded HUD state (`hudCollapsed`) with a one-tap toggle button.
  - When collapsed, replace the full top readout bar with a slim floating pill (monitor label + key front-space/distance metric + quick actions) and hide the bottom dock behind a single floating `Controls` pill—leaving ~85–90% of the screen unobstructed.
  - Auto-collapse the HUD on mobile viewports (`max-width: 768px` or coarse-pointer touch screens) as soon as a monitor is placed in AR (`arStatus === 'placed'`), while always keeping AR scanning and desk-calibration banners visible when active.
  - Keep desktop viewports expanded by default while still allowing manual collapse/expand.
- **Aspect-Aware Zoomed-Out 3D Preview & View Presets:**
  - Replace the fixed close-up default camera in `deskPreview.ts` with aspect-aware framing (`computeFramedCameraPose`) so the entire 140 cm reference desk and active monitor width fit comfortably on both portrait phones and widescreen desktops.
  - Increase `OrbitControls.maxDistance` from `2.6 m` to `5.0 m` so users can zoom out freely on narrow screens.
  - Provide three one-tap camera view presets (`Overview`, `Top-Down`, `Chair`):
    - `Overview` (default): elevated 3/4 view framing the full desk, keyboard/mouse, monitor, and ghost with comfortable margin.
    - `Top-Down`: steep bird's-eye view framing the full desk width and depth so stand vs. arm clearance and lateral overhang read clearly against the 10 cm grid.
    - `Chair`: approximate seated eye-level view (~72 cm from the screen face, ~42 cm above desk surface) to judge scale from the user's chair.
  - Re-apply the active preset framing on viewport resize/orientation change unless the user has manually orbited, and whenever a preset pill is tapped.
- **Anchor-Preserving In-AR Full-Screen `3D View`:**
  - While an AR session is active (`isArActive === true`), expose a `3D View` toggle button in the top bar / collapsed pill.
  - Tapping `3D View` opens a full-screen interactive 3D Overview overlay inside `#hud-root` (the WebXR DOM overlay) **without ending the WebXR session**, preserving the user's placed real-world desk anchor and calibration.
  - The overlay renders the same 140 cm × `deskDepthM` reference desk (synced to calibrated `deskDepthM`), active monitor, pinned ghost, mount mode, height, depth offset, lateral offset, and yaw, with full touch orbit/pinch-zoom and the `Overview` / `Top-Down` / `Chair` view presets.
  - Controls remain accessible while in `3D View` (expanding the bottom dock lets users switch monitor sizes, curvature, stand/arm, or ghost and watch the 3D overview update live).
  - Tapping `Back to AR` closes and disposes the overlay renderer and returns straight to the live AR camera with zero re-scanning.
  - Entering Desk Calibration, tapping Re-place, or ending the AR session automatically closes `3D View`.

### Non-Goals
- Scanning or photogrammetrically reconstructing the user's real desk geometry or clutter into 3D.
- Simultaneous split-screen or Picture-in-Picture (PiP) 3D view overlaid on the live AR camera feed.
- Persisting HUD collapse state or camera preferences across page reloads.

### Anti-Goals
- Ending or restarting the WebXR `immersive-ar` session when toggling `3D View` (losing the user's desk anchor).
- Letting touch orbiting in `3D View` leak pointer or `beforexrselect` events through to AR drag-to-move or reticle placement.
- Breaking existing desktop 3D Studio Preview controls, layout, or keyboard shortcuts (`Escape` should also close `3D View` if open).

## 3. Constraints & Technical Architecture
- **Store State (`src/state/store.ts`):**
  - `hudCollapsed: boolean` (default `false`) with `setHudCollapsed(collapsed: boolean)` and `toggleHudCollapsed()`.
  - `cameraPreset: CameraPresetKey` (`'overview' | 'top-down' | 'chair'`, default `'overview'`) with `setCameraPreset(preset: CameraPresetKey)`.
  - `arOverviewOpen: boolean` (default `false`) with `setArOverviewOpen(open: boolean)` and `toggleArOverview()`.
  - State invariants enforced in the store:
    - When `isArActive` becomes `false`, `arOverviewOpen` resets to `false`.
    - When `calibrationStage` becomes non-`'idle'`, `arOverviewOpen` resets to `false` and `hudCollapsed` resets to `false` (so calibration prompts/controls are never hidden).
- **Pure Camera Framing Math (`src/scene/deskPreview.ts`):**
  - Export `computeFramedCameraPose(params)` returning `{ position: THREE.Vector3; target: THREE.Vector3 }`:
    - Inputs: `aspect`, `vFovDeg` (`55`), `deskWidthM` (`1.4`), `deskDepthM`, `monitorChordWidthM`, `screenCenterY`, `preset`.
    - Compute `hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * Math.max(0.25, aspect))`.
    - `overview`: compute distance so `Math.max(deskWidthM, monitorChordWidthM + 0.24)` fits horizontally with `1.18` padding and monitor + desk height fits vertically, clamped to `[1.15, 4.6]`, positioned at a slight azimuth (`16°`) and elevated pitch (`~28°`) aimed at desk/screen midpoint.
    - `top-down`: compute distance so both `Math.max(deskWidthM, monitorChordWidthM + 0.2)` (horizontal) and `deskDepthM + 0.25` (vertical) fit within `hFov`/`vFov` with `1.18` padding, positioned nearly vertically overhead (polar angle `~0.08 rad` to avoid OrbitControls gimbal lock).
    - `chair`: position at `(0, Math.max(0.38, screenCenterY), screenZ + 0.72)` looking at `(0, screenCenterY, screenZ)` so the viewer sees approximate seated perspective.
- **In-AR 3D Overview Module (`src/scene/arOverview.ts`):**
  - Dedicated lightweight Three.js scene + `WebGLRenderer` + `PerspectiveCamera` + `OrbitControls` mounted inside a full-screen overlay container in `#hud-root` (layered behind the HUD panels, above the AR passthrough).
  - Lazily initialized when `arOverviewOpen` becomes `true` and fully disposed (`renderer.dispose()`, `disposeObject3D`, ResizeObserver/listeners removed) when `arOverviewOpen` becomes `false`, keeping GPU/memory overhead at zero during normal AR.
  - Reuses `buildReferenceDeskGroup`, `buildMonitorGroup`, `buildGhostGroup`, `computeMonitorMetrics`, `computeDeskPlacementMetrics`, and `computeFramedCameraPose` so geometry, desk depth, and placement math are 100% consistent with the main 3D Preview.
  - Calls `stopPropagation()` on pointer events and `event.preventDefault()` on `beforexrselect` on its container so touch orbiting never leaks to AR placement or viewport drag.
- **AR Drag Coordination (`src/xr/arController.ts`):**
  - Disable `ar-drag-active` and ignore viewport pointer-drag whenever `store.getState().arOverviewOpen` is `true`.
- **Security (`mandatory-secure-web-skills`):**
  - Use only safe DOM helpers (`el`, `svgIcon`, `textContent`, `replaceChildren`); no `innerHTML` or unsafe sinks.
  - Strictly clamp all finite numeric camera/aspect parameters.

## 4. Approaches Considered
1. **Approach 1 — Collapsible HUD + Aspect-Aware 3D Preview + Anchor-Preserving In-AR Full-Screen 3D View [Selected]:** Frees ~90% of the phone screen via collapsible HUD, fixes cramped portrait 3D Preview framing with quick camera presets, and lets users toggle a full-screen orbitable 3D Overview inside AR without dropping their WebXR anchor.
2. **Approach 2 — Collapsible HUD + Exit AR into 3D Preview:** Reuses the single main 3D scene by ending the WebXR session when switching to 3D View. Rejected because exiting WebXR discards the real-world desk anchor and forces re-placement when returning to AR.
3. **Approach 3 — Collapsible HUD + Corner Picture-in-Picture (PiP) 3D View in AR:** Displays a small 3D overview widget over the live AR feed. Rejected because a PiP window re-clutters a small phone screen and is cramped to orbit with a thumb.

## 5. User-Decided Choices & Builder Calls
- **User-Decided:**
  - Address both HUD crowding and narrow spatial framing on phones.
  - Provide a zoomed-out 3D view for spatial context.
  - Approach 1 (collapsible HUD + full-screen zoomed-out 3D view that keeps the AR anchor alive).
- **Builder Calls:**
  - Auto-collapse the HUD on mobile viewports when a monitor is placed in AR; keep desktop expanded by default.
  - Provide three camera presets (`Overview`, `Top-Down`, `Chair`) in both 3D Preview and the in-AR 3D View.
  - Lazily mount and dispose the secondary WebGLRenderer for the in-AR 3D View overlay so normal AR incurs zero extra GPU cost.
  - Increase `OrbitControls.maxDistance` to `5.0 m` and use `1.18` framing padding in `computeFramedCameraPose`.
