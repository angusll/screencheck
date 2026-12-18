import { describe, expect, it, vi } from 'vitest';
import indexHtml from '../index.html?raw';
import mainTs from '../src/main.ts?raw';
import { createVisualizerStore } from '../src/state/store';
import { createHud } from '../src/ui/hud';

function makeActions() {
  return {
    onToggleAr: vi.fn(),
    onPlaceManualAhead: vi.fn(),
    onReanchor: vi.fn(),
    onStartCalibration: vi.fn(),
    onCaptureCalibrationPoint: vi.fn(),
    onCancelCalibration: vi.fn(),
  };
}

describe('HUD controls and XSS-safe DOM updates', () => {
  it('renders preset buttons, switches sizes in one tap, and updates cm/in + distance/FOV readout', () => {
    const store = createVisualizerStore();
    store.setViewerDistanceM(0.68);
    const root = document.createElement('div');
    const actions = makeActions();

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
    const actions = makeActions();
    createHud(root, store, actions);

    const manualBtn = root.querySelector<HTMLButtonElement>('[data-action="place-ahead"]')!;
    expect(manualBtn.hidden).toBe(false);
    manualBtn.click();
    expect(actions.onPlaceManualAhead).toHaveBeenCalledTimes(1);

    const helpBtn = root.querySelector<HTMLButtonElement>('[data-action="open-help"]')!;
    helpBtn.click();
    expect(root.textContent).toContain('adb reverse tcp:5173 tcp:5173');
  });

  it('prevents beforexrselect on HUD panels so taps never leak to WebXR select', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const hud = createHud(root, store, makeActions());

    const bottomDock = root.querySelector<HTMLElement>('.hud-bottom-dock')!;
    const ev = new Event('beforexrselect', { bubbles: true, cancelable: true });
    bottomDock.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    hud.destroy();
  });

  it('loads styles via external stylesheet link in index.html to satisfy strict style-src CSP in dev', () => {
    expect(indexHtml).toContain('<link rel="stylesheet" href="/src/styles.css"');
    expect(mainTs).not.toContain("import './styles.css'");
  });

  it('renders front desk space, Depth slider, desktop Desk Depth slider, and AR calibration prompts', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const actions = makeActions();

    const hud = createHud(root, store, actions);
    expect(root.textContent).toContain('Front');

    const deskDepthSlider = root.querySelector<HTMLInputElement>('[data-control="desk-depth"]')!;
    expect(deskDepthSlider.hidden).toBe(false);
    deskDepthSlider.value = '80';
    deskDepthSlider.dispatchEvent(new Event('input'));
    expect(store.getState().deskDepthM).toBeCloseTo(0.8, 3);

    const depthSlider = root.querySelector<HTMLInputElement>('[data-control="depth-offset"]')!;
    depthSlider.value = '10';
    depthSlider.dispatchEvent(new Event('input'));
    expect(store.getState().depthOffsetM).toBeCloseTo(0.1, 3);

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

  it('displays calibration surface lock status in HUD banner based on tracking quality', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const hud = createHud(root, store, makeActions());

    store.setArSessionState(true, 'scanning');
    store.setCalibrationState('pick-front', null, null, 'estimated');
    const hintEl = root.querySelector<HTMLElement>('.hud-cal-hint')!;
    expect(hintEl.hidden).toBe(false);
    expect(hintEl.textContent).toContain('Surface not locked');

    store.setCalibrationState('pick-front', null, null, 'locked');
    expect(hintEl.textContent).toContain('Desk surface locked');

    store.setCalibrationState('pick-back', 0.62, null, 'plane-projected');
    expect(hintEl.textContent).toContain('Desk plane locked');

    // Explicit error hint overrides passive lock status
    store.setCalibrationState('pick-back', 0.04, 'Move at least 10 cm toward the back edge', 'locked');
    expect(hintEl.textContent).toContain('Move at least 10 cm');

    hud.destroy();
  });

  it('collapses and expands HUD cleanly, exposes camera presets, and toggles in-AR 3D View safely', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const onSelectCameraPreset = vi.fn((preset) => store.setCameraPreset(preset));
    const hud = createHud(root, store, { ...makeActions(), onSelectCameraPreset });

    expect(hud.arOverviewContainer).toBeInstanceOf(HTMLElement);
    expect(hud.arOverviewContainer.hidden).toBe(true);

    // Collapse HUD from top bar
    const collapseBtn = root.querySelector<HTMLButtonElement>('.hud-top-bar [data-action="toggle-hud"]')!;
    const bottomDock = root.querySelector<HTMLElement>('.hud-bottom-dock')!;
    const collapsedBar = root.querySelector<HTMLElement>('.hud-collapsed-bar')!;
    expect(collapsedBar.hidden).toBe(true);
    expect(bottomDock.hidden).toBe(false);

    collapseBtn.click();
    expect(store.getState().hudCollapsed).toBe(true);
    expect(bottomDock.hidden).toBe(true);
    expect(collapsedBar.hidden).toBe(false);
    expect(collapsedBar.textContent).toContain('27"');
    expect(collapsedBar.textContent).toContain('Front');

    // Collapsed bar prevents beforexrselect
    const collapsedXrEv = new Event('beforexrselect', { bubbles: true, cancelable: true });
    collapsedBar.dispatchEvent(collapsedXrEv);
    expect(collapsedXrEv.defaultPrevented).toBe(true);

    // Re-expand via separate bottom floating Controls pill (keeps top collapsed bar uncluttered on portrait phones)
    const collapsedControls = root.querySelector<HTMLElement>('.hud-collapsed-controls')!;
    expect(collapsedControls).toBeInstanceOf(HTMLElement);
    expect(collapsedControls.hidden).toBe(false);
    const controlsXrEv = new Event('beforexrselect', { bubbles: true, cancelable: true });
    collapsedControls.dispatchEvent(controlsXrEv);
    expect(controlsXrEv.defaultPrevented).toBe(true);

    const expandBtn = collapsedControls.querySelector<HTMLButtonElement>('[data-action="toggle-hud"]')!;
    expandBtn.click();
    expect(store.getState().hudCollapsed).toBe(false);
    expect(bottomDock.hidden).toBe(false);
    expect(collapsedControls.hidden).toBe(true);

    // Camera presets visible in 3D Preview and clickable
    const cameraBar = root.querySelector<HTMLElement>('.hud-camera-bar')!;
    expect(cameraBar.hidden).toBe(false);
    const topDownBtn = root.querySelector<HTMLButtonElement>('[data-camera-preset="top-down"]')!;
    topDownBtn.click();
    expect(onSelectCameraPreset).toHaveBeenCalledWith('top-down');
    expect(store.getState().cameraPreset).toBe('top-down');

    // 3D View button hidden outside AR, visible inside AR
    const overviewBtn = root.querySelector<HTMLButtonElement>('.hud-top-bar [data-action="toggle-ar-overview"]')!;
    expect(overviewBtn.hidden).toBe(true);

    store.setArSessionState(true, 'placed');
    expect(overviewBtn.hidden).toBe(false);
    expect(overviewBtn.textContent).toContain('3D View');
    expect(cameraBar.hidden).toBe(true);

    overviewBtn.click();
    expect(store.getState().arOverviewOpen).toBe(true);
    expect(overviewBtn.textContent).toContain('Back to AR');
    expect(cameraBar.hidden).toBe(false);

    // Escape closes 3D View
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(store.getState().arOverviewOpen).toBe(false);

    hud.destroy();
  });

  it('hides the AR scanning banner when 3D View is opened before placement', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const hud = createHud(root, store, makeActions());

    store.setArSessionState(true, 'scanning');
    const scanBanner = root.querySelector<HTMLElement>('.hud-scan-banner')!;
    expect(scanBanner.hidden).toBe(false);

    store.setArOverviewOpen(true);
    expect(scanBanner.hidden).toBe(true);

    store.setArOverviewOpen(false);
    expect(scanBanner.hidden).toBe(false);

    hud.destroy();
  });

  it('locks the Curve button for fixed-hardware GLB presets and unlocks it for generic presets', () => {
    const store = createVisualizerStore();
    const root = document.createElement('div');
    const hud = createHud(root, store, makeActions());

    const curveBtn = root.querySelector<HTMLButtonElement>('[data-action="cycle-curve"]')!;
    expect(curveBtn.disabled).toBe(false);

    store.selectPreset('lg-45gx950a');
    expect(curveBtn.disabled).toBe(true);
    expect(curveBtn.getAttribute('aria-disabled')).toBe('true');
    expect(curveBtn.textContent).toContain('800R (Fixed)');

    store.selectPreset('27-16x9');
    expect(curveBtn.disabled).toBe(false);
    expect(curveBtn.getAttribute('aria-disabled')).toBe('false');

    hud.destroy();
  });
});
