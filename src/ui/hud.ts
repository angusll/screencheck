import {
  type AspectRatioKey,
  MONITOR_PRESETS,
  computeDeskPlacementMetrics,
  computeHorizontalFovDeg,
  computeMonitorMetrics,
  metersToCm,
  metersToInches,
} from '../domain/monitors';
import type { CameraPresetKey, VisualizerState, VisualizerStore } from '../state/store';
import { clearChildren, el, svgIcon } from './dom';

export interface HudActions {
  onToggleAr(): void;
  onPlaceManualAhead(): void;
  onReanchor(): void;
  onStartCalibration(): void;
  onCaptureCalibrationPoint(): void;
  onCancelCalibration(): void;
  onSelectCameraPreset?(preset: CameraPresetKey): void;
}

const ASPECT_OPTIONS: readonly AspectRatioKey[] = ['16:9', '16:10', '21:9', '32:9'];
const CAMERA_PRESET_OPTIONS: ReadonlyArray<{ readonly id: CameraPresetKey; readonly label: string }> =
  [
    { id: 'overview', label: 'Overview' },
    { id: 'top-down', label: 'Top-Down' },
    { id: 'chair', label: 'Chair' },
  ];

// Minimal 1.75px optical/hardware vector glyphs
const ICONS = {
  arCube: [
    'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z',
    'M12 12l8-4.5',
    'M12 12v9',
    'M12 12L4 7.5',
  ],
  ruler: [
    'M3 16.5L16.5 3l4.5 4.5L7.5 21 3 16.5z',
    'M14 5.5l2 2',
    'M10.5 9l2 2',
    'M7 12.5l2 2',
  ],
  crosshair: [
    'M12 3v3',
    'M12 18v3',
    'M3 12h3',
    'M18 12h3',
    'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  ],
  reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  help: [
    'M9.5 9a2.5 2.5 0 0 1 4.8.8c0 1.7-2.3 2.2-2.3 3.7',
    'M12 17.5h.01',
  ],
  ghost: [
    'M5 7h10v8H5z',
    'M9 15v2h10V9h-2',
  ],
  curve: ['M3 8c4.5 4 13.5 4 18 0', 'M3 16c4.5 4 13.5 4 18 0', 'M3 8v8', 'M21 8v8'],
  mount: ['M4 5h16v10H4z', 'M12 15v4', 'M8 19h8'],
  sliders: [
    'M4 7h16',
    'M4 17h16',
    'M9 4v6',
    'M15 14v6',
  ],
  view3d: [
    'M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z',
    'M3.5 12h17',
    'M12 3v18',
  ],
  chevronDown: ['M6 9l6 6 6-6'],
} as const;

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

function setSliderFill(input: HTMLInputElement, value: number, min: number, max: number): void {
  const span = Math.max(1e-6, max - min);
  const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
  input.style.setProperty('--pct', `${pct.toFixed(1)}%`);
}

export function createHud(
  overlayRoot: HTMLElement,
  store: VisualizerStore,
  actions: HudActions,
): { destroy(): void; arOverviewContainer: HTMLElement } {
  clearChildren(overlayRoot);

  // Full-screen in-AR 3D Overview mount layer (layered behind HUD panels)
  const arOverviewContainer = el('div', {
    class: 'hud-ar-overview-layer',
    'aria-label': 'Zoomed-out 3D desk overview',
  });
  arOverviewContainer.hidden = true;

  // Top instrument bar
  const titleEl = el('div', { class: 'hud-title' });
  const curveChipEl = el('span', { class: 'hud-chip' });
  const mountChipEl = el('span', { class: 'hud-chip' });
  const ghostBadgeEl = el('span', { class: 'hud-chip hud-chip--accent hud-ghost-badge' });
  ghostBadgeEl.hidden = true;

  const dimsEl = el('div', { class: 'hud-dims' });
  const ergoEl = el('div', { class: 'hud-ergo' });

  const arBtnLabel = el('span', {}, ['Start AR']);
  const arBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'toggle-ar' },
    [svgIcon(ICONS.arCube), arBtnLabel],
  );

  const overviewBtnLabel = el('span', {}, ['3D View']);
  const overviewBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'toggle-ar-overview' },
    [svgIcon(ICONS.view3d), overviewBtnLabel],
  );
  overviewBtn.hidden = true;

  const calibrateBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'start-calibration' },
    [svgIcon(ICONS.ruler), el('span', {}, ['Calibrate Desk'])],
  );
  calibrateBtn.hidden = true;

  const reanchorBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'reanchor' },
    [svgIcon(ICONS.crosshair), el('span', {}, ['Re-place'])],
  );
  reanchorBtn.hidden = true;

  const resetBtn = el(
    'button',
    {
      type: 'button',
      class: 'hud-btn hud-btn--subtle',
      'data-action': 'reset-transform',
      title: 'Reset position and rotation',
    },
    [svgIcon(ICONS.reset), el('span', { class: 'hud-btn-label' }, ['Reset'])],
  );

  const collapseHudBtn = el(
    'button',
    {
      type: 'button',
      class: 'hud-btn hud-btn--subtle',
      'data-action': 'toggle-hud',
      title: 'Hide controls for a wider view',
      'aria-label': 'Hide controls',
    },
    [svgIcon(ICONS.chevronDown), el('span', { class: 'hud-btn-label' }, ['Hide'])],
  );

  const helpBtn = el(
    'button',
    {
      type: 'button',
      class: 'hud-btn hud-btn--icon hud-btn--subtle',
      'data-action': 'open-help',
      'aria-label': 'Pixel 11 Pro AR setup help',
      title: 'AR Setup Guide',
    },
    [svgIcon(ICONS.help)],
  );

  const topBar = el('header', { class: 'hud-panel hud-top-bar' }, [
    el('div', { class: 'hud-readout' }, [
      el('div', { class: 'hud-title-row' }, [titleEl, curveChipEl, mountChipEl, ghostBadgeEl]),
      el('div', { class: 'hud-telemetry-row' }, [dimsEl, ergoEl]),
    ]),
    el('div', { class: 'hud-top-actions' }, [
      arBtn,
      overviewBtn,
      calibrateBtn,
      reanchorBtn,
      resetBtn,
      collapseHudBtn,
      helpBtn,
    ]),
  ]);
  stopArPassthrough(topBar);

  // Compact floating pill bar shown when HUD is collapsed
  const collapsedTitleEl = el('span', { class: 'hud-collapsed-title' });
  const collapsedMetricEl = el('span', { class: 'hud-collapsed-metric' });
  const collapsedOverviewLabel = el('span', {}, ['3D View']);
  const collapsedOverviewBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--compact', 'data-action': 'toggle-ar-overview' },
    [svgIcon(ICONS.view3d), collapsedOverviewLabel],
  );
  collapsedOverviewBtn.hidden = true;

  const expandHudBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--compact', 'data-action': 'toggle-hud' },
    [svgIcon(ICONS.sliders), el('span', {}, ['Controls'])],
  );

  const collapsedArLabel = el('span', {}, ['Exit AR']);
  const collapsedArBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--compact hud-btn--danger', 'data-action': 'toggle-ar' },
    [collapsedArLabel],
  );

  const collapsedBar = el('div', { class: 'hud-panel hud-collapsed-bar' }, [
    el('div', { class: 'hud-collapsed-info' }, [collapsedTitleEl, collapsedMetricEl]),
    el('div', { class: 'hud-collapsed-actions' }, [collapsedOverviewBtn, collapsedArBtn]),
  ]);
  collapsedBar.hidden = true;
  stopArPassthrough(collapsedBar);

  // Floating bottom Controls pill shown when HUD is collapsed
  const collapsedControls = el('div', { class: 'hud-panel hud-collapsed-controls' }, [
    expandHudBtn,
  ]);
  collapsedControls.hidden = true;
  stopArPassthrough(collapsedControls);

  // 3D camera view preset pill bar (visible in 3D Preview and in-AR 3D View)
  const cameraPresetButtons = new Map<CameraPresetKey, HTMLButtonElement>();
  const cameraBar = el('div', {
    class: 'hud-panel hud-camera-bar',
    role: 'group',
    'aria-label': '3D camera view presets',
  });
  for (const preset of CAMERA_PRESET_OPTIONS) {
    const btn = el(
      'button',
      {
        type: 'button',
        class: 'hud-pill hud-camera-pill',
        'data-camera-preset': preset.id,
      },
      [preset.label],
    );
    btn.addEventListener('click', () => {
      if (actions.onSelectCameraPreset) {
        actions.onSelectCameraPreset(preset.id);
      } else {
        store.setCameraPreset(preset.id);
      }
    });
    cameraPresetButtons.set(preset.id, btn);
    cameraBar.appendChild(btn);
  }
  stopArPassthrough(cameraBar);

  // Center AR scanning prompt
  const scanPromptText = el('p', { class: 'hud-scan-text' });
  const manualAheadBtn = el(
    'button',
    { type: 'button', class: 'hud-btn', 'data-action': 'place-ahead' },
    ['Place 70 cm Ahead'],
  );
  manualAheadBtn.hidden = true;

  const scanBanner = el('section', { class: 'hud-panel hud-scan-banner' }, [
    el('div', { class: 'hud-scan-status' }, [
      el('span', { class: 'hud-pulse-dot', 'aria-hidden': 'true' }),
      scanPromptText,
    ]),
    manualAheadBtn,
  ]);
  scanBanner.hidden = true;
  stopArPassthrough(scanBanner);

  // Center 2-point desk calibration prompt
  const calPulseDot = el('span', { class: 'hud-pulse-dot hud-pulse-dot--amber', 'aria-hidden': 'true' });
  const calPromptText = el('p', { class: 'hud-scan-text' });
  const calHintText = el('p', { class: 'hud-cal-hint' });
  calHintText.hidden = true;
  const calCaptureBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'capture-calibration' },
    ['Set Front Edge'],
  );
  calCaptureBtn.hidden = true;
  const calCancelBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--subtle', 'data-action': 'cancel-calibration' },
    ['Cancel'],
  );
  const calBanner = el('section', { class: 'hud-panel hud-scan-banner' }, [
    el('div', { class: 'hud-scan-status' }, [
      calPulseDot,
      calPromptText,
    ]),
    calHintText,
    el('div', { class: 'hud-calibration-actions' }, [calCaptureBtn, calCancelBtn]),
  ]);
  calBanner.hidden = true;
  stopArPassthrough(calBanner);

  // Precision sliders (height, depth offset, yaw, and desktop desk depth)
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

  const makeSliderField = (
    name: string,
    valEl: HTMLElement,
    inputEl: HTMLInputElement,
  ): HTMLLabelElement =>
    el('label', { class: 'hud-slider-label' }, [
      el('div', { class: 'hud-slider-header' }, [
        el('span', { class: 'hud-slider-name' }, [name]),
        valEl,
      ]),
      inputEl,
    ]);

  const deskDepthLabel = makeSliderField('Desk', deskDepthValueEl, deskDepthInput);

  const slidersRow = el('div', { class: 'hud-sliders-row' }, [
    makeSliderField('Height', heightValueEl, heightInput),
    makeSliderField('Depth', depthOffsetValueEl, depthOffsetInput),
    makeSliderField('Yaw', yawValueEl, yawInput),
    deskDepthLabel,
  ]);

  // Hardware mode toggle row
  const ghostLabelEl = el('span', {}, ['Pin Ghost']);
  const ghostBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--toggle', 'data-action': 'toggle-ghost' },
    [svgIcon(ICONS.ghost), ghostLabelEl],
  );

  const curveLabelEl = el('span', {}, ['Curve: Flat']);
  const curveBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--toggle', 'data-action': 'cycle-curve' },
    [svgIcon(ICONS.curve), curveLabelEl],
  );

  const mountLabelEl = el('span', {}, ['Desk Stand']);
  const mountBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--toggle', 'data-action': 'toggle-mount' },
    [svgIcon(ICONS.mount), mountLabelEl],
  );

  const customToggleBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--toggle', 'data-action': 'toggle-custom' },
    [svgIcon(ICONS.sliders), el('span', {}, ['Custom'])],
  );

  const togglesRow = el('div', { class: 'hud-toggles-row' }, [
    ghostBtn,
    curveBtn,
    mountBtn,
    customToggleBtn,
  ]);

  // Preset pill strip
  const presetButtons = new Map<string, HTMLButtonElement>();
  const presetRow = el('div', {
    class: 'hud-preset-strip',
    role: 'group',
    'aria-label': 'Monitor size presets',
  });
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
    { type: 'button', class: 'hud-btn hud-btn--subtle', 'data-action': 'cancel-custom' },
    ['Cancel'],
  );
  const customForm = el('form', { class: 'hud-custom-form' }, [
    el('div', { class: 'hud-popover-title' }, ['Custom Monitor Spec']),
    el('div', { class: 'hud-custom-grid' }, [
      el('label', { class: 'hud-field' }, [el('span', {}, ['Diagonal (15"–65")']), diagInput]),
      el('label', { class: 'hud-field' }, [el('span', {}, ['Aspect Ratio']), aspectSelect]),
    ]),
    el('div', { class: 'hud-custom-actions' }, [customCancelBtn, customApplyBtn]),
  ]);
  const customPopover = el('div', { class: 'hud-panel hud-custom-popover' }, [customForm]);
  customPopover.hidden = true;
  stopArPassthrough(customPopover);

  // Cohesive bottom spatial dock (presets → precision sliders → mode toggles)
  const bottomDock = el('footer', { class: 'hud-panel hud-bottom-dock' }, [
    presetRow,
    slidersRow,
    togglesRow,
  ]);
  stopArPassthrough(bottomDock);

  // Pixel 11 Pro Setup Modal
  const modalStatusNote = el('p', { class: 'hud-modal-note' });
  const closeHelpBtn = el(
    'button',
    { type: 'button', class: 'hud-btn hud-btn--primary', 'data-action': 'close-help' },
    ['Done'],
  );
  const helpDialog = el(
    'div',
    {
      class: 'hud-panel hud-modal-card',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Google Pixel WebXR Setup',
    },
    [
      el('div', { class: 'hud-modal-header' }, [
        el('span', { class: 'hud-modal-eyebrow' }, ['WEBXR / ARCORE']),
        el('h2', { class: 'hud-modal-title' }, ['Google Pixel AR Setup']),
      ]),
      modalStatusNote,
      el('ol', { class: 'hud-modal-steps' }, [
        el('li', {}, [
          'Connect your Google Pixel phone over USB with USB Debugging enabled and run: ',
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
  const handleToggleAr = (): void => {
    const { arStatus } = store.getState();
    if (arStatus === 'insecure-context') {
      store.setHelpModalOpen(true);
      return;
    }
    actions.onToggleAr();
  };
  arBtn.addEventListener('click', handleToggleAr);
  collapsedArBtn.addEventListener('click', handleToggleAr);

  const handleToggleOverview = (): void => {
    store.toggleArOverview();
  };
  overviewBtn.addEventListener('click', handleToggleOverview);
  collapsedOverviewBtn.addEventListener('click', handleToggleOverview);

  const handleToggleHud = (): void => {
    store.toggleHudCollapsed();
  };
  collapseHudBtn.addEventListener('click', handleToggleHud);
  expandHudBtn.addEventListener('click', handleToggleHud);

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

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    const state = store.getState();
    if (state.helpModalOpen) {
      store.setHelpModalOpen(false);
    } else if (state.customPopoverOpen) {
      store.setCustomPopoverOpen(false);
    } else if (state.arOverviewOpen) {
      store.setArOverviewOpen(false);
    }
  };
  window.addEventListener('keydown', handleKeyDown);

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

  overlayRoot.appendChild(arOverviewContainer);
  overlayRoot.appendChild(topBar);
  overlayRoot.appendChild(collapsedBar);
  overlayRoot.appendChild(cameraBar);
  overlayRoot.appendChild(scanBanner);
  overlayRoot.appendChild(calBanner);
  overlayRoot.appendChild(customPopover);
  overlayRoot.appendChild(bottomDock);
  overlayRoot.appendChild(collapsedControls);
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

    titleEl.textContent = state.spec.label;
    curveChipEl.textContent = state.curvature === 'flat' ? 'Flat' : state.curvature;
    mountChipEl.textContent = state.mountMode === 'stand' ? 'Stand' : 'Arm';

    collapsedTitleEl.textContent = state.spec.label;
    collapsedMetricEl.textContent = `Front ${frontSpaceCm} cm`;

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
      ghostBadgeEl.textContent = `Ghost ${state.ghost.spec.label} (${state.ghost.curvature === 'flat' ? 'Flat' : state.ghost.curvature})`;
    } else {
      ghostBadgeEl.hidden = true;
    }

    // AR button state
    if (state.isArActive) {
      arBtnLabel.textContent = 'Exit AR';
      arBtn.disabled = false;
      arBtn.classList.add('hud-btn--danger');
      arBtn.classList.remove('hud-btn--primary');
      collapsedArLabel.textContent = 'Exit AR';
      collapsedArBtn.hidden = false;
      collapsedArBtn.disabled = false;
      collapsedArBtn.classList.add('hud-btn--danger');
      collapsedArBtn.classList.remove('hud-btn--primary');
    } else if (state.arStatus === 'ready') {
      arBtnLabel.textContent = 'Start AR';
      arBtn.disabled = false;
      arBtn.classList.add('hud-btn--primary');
      arBtn.classList.remove('hud-btn--danger');
      collapsedArLabel.textContent = 'Start AR';
      collapsedArBtn.hidden = false;
      collapsedArBtn.disabled = false;
      collapsedArBtn.classList.add('hud-btn--primary');
      collapsedArBtn.classList.remove('hud-btn--danger');
    } else if (state.arStatus === 'insecure-context') {
      arBtnLabel.textContent = 'AR Setup (HTTPS)';
      arBtn.disabled = false;
      arBtn.classList.add('hud-btn--primary');
      arBtn.classList.remove('hud-btn--danger');
      collapsedArBtn.hidden = true;
    } else {
      arBtnLabel.textContent = '3D Preview';
      arBtn.disabled = true;
      arBtn.classList.remove('hud-btn--primary', 'hud-btn--danger');
      collapsedArBtn.hidden = true;
    }

    const isCalibrating = state.isArActive && state.calibrationStage !== 'idle';
    const isCollapsed = state.hudCollapsed && !isCalibrating;

    const showOverviewBtn = state.isArActive && !isCalibrating;
    const overviewText = state.arOverviewOpen ? 'Back to AR' : '3D View';
    overviewBtn.hidden = !showOverviewBtn;
    overviewBtnLabel.textContent = overviewText;
    overviewBtn.classList.toggle('hud-btn--active', state.arOverviewOpen);
    overviewBtn.setAttribute('aria-pressed', String(state.arOverviewOpen));

    collapsedOverviewBtn.hidden = !showOverviewBtn;
    collapsedOverviewLabel.textContent = overviewText;
    collapsedOverviewBtn.classList.toggle('hud-btn--active', state.arOverviewOpen);
    collapsedOverviewBtn.setAttribute('aria-pressed', String(state.arOverviewOpen));

    collapseHudBtn.hidden = isCalibrating;
    topBar.hidden = isCollapsed;
    bottomDock.hidden = isCollapsed;
    collapsedBar.hidden = !isCollapsed;
    collapsedControls.hidden = !isCollapsed;

    const showCameraBar = (!state.isArActive || state.arOverviewOpen) && !isCalibrating;
    cameraBar.hidden = !showCameraBar;
    for (const [presetId, btn] of cameraPresetButtons.entries()) {
      const isSelected = state.cameraPreset === presetId;
      btn.classList.toggle('hud-pill--active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
    }

    calibrateBtn.hidden = !state.isArActive;
    calibrateBtn.classList.toggle(
      'hud-btn--active',
      state.calibrationStage !== 'idle' || state.deskCalibrated,
    );
    reanchorBtn.hidden = !(
      state.isArActive &&
      state.arStatus === 'placed' &&
      state.calibrationStage === 'idle'
    );

    // AR calibration banner vs normal scan banner
    calBanner.hidden = !isCalibrating;
    calCaptureBtn.hidden = !isCalibrating;
    const isSurfaceLocked =
      state.calibrationTrackingQuality === 'locked' ||
      state.calibrationTrackingQuality === 'plane-projected';
    calPulseDot.classList.toggle('hud-pulse-dot--amber', !isSurfaceLocked);

    let effectiveCalHint = state.calibrationHint;
    let isLockedHint = false;
    if (!effectiveCalHint && isCalibrating) {
      if (state.calibrationTrackingQuality === 'estimated') {
        effectiveCalHint =
          'Surface not locked — aim at the middle of your desk first for best accuracy.';
      } else if (state.calibrationTrackingQuality === 'plane-projected') {
        effectiveCalHint = 'Desk plane locked (edge projection active).';
        isLockedHint = true;
      } else if (state.calibrationTrackingQuality === 'locked') {
        effectiveCalHint = 'Desk surface locked.';
        isLockedHint = true;
      }
    }
    calHintText.hidden = !isCalibrating || !effectiveCalHint;
    calHintText.textContent = effectiveCalHint ?? '';
    calHintText.classList.toggle('hud-cal-hint--locked', isLockedHint);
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

    const showScanBanner =
      state.isArActive &&
      state.arStatus !== 'placed' &&
      !isCalibrating &&
      !state.arOverviewOpen;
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
    setSliderFill(heightInput, heightCm, 5, 35);

    const maxDepthOffsetCm = Math.max(0, Math.round(metersToCm(placement.maxForwardOffsetM)));
    const depthOffsetCm = Math.round(metersToCm(placement.clampedDepthOffsetM));
    depthOffsetInput.max = String(maxDepthOffsetCm);
    depthOffsetInput.value = String(depthOffsetCm);
    depthOffsetValueEl.textContent = depthOffsetCm === 0 ? 'Flush' : `+${depthOffsetCm} cm`;
    setSliderFill(depthOffsetInput, depthOffsetCm, 0, Math.max(1, maxDepthOffsetCm));

    const yawRounded = Math.round(state.yawDeg);
    yawInput.value = String(yawRounded);
    yawValueEl.textContent = `${yawRounded}°`;
    setSliderFill(yawInput, yawRounded, -180, 180);

    deskDepthLabel.hidden = state.isArActive;
    deskDepthInput.hidden = state.isArActive;
    deskDepthInput.value = String(deskDepthCm);
    deskDepthValueEl.textContent = `${deskDepthCm} cm`;
    setSliderFill(deskDepthInput, deskDepthCm, 40, 120);

    // Mode buttons
    const ghostActive = state.ghost !== null;
    ghostLabelEl.textContent = ghostActive ? 'Unpin Ghost' : 'Pin Ghost';
    ghostBtn.classList.toggle('hud-btn--active', ghostActive);
    ghostBtn.setAttribute('aria-pressed', String(ghostActive));

    const curveLocked = Boolean(state.spec.modelUrl);
    const curveActive = state.curvature !== 'flat';
    const curveDisplay = state.curvature === 'flat' ? 'Flat' : state.curvature;
    curveLabelEl.textContent = curveLocked
      ? `Curve: ${curveDisplay} (Fixed)`
      : `Curve: ${curveDisplay}`;
    curveBtn.disabled = curveLocked;
    curveBtn.setAttribute('aria-disabled', String(curveLocked));
    curveBtn.title = curveLocked
      ? 'Curvature is fixed for this real hardware model'
      : 'Cycle panel curvature';
    curveBtn.classList.toggle('hud-btn--active', curveActive);
    curveBtn.setAttribute('aria-pressed', String(curveActive));

    const armActive = state.mountMode === 'arm';
    mountLabelEl.textContent = armActive ? 'Floating Arm' : 'Desk Stand';
    mountBtn.classList.toggle('hud-btn--active', armActive);
    mountBtn.setAttribute('aria-pressed', String(armActive));

    const customActive = state.customPopoverOpen || state.spec.id === 'custom';
    customToggleBtn.classList.toggle('hud-btn--active', customActive);
    customToggleBtn.setAttribute('aria-expanded', String(state.customPopoverOpen));
    customPopover.hidden = !state.customPopoverOpen || isCollapsed;

    for (const [presetId, btn] of presetButtons.entries()) {
      const isSelected = state.spec.id === presetId;
      btn.classList.toggle('hud-pill--active', isSelected);
      btn.setAttribute('aria-pressed', String(isSelected));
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
    arOverviewContainer,
    destroy(): void {
      window.removeEventListener('keydown', handleKeyDown);
      unsubscribe();
      clearChildren(overlayRoot);
    },
  };
}
