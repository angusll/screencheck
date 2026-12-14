# AR Monitor Visualizer (Pixel 11 Pro) — Design Document

## 1. Intent and Why
The user is shopping for a computer monitor and wants to use their Google Pixel 11 Pro camera in AR to visualize different monitor sizes on their real desk at true `1:1` physical scale, switching sizes and configurations quickly in-place so they can see how each option physically fits their desk and viewing position before buying.

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **True-to-scale AR placement (`1 Three.js unit = 1.000 meter`):** Use Android Chrome's ARCore-backed WebXR Device API (`immersive-ar` with `hit-test` and `dom-overlay`) to detect horizontal desk surfaces and render a 3D monitor at exact metric physical dimensions.
- **Instant in-place size switching:** Bottom HUD pill strip with one-tap presets (`24" 16:9`, `27" 16:9`, `32" 16:9`, `34" 21:9`, `38" 21:9`, `49" 32:9`) plus a compact **Custom** popover (`15"`–`65"` diagonal, aspect ratio `16:9` | `16:10` | `21:9` | `32:9`). Switching presets updates the 3D mesh in-place at the existing desk anchor without leaving or restarting the AR session.
- **Curvature & Mount toggles:**
  - Curvature toggle (`Flat`, `1800R`, `1500R`, `1000R`).
  - Mount toggle (`Desk Stand` with realistic stand column, base legs, and `y = 0` desk-footprint outline vs. `Floating Arm` showing free desk space underneath).
- **Ghost Compare overlay:** A `Pin Ghost` toggle freezes a translucent high-contrast wireframe of the current monitor (screen frame + stand desk footprint) at the same anchor so tapping other presets reveals exact width, height, curve depth, and desk-space differences side-by-side.
- **Placement fine-tuning:**
  - Tap the surface reticle to anchor initially.
  - Once placed: Re-place / drag on the detected plane to reposition, yaw-rotation control (`-180°` to `+180°`), and bottom-bezel height slider (`5 cm` to `35 cm` above the desk, default `12 cm`).
- **Live physical & ergonomic readout:** Top HUD bar displaying active screen + overall dimensions (`cm` and `in`), plus live camera-to-screen-center distance (`cm` / `in`) and horizontal viewing angle (`FOV °`) computed from the WebXR viewer pose when holding the Pixel 11 Pro at chair eye level.
- **Fallbacks for tricky surfaces & desktop preview:**
  1. **Manual AR Distance Anchor:** Inside AR, provide a `"Place 70 cm Ahead"` fallback action (available immediately and highlighted if `hit-test` does not lock within 3 seconds on glossy/black/glass desks) that anchors the monitor horizontally `0.70 m` ahead of the viewer pose in `local` reference space.
  2. **3D Virtual Desk Preview:** When opened on desktop or a browser without `immersive-ar`, render an interactive `140 × 70 cm` 3D reference desk (with `10 cm` grid and keyboard/mouse mat scale reference) using `OrbitControls` and the identical HUD controls.

### Non-Goals
- Dual- or triple-monitor multi-anchor layout builder.
- E-commerce catalog scraping, live pricing, user accounts, backend database, or file uploads.

### Anti-Goals
- Exiting AR to switch monitor sizes, curves, or mount styles.
- Pinch-to-scale on the monitor mesh (true `1:1` physical scale must never be distorted).
- Obstructing the center of the camera viewport with dense menus.
- Binding local dev or preview servers to `0.0.0.0`.

## 3. Constraints

### Platform & Networking
- **Target Device:** Google Pixel 11 Pro running Android Chrome (ARCore + WebXR enabled).
- **Secure Context & Localhost Binding:** Chrome requires `https://` or `http://localhost` for WebXR and camera permissions. Local servers MUST bind strictly to `127.0.0.1` (default port `5173`). Local phone testing uses USB port forwarding (`adb reverse tcp:5173 tcp:5173`, then opening `http://localhost:5173` in Chrome on the Pixel 11 Pro, which Chrome treats as a Secure Context), or deploying the static `dist/` bundle to any HTTPS static host.

### Physical Geometry & Anchor Math
- **Active panel size** from diagonal $D_{\text{in}}$ (inches) and aspect ratio $a_w : a_h$:
  - $W = D_{\text{in}} \times 0.0254 \times \frac{a_w}{\sqrt{a_w^2 + a_h^2}}$ meters
  - $H = D_{\text{in}} \times 0.0254 \times \frac{a_h}{\sqrt{a_w^2 + a_h^2}}$ meters
- **Bezel & chassis:** `4 mm` top/left/right bezel, `14 mm` bottom chin, `18 mm` panel thickness.
- **Curvature (`R` in `{1.8, 1.5, 1.0}` meters):** Arc length equals active width $W$ (central angle $\theta = W / R$ radians around vertical axis). Chord width $= 2 R \sin(\theta / 2)$; forward edge sagitta $= R (1 - \cos(\theta / 2))$.
- **Builder Call — Anchor Origin Convention:** Local `(0, 0, 0)` is the desk contact point directly beneath the center of the screen face (`z = 0`), with the screen facing `+z` toward the viewer at placement. In curved modes, the panel center stays at `z = 0` while left/right edges curve toward `+z`; in `Desk Stand` mode, the spine and stand base extend primarily behind the panel (`-z`) with realistic front feet clearance on `y = 0`. This keeps the screen viewing distance constant when toggling `Flat` vs. `Curved` or `Desk Stand` vs. `Floating Arm`.
- **Horizontal Viewing Angle (`FOV °`):** From horizontal/3D eye-to-screen-center distance $d$:
  - Flat: $2 \arctan\left(\frac{W}{2d}\right)$ converted to degrees.
  - Curved: $2 \arctan\left(\frac{C / 2}{\max(0.05, d - s)}\right)$ where $C = 2R\sin(\theta/2)$ and $s = R(1 - \cos(\theta/2))$.

### Security (`mandatory-secure-web-skills`)
- **Architecture:** Pure client-side static TypeScript + Vite + Three.js web app (no backend credentials, sessions, or uploads).
- **DOM XSS Prevention:** Zero usage of `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `document.write`. All HUD elements are built and updated strictly via `document.createElement`, `textContent`, `replaceChildren`, and `document.createElementNS`. No native `alert()`, `confirm()`, or `prompt()`.
- **Input Validation:** Custom diagonal strictly validated as finite number clamped to `[15, 65]`; aspect ratio, curvature, and mount mode validated against frozen allow-lists; height slider clamped to `[0.05, 0.35]` meters.
- **CSP & Security Headers:** Strict Content Security Policy (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`) and Vite server/preview headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(self), xr-spatial-tracking=(self), microphone=(), geolocation=()`).

## 4. Approaches Considered
1. **Markerless WebXR (`immersive-ar` + `hit-test` + `dom-overlay`) + Three.js [Selected]:** Uses Pixel 11 Pro's ARCore plane tracking in meters with a live HTML HUD overlay for instant size/curve/ghost switching and continuous camera-to-screen distance, plus a manual 70 cm AR placement fallback and a 3D virtual-desk preview outside AR. Selected by the user for zero-paper walk-around accuracy and instant size switching.
2. **Reference-Sheet Camera Tracking (`getUserMedia` + A4/marker):** Calibrates scale from a physical sheet of paper on the desk. Works on glass desks without WebXR, but requires placing physical paper and keeping it in the camera frame while sitting back. Rejected due to setup friction and tracking loss.
3. **Android Scene Viewer / static `<model-viewer>` GLB handoff:** Hands off a static 3D model to Android's native AR viewer, which hides custom HTML controls—forcing an AR exit on every size swap and preventing Ghost Compare. Ruled out upfront.

## 5. User-Decided Choices
- Primary goal: **true-to-scale 3D placement and quick size switching** for single-monitor comparison.
- Approved HUD & feature scope: preset size strip (`24"`–`49"` + custom), curvature toggle, Desk Stand vs. Floating Arm toggle, Ghost Compare wireframe pin, placement/height adjustment, and live sitting distance + FOV angle readout.
- Selected technical approach: **Option 1 — Markerless WebXR + Three.js with Live HUD**.

## 6. Builder Calls & Details Left to the Builder
- **Stack (Builder Call):** Static Vite + TypeScript + Three.js + Vitest (zero runtime UI framework overhead, fast mobile startup, strict typing).
- **Anchor Origin Convention (Builder Call):** Screen face center fixed above `(0, 0, 0)` so toggling stand vs. arm or flat vs. curved preserves eye-to-screen center distance.
- **Local Phone Access (Builder Call):** Dev/preview server bound strictly to `127.0.0.1:5173` with built-in UI help modal showing the 1-line `adb reverse tcp:5173 tcp:5173` USB command and static HTTPS deploy instructions for Pixel 11 Pro.
- **Left to Builder:** Glassmorphic dark HUD CSS styling (44px+ touch targets), procedural canvas display texture showing preset specs & aspect grid on the virtual screen face, proportional stand base dimensions per size tier, and unit test suite organization.
