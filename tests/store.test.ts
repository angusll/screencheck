import { describe, expect, it, vi } from 'vitest';
import { createVisualizerStore } from '../src/state/store';

describe('VisualizerStore', () => {
  it('defaults to 27" 16:9 flat stand at 12 cm height and switches presets in place', () => {
    const store = createVisualizerStore();
    expect(store.getState().spec.id).toBe('27-16x9');
    expect(store.getState().screenBottomHeightM).toBe(0.12);
    expect(store.getState().curvature).toBe('flat');
    expect(store.getState().mountMode).toBe('stand');

    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    store.selectPreset('34-21x9');
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('freezes ghost snapshot at pin time while active monitor continues changing', () => {
    const store = createVisualizerStore();
    store.selectPreset('27-16x9');
    store.togglePinGhost();

    expect(store.getState().ghost?.spec.id).toBe('27-16x9');
    expect(store.getState().ghost?.curvature).toBe('flat');

    store.selectPreset('34-21x9');
    store.cycleCurvature(); // -> 1800R
    store.toggleMountMode(); // -> arm
    store.setScreenBottomHeightM(0.22);

    // Ghost remains locked to 27" flat stand at 0.12 m
    expect(store.getState().ghost).toEqual({
      spec: expect.objectContaining({ id: '27-16x9' }),
      curvature: 'flat',
      mountMode: 'stand',
      screenBottomHeightM: 0.12,
    });
    expect(store.getState().spec.id).toBe('34-21x9');
    expect(store.getState().curvature).toBe('1800R');
    expect(store.getState().mountMode).toBe('arm');

    store.togglePinGhost();
    expect(store.getState().ghost).toBeNull();
  });

  it('cycles curvature through flat -> 1800R -> 1500R -> 1000R -> flat and ignores unknown preset ids', () => {
    const store = createVisualizerStore();
    store.selectPreset('does-not-exist');
    expect(store.getState().spec.id).toBe('27-16x9');

    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1800R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1500R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('1000R');
    store.cycleCurvature();
    expect(store.getState().curvature).toBe('flat');
  });
});
