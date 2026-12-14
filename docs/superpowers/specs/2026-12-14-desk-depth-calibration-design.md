# AR Desk Depth Calibration & Stand/Arm Placement — Design Document

## 1. Intent and Why
When comparing monitors on a real desk, a monitor's physical depth matters as much as its diagonal size: a deep **Desk Stand** pushes the screen forward toward the viewer and eats into keyboard/mouse space, whereas a **Floating Arm** lets the panel sit close to the back edge of the desk. This feature adds a Measure-app-style 2-point AR tape measure to calibrate the user's real desk depth (front edge → back edge) so the monitor automatically aligns flush against the real back edge and can be slid forward/back along the desk to compare **Desk Stand** vs. **Floating Arm** placement accurately.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **2-Point AR Tape Measure (`Calibrate Desk`):** Uses the existing WebXR `hit-test` reticle in a 2-step flow:
  1. Aim at the desk's **front edge** and tap **Set Front Edge** (drops start pin).
  2. Move the reticle to the **back edge** while a live 3D tape line stretches between the pins with a live `cm` / `in` readout, then tap **Set Back Edge**.
- **Automatic Back-Edge Alignment:** Computes exact horizontal desk depth `deskDepthM` (clamped to `[0.40, 1.20]` m, default `0.70` m), aligns the desk frame's forward (`+Z`) axis perpendicular to the measured front/back line, places the back-edge anchor at `pBack`, and draws subtle front/back desk-edge guide lines on `y = 0`.
- **Back-Edge Flush Default + Depth Slider:**
  - At `depthOffsetM = 0` (default), the monitor sits flush against the calibrated back edge:
    - **Desk Stand:** Rear of stand base / spine sits at the back edge, physically shifting the screen face forward by `standBackClearanceM`.
    - **Floating Arm:** Rear of VESA mount sits at a compact `6 cm` (`0.06 m`) arm clearance from the back edge, pulling the screen back and freeing desk space.
  - A **Depth** slider (`0 cm` flush at back edge → pull forward within desk depth) lets the user slide the monitor closer/farther along the measured desk axis at any time.
- **Live Front Desk Space Readout:** Top HUD shows usable front desk depth remaining (`cm` / `in`) in front of the stand base (or screen sagitta in Arm mode).
- **Ghost Compare Compatibility:** Pinning a ghost freezes its depth position (`depthOffsetM`, `mountMode`, `deskDepthM`-relative Z) so toggling **Stand ↔ Arm** with a ghost pinned visually shows the exact forward/back shift.
- **3D Virtual Desk Preview Sync:** The 3D preview desk's depth dynamically updates to `deskDepthM`, applies the same back-edge flush + Depth slider positioning, and exposes a compact Desk Depth control (`40–120 cm`) when outside AR.

### Non-Goals
- Multi-edge L-desk or full desk-width polygon scanning.
- Persisting calibrated desk profiles to a backend or account.

### Anti-Goals
- Requiring calibration before normal single-tap or `"Place 70 cm Ahead"` AR placement works.
- Pinch-to-scale distortion or blocking native dialogs (`alert`/`confirm`/`prompt`).

## 3. Constraints & Physical Math
- **2-Point Horizontal Projection:** Given `pFront` and `pBack` from WebXR `hit-test`:
  - Desk plane elevation `y = (pFront.y + pBack.y) / 2`.
  - Horizontal vector `v = (pFront.x - pBack.x, 0, pFront.z - pBack.z)`.
  - `deskDepthM = clamp(v.length(), 0.40, 1.20)`.
  - Desk forward yaw `yawRad = Math.atan2(v.x, v.z)` (local `+Z` points from back edge toward front edge).
- **Back-Edge Clearance & Forward Offset (Pure Domain Math):**
  - Keep existing `monitorMesh.ts` local `(0, 0, 0)` at the screen face center.
  - `computeBackClearanceM(metrics, mountMode)`:
    - `'stand'`: `Math.max(metrics.standDepthM - 0.03, metrics.panelThicknessM + 0.055)` (rear-most point of stand base or spine).
    - `'arm'`: `0.06` m (`6 cm` compact arm/VESA clearance from back edge).
  - `screenZFromBackEdgeM = backClearanceM + clamp(depthOffsetM, 0, Math.max(0, deskDepthM - backClearanceM - 0.05))`.
  - `frontSpaceM = Math.max(0, deskDepthM - screenZFromBackEdgeM - frontExtentM)` where `frontExtentM` is `Math.max(0.03, metrics.sagittaM)` for `'stand'` and `metrics.sagittaM` for `'arm'`.
- **Security (`mandatory-secure-web-skills`):** Strict finite numeric clamping (`deskDepthM` ∈ `[0.40, 1.20]`, `depthOffsetM` ∈ `[0, 1.0]`), zero unsafe DOM sinks (`el`/`textContent`/`replaceChildren` only), and `beforexrselect` prevention on all new HUD controls.

## 4. Approaches Considered
1. **Approach A — Integrated 2-Point AR Tape Measure + Back-Edge Desk Frame [Selected]:** Tapping front → back edge simultaneously measures `deskDepthM`, establishes the real back-edge anchor & forward axis, draws edge guides, and snaps the monitor flush to the back edge with a Depth slider. Chosen for single-pass workflow and accurate Stand vs. Arm comparison without eyeballing placement.
2. **Approach B — Standalone Tape Measure + Separate Manual Placement:** Measures two points only to populate a numeric depth setting while keeping monitor placement manual and unaligned. Rejected because it requires placing twice and loses real back-edge alignment.

## 5. User-Decided Choices & Builder Calls
- **User-Decided:**
  - Measure-app-style 2-point AR calibration for desk depth.
  - Back-edge flush placement by default so switching **Stand ↔ Arm** physically shifts the screen forward/back, plus a Depth slider to pull it forward.
  - Approach A (integrated 2-point calibration + back-edge frame).
- **Builder Calls:**
  - `6 cm` (`0.06 m`) default rear clearance for Floating Arm mode and `5 cm` minimum front-edge margin for the Depth slider clamp.
  - Subtle `y = 0.001` cyan/slate guide lines in AR for calibrated front/back desk edges and a live 3D tape line with endpoint pins during calibration.
  - Desktop 3D Virtual Desk Preview dynamically resizes its desk slab/grid to `deskDepthM` and provides a `40–120 cm` desk-depth control when not in AR.
