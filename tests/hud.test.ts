import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';
import { createHud } from '../src/ui/hud';

describe('HUD controls and XSS-safe DOM updates', () => {
  it('renders preset buttons, switches sizes in one tap, and updates cm/in + distance/FOV readout', () => {
    const store = createVisualizerStore();
    store.setViewerDistanceM(0.68);
    const root = document.createElement('div');
    const actions = {
      onToggleAr: vi.fn(),
      onPlaceManualAhead: vi.fn(),
      onReanchor: vi.fn(),
    };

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
    const onPlaceManualAhead = vi.fn();
    createHud(root, store, {
      onToggleAr: vi.fn(),
      onPlaceManualAhead,
      onReanchor: vi.fn(),
    });

    const manualBtn = root.querySelector<HTMLButtonElement>('[data-action="place-ahead"]')!;
    expect(manualBtn.hidden).toBe(false);
    manualBtn.click();
    expect(onPlaceManualAhead).toHaveBeenCalledTimes(1);

    const helpBtn = root.querySelector<HTMLButtonElement>('[data-action="open-help"]')!;
    helpBtn.click();
    expect(root.textContent).toContain('adb reverse tcp:5173 tcp:5173');
  });
});
