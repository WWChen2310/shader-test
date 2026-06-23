import { describe, it, expect } from 'vitest';
import { createBuiltinTracker } from '../../src/inputs/builtins';

function fakeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 100;
  canvas.height = 100;
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON() {} }) as DOMRect;
  return canvas;
}

describe('builtin tracker mousePrev', () => {
  it('starts mousePrev at the origin', () => {
    const tracker = createBuiltinTracker();
    const state = tracker.tick(0);
    expect(state.mousePrev).toEqual([0, 0]);
  });

  it('mousePrev lags exactly one frame behind mouse', () => {
    const tracker = createBuiltinTracker();
    const canvas = fakeCanvas();
    tracker.attachMouse(canvas);

    tracker.tick(0); // frame 0: snapshot prevMouse = [0,0]

    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 50, clientY: 20 }));
    const s1 = tracker.tick(16); // mouse now [50, 80] (y flipped), mousePrev still [0,0]
    expect(s1.mouse[0]).toBeCloseTo(50);
    expect(s1.mouse[1]).toBeCloseTo(80);
    expect(s1.mousePrev).toEqual([0, 0]);

    const s2 = tracker.tick(32); // no new move; mousePrev now reflects last frame's mouse
    expect(s2.mousePrev[0]).toBeCloseTo(50);
    expect(s2.mousePrev[1]).toBeCloseTo(80);
  });

  it('reset() clears mousePrev back to origin', () => {
    const tracker = createBuiltinTracker();
    const canvas = fakeCanvas();
    tracker.attachMouse(canvas);
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    tracker.tick(0);
    tracker.tick(16);
    tracker.reset();
    const state = tracker.tick(0);
    expect(state.mousePrev).toEqual([0, 0]);
  });

  it('click sets both current and click mouse coords; cleanup detaches', () => {
    const tracker = createBuiltinTracker();
    const canvas = fakeCanvas();
    const detach = tracker.attachMouse(canvas);
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 30, clientY: 40 }));
    const s = tracker.tick(0);
    expect(s.mouse[0]).toBeCloseTo(30); // x
    expect(s.mouse[1]).toBeCloseTo(60); // y flipped (100-40)
    expect(s.mouse[2]).toBeCloseTo(30); // clickX
    expect(s.mouse[3]).toBeCloseTo(60); // clickY

    detach();
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 5 }));
    const s2 = tracker.tick(16);
    expect(s2.mouse[2]).toBeCloseTo(30); // unchanged after detach
  });

  it('setResolution updates the reported resolution', () => {
    const tracker = createBuiltinTracker();
    tracker.setResolution(800, 600);
    const s = tracker.tick(0);
    expect(s.resolution).toEqual([800, 600]);
  });
});
