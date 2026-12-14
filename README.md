# AR Monitor Visualizer

A WebXR augmented reality and 3D desk preview web application for visualizing true-to-scale computer monitors on your desk before you buy.

## Live Demo

**Public URL:** https://ar-monitor-visualizer.vercel.app

- **Mobile (WebXR AR):** Open the URL on a WebXR-capable device (such as Chrome on Android with ARCore) and tap **Start AR** to place and inspect monitors at 1:1 physical scale on your desk.
- **Desktop / Non-AR Browsers:** Automatically loads an interactive 3D desk preview so you can still compare monitor sizes, curvature, mounting, and desk clearance.

> Note: WebXR requires a secure HTTPS context, which is provided automatically on the Vercel deployment.

## Features

- **True-to-Scale Monitor Presets & Custom Sizes**
  - Built-in presets: `24" 16:9`, `27" 16:9`, `32" 16:9`, `34" 21:9`, `38" 21:9`, and `49" 32:9`.
  - Custom monitor configurator supporting diagonals from `15"` to `65"` across `16:9`, `16:10`, `21:9`, and `32:9` aspect ratios.
- **Curvature & Mount Options**
  - Cycle curvature between `Flat`, `1800R`, `1500R`, and `1000R` with accurate chord width and sagitta geometry.
  - Toggle between a desk **Stand** and a **Monitor Arm** mount to compare back clearance and remaining front desk space.
- **Ghost Comparison Overlay**
  - Pin the current monitor configuration as a translucent ghost silhouette, then switch sizes, aspect ratios, or curvature to compare them directly in place.
- **Desk Depth Calibration (AR)**
  - Measure your actual desk depth in AR by marking the front and back edges, using horizontal plane-locking and outlier stabilization to align the monitor to your desk surface and depth.
  - Also supports manual placement ahead of the camera and free height, depth, lateral, and yaw adjustments.
- **Live Ergonomic & Dimension Readouts**
  - Displays physical width, height, depth, remaining front desk space, viewing distance, and calculated horizontal field of view (FOV).

## Tech Stack

- **TypeScript** + **Vite**
- **Three.js** (`WebGLRenderer` + WebXR)
- **Vitest** + **jsdom** for unit tests
- **Vercel** for static hosting and security headers (`vercel.json`)

## Local Development

### Prerequisites

- Node.js 22+
- npm

### Commands

```bash
# Install dependencies
npm install

# Start local dev server (http://127.0.0.1:5173)
npm run dev

# Typecheck
npm run typecheck

# Run unit tests
npm test

# Build for production
npm run build

# Preview production build locally (http://127.0.0.1:5173)
npm run preview
```

## Project Structure

```text
├── src/
│   ├── domain/monitors.ts        # Monitor geometry, presets, FOV, and desk clearance math
│   ├── scene/
│   │   ├── deskPreview.ts        # 3D studio desk preview controller for non-AR mode
│   │   └── monitorMesh.ts        # Procedural flat/curved monitor & ghost 3D meshes
│   ├── state/store.ts            # Reactive visualizer state store
│   ├── ui/
│   │   ├── dom.ts                # Safe DOM & SVG helper utilities
│   │   └── hud.ts                # Spatial HUD controls, readouts, and modals
│   ├── xr/
│   │   ├── arController.ts       # WebXR session lifecycle, hit-testing, and desk calibration
│   │   └── measurementFilter.ts  # Plane-lock projection and point stabilization
│   ├── main.ts                   # App bootstrap and render loop
│   └── styles.css                # HUD and viewport styles
├── tests/                        # Vitest unit tests
├── vercel.json                   # Production CSP & Permissions-Policy headers
└── .github/workflows/deploy.yml  # CI (typecheck, test, build) and Vercel deployments
```

## Deployment

Deployments are automated via GitHub Actions (`.github/workflows/deploy.yml`):

- **Pull Requests** run typecheck, tests, and build, then publish a Vercel Preview deployment.
- **Pushes to `main`** run CI and deploy to production at https://ar-monitor-visualizer.vercel.app.
- `vercel.json` configures `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, and `Permissions-Policy` (allowing `camera=(self)` and `xr-spatial-tracking=(self)` for WebXR).
