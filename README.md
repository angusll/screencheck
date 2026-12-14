# ScreenCheck

**See how a new monitor actually fits on your desk—before you buy it.**

ScreenCheck lets you place true-to-scale monitors directly on your real desk using WebXR augmented reality, or explore them in an interactive 3D desk preview on any desktop browser. No app download, no account, and no guesswork from spec sheets.

### 👉 [Launch ScreenCheck](https://ar-monitor-visualizer.vercel.app)

> Works in the browser at **https://ar-monitor-visualizer.vercel.app** — WebXR AR on supported mobile devices (e.g. Chrome on Android with ARCore) and interactive 3D studio preview on desktop.

---

## Why Use It

Spec sheets only tell you diagonal inches. They don't show whether a `34"` ultrawide crowds your speakers, whether a `49"` super-ultrawide feels too wide from your chair, or how much keyboard space you gain by switching from a stock stand to a monitor arm.

ScreenCheck puts every monitor at **1:1 physical scale** right in front of you so you can decide with confidence.

---

## What You Can Do

### 1. Place True-to-Scale Monitors on Your Desk
- **Popular Presets:** Switch instantly between `24" 16:9`, `27" 16:9`, `32" 16:9`, `34" 21:9`, `38" 21:9`, and `49" 32:9`.
- **Custom Sizes:** Enter any diagonal from `15"` to `65"` with `16:9`, `16:10`, `21:9`, or `32:9` aspect ratios.

### 2. Compare Two Monitors Side-by-Side (Ghost Overlay)
- Pin your current monitor—or your top contender—as a translucent **ghost silhouette**.
- Switch to another size, aspect ratio, or curvature to see the exact difference in width, height, and footprint without losing your reference.

### 3. Test Flat vs. Curved Panels
- Cycle between **Flat**, **1800R**, **1500R**, and **1000R** curvature.
- Accurately models curved chord width and panel depth so you can judge wrap-around immersion from your actual seating distance.

### 4. Stand vs. Monitor Arm Clearance
- Toggle between a **Desk Stand** and a **Monitor Arm** mount to see how much depth a stock stand consumes and how much front desk space an arm frees up for your keyboard and mouse.

### 5. Calibrate to Your Real Desk Depth (AR)
- Use **Calibrate Desk** in AR to mark the front and back edges of your desk.
- Locks the monitor to your actual desk surface and depth, giving you realistic back-clearance and front-space measurements.

### 6. Live Ergonomics & Dimension Readouts
- See real-time physical **width, height, and depth**, **remaining front desk space**, **viewing distance**, and **horizontal field of view (FOV)** as you move around your desk.

---

## How to Use

### On Mobile (AR Mode)
1. Open **[ar-monitor-visualizer.vercel.app](https://ar-monitor-visualizer.vercel.app)** in a WebXR-capable browser (such as Chrome on Android).
2. Tap **Start AR** and scan your desk surface (or tap **Calibrate Desk** to lock to your desk's front and back edges).
3. Switch presets, cycle curvature, pin a ghost overlay, and drag or adjust height, depth, and angle to find your ideal setup.

### On Desktop (3D Studio Preview)
1. Open **[ar-monitor-visualizer.vercel.app](https://ar-monitor-visualizer.vercel.app)** in any modern browser.
2. Orbit and zoom around the 3D desk to inspect monitor scale, stand vs. arm clearance, and viewing distance.
3. Adjust desk depth, monitor presets, curvature, and ghost comparisons interactively.

---

## Specifications Supported

| Option | Supported Values |
| --- | --- |
| **Built-in Presets** | `24" 16:9`, `27" 16:9`, `32" 16:9`, `34" 21:9`, `38" 21:9`, `49" 32:9` |
| **Custom Diagonal** | `15"` – `65"` |
| **Aspect Ratios** | `16:9`, `16:10`, `21:9`, `32:9` |
| **Curvature** | `Flat`, `1800R`, `1500R`, `1000R` |
| **Mount Modes** | Desk Stand, Monitor Arm |
| **Desk Depth Range** | `40 cm` – `120 cm` |

---

## Running Locally

Built with TypeScript, Vite, and Three.js. Requires Node.js 22+.

```bash
npm install
npm run dev        # Start local server at http://127.0.0.1:5173
```

Additional scripts:

```bash
npm run typecheck  # TypeScript check
npm test           # Run Vitest unit tests
npm run build      # Production build
npm run preview    # Preview production build locally
```
