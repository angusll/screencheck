import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createArOverviewController } from '../src/scene/arOverview';
import { createVisualizerStore } from '../src/state/store';

function makeStubRenderer(): {
  renderer: THREE.WebGLRenderer;
  disposeSpy: ReturnType<typeof vi.fn>;
  forceContextLossSpy: ReturnType<typeof vi.fn>;
  renderSpy: ReturnType<typeof vi.fn>;
  setSizeSpy: ReturnType<typeof vi.fn>;
  domElement: HTMLCanvasElement;
} {
  const domElement = document.createElement('canvas');
  const disposeSpy = vi.fn();
  const forceContextLossSpy = vi.fn();
  const renderSpy = vi.fn();
  const setSizeSpy = vi.fn();
  const renderer = {
    domElement,
    setPixelRatio: vi.fn(),
    setSize: setSizeSpy,
    setClearColor: vi.fn(),
    render: renderSpy,
    dispose: disposeSpy,
    forceContextLoss: forceContextLossSpy,
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
  } as unknown as THREE.WebGLRenderer;
  return { renderer, disposeSpy, forceContextLossSpy, renderSpy, setSizeSpy, domElement };
}

describe('ArOverviewController', () => {
  it('lazily mounts a renderer on open, syncs live state changes, and disposes cleanly on close', () => {
    const container = document.createElement('div');
    container.hidden = true;
    const store = createVisualizerStore();
    store.setDeskDepthM(0.65, true);

    const stubs: Array<ReturnType<typeof makeStubRenderer>> = [];
    const ctrl = createArOverviewController({
      container,
      createRenderer: () => {
        const stub = makeStubRenderer();
        stubs.push(stub);
        return stub.renderer;
      },
    });

    // Not created until open()
    expect(stubs.length).toBe(0);
    expect(ctrl.isOpen()).toBe(false);

    ctrl.open(store.getState());
    expect(stubs.length).toBe(1);
    expect(ctrl.isOpen()).toBe(true);
    expect(container.hidden).toBe(false);
    expect(container.contains(stubs[0].domElement)).toBe(true);
    expect(stubs[0].renderSpy).toHaveBeenCalled();

    // Live sync while open (preset, ghost, mount, camera preset, desk depth)
    store.selectPreset('49-32x9');
    store.togglePinGhost();
    store.toggleMountMode();
    store.setCameraPreset('top-down');
    store.setDeskDepthM(0.85, true);
    ctrl.sync(store.getState());
    expect(ctrl.isOpen()).toBe(true);

    // Close disposes renderer, releases WebGL context, and clears canvas
    ctrl.close();
    expect(ctrl.isOpen()).toBe(false);
    expect(container.hidden).toBe(true);
    expect(container.childElementCount).toBe(0);
    expect(stubs[0].disposeSpy).toHaveBeenCalledTimes(1);
    expect(stubs[0].forceContextLossSpy).toHaveBeenCalledTimes(1);

    // Reopening works cleanly with a fresh renderer
    ctrl.open(store.getState());
    expect(stubs.length).toBe(2);
    expect(ctrl.isOpen()).toBe(true);
    ctrl.dispose();
    expect(stubs[1].disposeSpy).toHaveBeenCalledTimes(1);
    expect(stubs[1].forceContextLossSpy).toHaveBeenCalledTimes(1);
  });

  it('absorbs beforexrselect and pointerdown on the overlay container so touches never leak to AR', () => {
    const container = document.createElement('div');
    const parent = document.createElement('div');
    parent.appendChild(container);

    const parentPointerDown = vi.fn();
    parent.addEventListener('pointerdown', parentPointerDown);

    const ctrl = createArOverviewController({
      container,
      createRenderer: () => makeStubRenderer().renderer,
    });

    const xrEv = new Event('beforexrselect', { bubbles: true, cancelable: true });
    container.dispatchEvent(xrEv);
    expect(xrEv.defaultPrevented).toBe(true);

    const ptrEv = new Event('pointerdown', { bubbles: true, cancelable: true });
    container.dispatchEvent(ptrEv);
    expect(parentPointerDown).not.toHaveBeenCalled();

    ctrl.dispose();
  });
});
