import {
  type AspectRatioKey,
  MONITOR_PRESETS,
  computeDeskPlacementMetrics,
  computeHorizontalFovDeg,
  computeMonitorMetrics,
  metersToCm,
  metersToInches,
} from '../domain/monitors';
import type { VisualizerState, VisualizerStore } from '../state/store';
import { clearChildren, el } from './dom';

export interface HudActions {
  onToggleAr(): void;
  onPlaceManualAhead(): void;
  onReanchor(): void;
  onStartCalibration(): void;
  onCaptureCalibrationPoint(): void;
  onCancelCalibration(): void;
}

const ASPECT_OPTIONS: readonly AspectRatioKey[] = ['16:9', '16:10', '21:9', '32:9'];

function stopArPassthrough(node: HTMLElement): void {
  const stop = (event: Event): void => {
    event.stopPropagation();
  };
  node.addEventListener('pointerdown', stop);
  node.addEventListener('pointermove', stop);
  node.addEventListener('pointerup', stop);
  node.addEventListener('click', stop);
  node.addEventListener('beforexrselect', (event: Event) => {
    event.preventDefault();
  });
}

export function createHud(
  overlayRoot: HTMLElement,
  store: VisualizerStore,
  actions: HudActions,
): { destroy(): void } {
  clearChildren(overlayRoot);

  // Top bar elements
  const titleEl = el('div', { class: 'hud-title' });
  const dimsEl = el('div', { class: 'hud-dims' });
  const ergoEl = el('div', { class: 'hud-ergo' });
  const ghostBadgeEl = el('div', { class: 'hud-ghost-badge' });
  ghostBadgeEl.hidden = true;

  const arBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'toggle-ar' },
    ['Start AR'],
  );
  const calibrateBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'start-calibration' },
    ['Calibrate Desk'],
  );
  calibrateBtn.hidden = true;

  const reanchorBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'reanchor' },
    ['Re-place'],
  );
  reanchorBtn.hidden = true;

  const resetBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'reset-transform' },
    ['Reset'],
  );
  const helpBtn = el(
    'button',
    {
      type: 'button',
      class: 'hud-btn hud-btn--icon',
      'data-action': 'open-help',
      'aria-label': 'Pixel 11 Pro AR setup help',
    },
    ['?'],
  );

  const topBar = el('header', { class: 'hud-panel hud-top-bar' }, [
    el('div', { class: 'hud-readout' }, [titleEl, dimsEl, ergoEl, ghostBadgeEl]),
    el('div', { class: 'hud-top-actions' }, [arBtn, calibrateBtn, reanchorBtn, resetBtn, helpBtn]),
  ]);
  stopArPassthrough(topBar);

  // Center AR scanning prompt
  const scanPromptText = el('p', { class: 'hud-scan-text' });
  const manualAheadBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'place-ahead' },
    ['Place 70 cm Ahead'],
  );
  manualAheadBtn.hidden = true;

  const scanBanner = el('section', { class: 'hud-panel hud-scan-banner' }, [
    scanPromptText,
    manualAheadBtn,
  ]);
  scanBanner.hidden = true;
  stopArPassthrough(scanBanner);

  // Center 2-point desk calibration prompt
  const calPromptText = el('p', { class: 'hud-scan-text' });
  const calHintText = el('p', { class: 'hud-ghost-badge' });
  calHintText.hidden = true;
  const calCaptureBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'capture-calibration' },
    ['Set Front Edge'],
  );
  calCaptureBtn.hidden = true;
  const calCancelBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'cancel-calibration' },
    ['Cancel'],
  );
  const calBanner = el('section', { class: 'hud-panel hud-scan-banner' }, [
    calPromptText,
    calHintText,
    el('div', { class: 'hud-calibration-actions' }, [calCaptureBtn, calCancelBtn]),
  ]);
  calBanner.hidden = true;
  stopArPassthrough(calBanner);

  // Sliders (height, yaw, depth offset, and desktop desk depth)
  const heightValueEl = el('span', { class: 'hud-slider-val' });
  const heightInput = el('input', {
    type: 'range',
    min: '5',
    max: '35',
    step: '1',
    value: '12',
    'aria-label': 'Screen bottom height in centimeters',
    'data-control': 'height',
  });

  const yawValueEl = el('span', { class: 'hud-slider-val' });
  const yawInput = el('input', {
    type: 'range',
    min: '-180',
    max: '180',
    step: '1',
    value: '0',
    'aria-label': 'Monitor yaw rotation in degrees',
    'data-control': 'yaw',
  });

  const depthOffsetValueEl = el('span', { class: 'hud-slider-val' });
  const depthOffsetInput = el('input', {
    type: 'range',
    min: '0',
    max: '50',
    step: '1',
    value: '0',
    'aria-label': 'Monitor depth forward from desk back edge in centimeters',
    'data-control': 'depth-offset',
  });

  const deskDepthValueEl = el('span', { class: 'hud-slider-val' });
  const deskDepthInput = el('input', {
    type: 'range',
    min: '40',
    max: '120',
    step: '1',
    value: '70',
    'aria-label': 'Virtual desk depth in centimeters',
    'data-control': 'desk-depth',
  });
  const deskDepthLabel = el('label', { class: 'hud-slider-label' }, [
    el('span', {}, ['Desk ']),
    deskDepthValueEl,
    deskDepthInput,
  ]);

  const slidersRow = el('div', { class: 'hud-sliders-row' }, [
    el('label', { class: 'hud-slider-label' }, [
      el('span', {}, ['Height ']),
      heightValueEl,
      heightInput,
    ]),
    el('label', { class: 'hud-slider-label' }, [
      el('span', {}, ['Depth ']),
      depthOffsetValueEl,
      depthOffsetInput,
    ]),
    el('label', { class: 'hud-slider-label' }, [
      el('span', {}, ['Yaw ']),
      yawValueEl,
      yawInput,
    ]),
    deskDepthLabel,
  ]);

  // Mode toggle row
  const ghostBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'toggle-ghost' },
    ['Pin Ghost'],
  );
  const curveBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'cycle-curve' },
    ['Curve: Flat'],
  );
  const mountBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'toggle-mount' },
    ['Desk Stand'],
  );
  const customToggleBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'toggle-custom' },
    ['Custom'],
  );

  const togglesRow = el('div', { class: 'hud-toggles-row' }, [
    ghostBtn,
    curveBtn,
    mountBtn,
    customToggleBtn,
  ]);

  // Preset pill strip
  const presetButtons = new Map<string, HTMLButtonElement>();
  const presetRow = el('div', { class: 'hud-preset-strip', role: 'group', 'aria-label': 'Monitor size presets' });
  for (const preset of MONITOR_PRESETS) {
    const btn = el(
      'button',
      {
        type: 'button',
        class: 'hud-pill',
        'data-preset-id': preset.id,
      },
      [preset.label],
    );
    btn.addEventListener('click', () => {
      store.selectPreset(preset.id);
    });
    presetButtons.set(preset.id, btn);
    presetRow.appendChild(btn);
  }

  // Custom spec popover
  const diagInput = el('input', {
    type: 'number',
    min: '15',
    max: '65',
    step: '0.5',
    value: '27',
    class: 'hud-input',
    'aria-label': 'Custom diagonal inches',
    'data-control': 'custom-diagonal',
  });
  const aspectSelect = el(
    'select',
    {
      class: 'hud-input',
      'aria-label': 'Custom aspect ratio',
      'data-control': 'custom-aspect',
    },
    ASPECT_OPTIONS.map((aspect) => el('option', { value: aspect }, [aspect])),
  );
  const customApplyBtn = el(
    'button',
    { type: 'submit', class: 'hud-btn hud-btn--primary', 'data-action': 'apply-custom' },
    ['Apply'],
  );
  const customCancelBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'cancel-custom' },
    ['Cancel'],
  );
  const customForm = el('form', { class: 'hud-custom-form' }, [
    el('label', { class: 'hud-field' }, [el('span', {}, ['Diagonal (15"–65")']), diagInput]),
    el('label', { class: 'hud-field' }, [el('span', {}, ['Aspect Ratio']), aspectSelect]),
    el('div', { class: 'hud-custom-actions' }, [customApplyBtn, customCancelBtn]),
  ]);
  const customPopover = el('div', { class: 'hud-panel hud-custom-popover' }, [customForm]);
  customPopover.hidden = true;
  stopArPassthrough(customPopover);

  const bottomDock = el('footer', { class: 'hud-panel hud-bottom-dock' }, [
    slidersRow,
    togglesRow,
    presetRow,
  ]);
  stopArPassthrough(bottomDock);

  // Pixel 11 Pro Setup Modal
  const modalStatusNote = el('p', { class: 'hud-modal-note' });
  const closeHelpBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'close-help' },
    ['Close'],
  );
  const helpDialog = el(
    'div',
    {
      class: 'hud-panel hud-modal-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Pixel 11 Pro WebXR Setup',
    },
    [
      el('h2', { class: 'hud-modal-title' }, ['Pixel 11 Pro AR Setup']),
      modalStatusNote,
      el('ol', { class: 'hud-modal-steps' }, [
        el('li', {}, [
          'Connect your Pixel 11 Pro over USB with USB Debugging enabled and run: ',
          el('code', { class: 'hud-code' }, ['adb reverse tcp:5173 tcp:5173']),
        ]),
        el('li', {}, [
          'Open ',
          el('code', { class: 'hud-code' }, ['http://localhost:5173']),
          ' in Android Chrome (treated as a Secure Context for WebXR & ARCore).',
        ]),
        el('li', {}, [
          'Or run ',
          el('code', { class: 'hud-code' }, ['npm run build']),
          ' and deploy ',
          el('code', { class: 'hud-code' }, ['dist/']),
          ' to any HTTPS static host.',
        ]),
      ]),
      el('div', { class: 'hud-modal-footer' }, [closeHelpBtn]),
    ],
  );
  const helpModal = el('div', { class: 'hud-modal-backdrop' }, [helpDialog]);
  helpModal.hidden = true;
  stopArPassthrough(helpModal);

  // Wire listeners
  arBtn.addEventListener('click', () => {
    const { arStatus } = store.getState();
    if (arStatus === 'insecure-context') {
      store.setHelpModalOpen(true);
      return;
    }
    actions.onToggleAr();
  });

  calibrateBtn.addEventListener('click', () => {
    actions.onStartCalibration();
  });

  calCaptureBtn.addEventListener('click', () => {
    actions.onCaptureCalibrationPoint();
  });

  calCancelBtn.addEventListener('click', () => {
    actions.onCancelCalibration();
  });

  reanchorBtn.addEventListener('click', () => {
    actions.onReanchor();
  });

  resetBtn.addEventListener('click', () => {
    store.resetTransform();
  });

  helpBtn.addEventListener('click', () => {
    store.setHelpModalOpen(true);
  });

  closeHelpBtn.addEventListener('click', () => {
    store.setHelpModalOpen(false);
  });

  helpModal.addEventListener('click', (event) => {
    if (event.target === helpModal) {
      store.setHelpModalOpen(false);
    }
  });

  manualAheadBtn.addEventListener('click', () => {
    actions.onPlaceManualAhead();
  });

  heightInput.addEventListener('input', () => {
    store.setScreenBottomHeightM(Number(heightInput.value) / 100);
  });

  yawInput.addEventListener('input', () => {
    store.setYawDeg(Number(yawInput.value));
  });

  depthOffsetInput.addEventListener('input', () => {
    store.setDepthOffsetM(Number(depthOffsetInput.value) / 100);
  });

  deskDepthInput.addEventListener('input', () => {
    store.setDeskDepthM(Number(deskDepthInput.value) / 100);
  });

  ghostBtn.addEventListener('click', () => {
    store.togglePinGhost();
  });

  curveBtn.addEventListener('click', () => {
    store.cycleCurvature();
  });

  mountBtn.addEventListener('click', () => {
    store.toggleMountMode();
  });

  customToggleBtn.addEventListener('click', () => {
    const open = !store.getState().customPopoverOpen;
    if (open) {
      diagInput.value = String(store.getState().spec.diagonalInches);
      aspectSelect.value = store.getState().spec.aspect;
    }
    store.setCustomPopoverOpen(open);
  });

  customCancelBtn.addEventListener('click', () => {
    store.setCustomPopoverOpen(false);
  });

  customForm.addEventListener('submit', (event) => {
    event.preventDefault();
    store.applyCustomSpec(diagInput.value, aspectSelect.value);
  });

  overlayRoot.appendChild(topBar);
  overlayRoot.appendChild(scanBanner);
  overlayRoot.appendChild(calBanner);
  overlayRoot.appendChild(customPopover);
  overlayRoot.appendChild(bottomDock);
  overlayRoot.appendChild(helpModal);

  function render(state: VisualizerState): void {
    const metrics = computeMonitorMetrics(state.spec, state.curvature, state.mountMode);
    const placement = computeDeskPlacementMetrics(
      metrics,
      state.mountMode,
      state.deskDepthM,
      state.depthOffsetM,
    );
    const activeWCm = metersToCm(metrics.activeWidthM).toFixed(1);
    const activeHCm = metersToCm(metrics.activeHeightM).toFixed(1);
    const activeWIn = metersToInches(metrics.activeWidthM).toFixed(1);
    const activeHIn = metersToInches(metrics.activeHeightM).toFixed(1);
    const outerWCm = metersToCm(metrics.chordWidthM).toFixed(1);
    const frontSpaceCm = Math.round(metersToCm(placement.frontSpaceM));
    const frontSpaceIn = metersToInches(placement.frontSpaceM).toFixed(1);
    const deskDepthCm = Math.round(metersToCm(state.deskDepthM));

    titleEl.textContent = `${state.spec.label} · ${state.curvature === 'flat' ? 'Flat' : state.curvature} · ${state.mountMode === 'stand' ? 'Stand' : 'Arm'}`;
    dimsEl.textContent = `Screen ${activeWCm} × ${activeHCm} cm (${activeWIn}" × ${activeHIn}") · Span ${outerWCm} cm`;

    const frontText = `Front ${frontSpaceCm} cm (${frontSpaceIn}") · Desk ${deskDepthCm} cm`;
    if (state.viewerDistanceM !== null) {
      const distCm = Math.round(metersToCm(state.viewerDistanceM));
      const distIn = metersToInches(state.viewerDistanceM).toFixed(1);
      const fovDeg = computeHorizontalFovDeg(metrics, state.viewerDistanceM).toFixed(0);
      ergoEl.textContent = `Dist ${distCm} cm (${distIn}") · FOV ${fovDeg}° · ${frontText}`;
    } else {
      ergoEl.textContent = `Dist -- · FOV -- · ${frontText}`;
    }

    if (state.ghost !== null) {
      ghostBadgeEl.hidden = false;
      ghostBadgeEl.textContent = `Ghost: ${state.ghost.spec.label} (${state.ghost.curvature === 'flat' ? 'Flat' : state.ghost.curvature})`;
    } else {
      ghostBadgeEl.hidden = true;
    }

    // AR button state
    if (state.isArActive) {
      arBtn.textContent = 'Exit AR';
      arBtn.disabled = false;
    } else if (state.arStatus === 'ready') {
      arBtn.textContent = 'Start AR';
      arBtn.disabled = false;
    } else if (state.arStatus === 'insecure-context') {
      arBtn.textContent = 'AR Setup (HTTPS)';
      arBtn.disabled = false;
    } else {
      arBtn.textContent = '3D Preview';
      arBtn.disabled = true;
    }

    calibrateBtn.hidden = !state.isArActive;
    calibrateBtn.classList.toggle('hud-btn--active', state.calibrationStage !== 'idle' || state.deskCalibrated);
    reanchorBtn.hidden = !(state.isArActive && state.arStatus === 'placed' && state.calibrationStage === 'idle');

    // AR calibration banner vs normal scan banner
    const isCalibrating = state.isArActive && state.calibrationStage !== 'idle';
    calBanner.hidden = !isCalibrating;
    calCaptureBtn.hidden = !isCalibrating;
    calHintText.hidden = !isCalibrating || !state.calibrationHint;
    calHintText.textContent = state.calibrationHint ?? '';
    if (state.calibrationStage === 'pick-front') {
      calPromptText.textContent =
        "Aim the ring (or hold phone) at your desk's front edge, then tap Set Front Edge.";
      calCaptureBtn.textContent = 'Set Front Edge';
    } else if (state.calibrationStage === 'pick-back') {
      const liveDistText =
        state.liveMeasureDistanceM !== null
          ? `Depth: ${Math.round(metersToCm(state.liveMeasureDistanceM))} cm (${metersToInches(state.liveMeasureDistanceM).toFixed(1)}") — `
          : '';
      calPromptText.textContent = `${liveDistText}Move to your desk's back edge, then tap Set Back Edge.`;
      calCaptureBtn.textContent = 'Set Back Edge';
    }

    const showScanBanner = state.isArActive && state.arStatus !== 'placed' && !isCalibrating;
    scanBanner.hidden = !showScanBanner;
    manualAheadBtn.hidden = !showScanBanner;
    if (state.arStatus === 'scanning-slow') {
      scanPromptText.textContent =
        'Glossy or dark desk? Tap below to place the monitor 70 cm ahead.';
      manualAheadBtn.classList.add('hud-btn--accent');
    } else {
      scanPromptText.textContent =
        'Aim at your desk until the ring appears, then tap to place.';
      manualAheadBtn.classList.remove('hud-btn--accent');
    }

    // Sliders
    const heightCm = Math.round(metersToCm(state.screenBottomHeightM));
    heightInput.value = String(heightCm);
    heightValueEl.textContent = `${heightCm} cm`;

    const maxDepthOffsetCm = Math.max(0, Math.round(metersToCm(placement.maxForwardOffsetM)));
    const depthOffsetCm = Math.round(metersToCm(placement.clampedDepthOffsetM));
    depthOffsetInput.max = String(maxDepthOffsetCm);
    depthOffsetInput.value = String(depthOffsetCm);
    depthOffsetValueEl.textContent = depthOffsetCm === 0 ? 'Flush' : `+${depthOffsetCm} cm`;

    const yawRounded = Math.round(state.yawDeg);
    yawInput.value = String(yawRounded);
    yawValueEl.textContent = `${yawRounded}°`;

    deskDepthLabel.hidden = state.isArActive;
    deskDepthInput.hidden = state.isArActive;
    deskDepthInput.value = String(deskDepthCm);
    deskDepthValueEl.textContent = `${deskDepthCm} cm`;

    // Mode buttons
    ghostBtn.textContent = state.ghost ? 'Unpin Ghost' : 'Pin Ghost';
    ghostBtn.classList.toggle('hud-btn--active', state.ghost !== null);

    curveBtn.textContent = `Curve: ${state.curvature === 'flat' ? 'Flat' : state.curvature}`;
    curveBtn.classList.toggle('hud-btn--active', state.curvature !== 'flat');

    mountBtn.textContent = state.mountMode === 'stand' ? 'Desk Stand' : 'Floating Arm';
    mountBtn.classList.toggle('hud-btn--active', state.mountMode === 'arm');

    customToggleBtn.classList.toggle(
      'hud-btn--active',
      state.customPopoverOpen || state.spec.id === 'custom',
    );
    customPopover.hidden = !state.customPopoverOpen;

    for (const [presetId, btn] of presetButtons.entries()) {
      btn.classList.toggle('hud-pill--active', state.spec.id === presetId);
    }

    // Help modal
    helpModal.hidden = !state.helpModalOpen;
    if (state.arStatus === 'insecure-context') {
      modalStatusNote.textContent =
        'WebXR requires a Secure Context (https:// or http://localhost). Use USB port forwarding or HTTPS hosting below.';
    } else if (state.arStatus === 'unsupported') {
      modalStatusNote.textContent =
        'WebXR AR is not available in this browser — showing the interactive 140 × 70 cm 3D Virtual Desk Preview.';
    } else {
      modalStatusNote.textContent =
        'WebXR AR is ready. Tap Start AR to place true-to-scale monitors on your desk.';
    }
  }

  render(store.getState());
  const unsubscribe = store.subscribe(render);

  return {
    destroy(): void {
      unsubscribe();
      clearChildren(overlayRoot);
    },
  };
}
