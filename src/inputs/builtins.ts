import type { FrameState } from '../core/Renderer';

export interface BuiltinTracker {
  /** Call once per frame with the high-res timestamp from requestAnimationFrame. */
  tick(timestamp: number): FrameState;
  /** Attach mouse tracking to a canvas element. Returns a cleanup function. */
  attachMouse(canvas: HTMLCanvasElement): () => void;
  /** Update resolution when canvas size changes. */
  setResolution(w: number, h: number): void;
  reset(): void;
}

export function createBuiltinTracker(): BuiltinTracker {
  let startTime = -1;
  let lastTime = -1;
  let frame = 0;
  let resolution: [number, number] = [1, 1];
  let mouse: [number, number, number, number] = [0, 0, 0, 0];
  let prevMouse: [number, number] = [0, 0];

  return {
    tick(timestamp: number): FrameState {
      if (startTime < 0) {
        startTime = timestamp;
        lastTime = timestamp;
      }
      const time = (timestamp - startTime) / 1000;
      const timeDelta = (timestamp - lastTime) / 1000;
      lastTime = timestamp;
      const state: FrameState = { time, timeDelta, frame, resolution, mouse, mousePrev: prevMouse };
      prevMouse = [mouse[0], mouse[1]];
      frame++;
      return state;
    },

    attachMouse(canvas: HTMLCanvasElement): () => void {
      const onMove = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) * (canvas.width / rect.width);
        const y = canvas.height - (e.clientY - rect.top) * (canvas.height / rect.height);
        mouse = [x, y, mouse[2], mouse[3]];
      };
      const onClick = (e: MouseEvent) => {
        const rect = canvas.getBoundingClientRect();
        const x = (e.clientX - rect.left) * (canvas.width / rect.width);
        const y = canvas.height - (e.clientY - rect.top) * (canvas.height / rect.height);
        mouse = [x, y, x, y];
      };
      canvas.addEventListener('mousemove', onMove);
      canvas.addEventListener('click', onClick);
      return () => {
        canvas.removeEventListener('mousemove', onMove);
        canvas.removeEventListener('click', onClick);
      };
    },

    setResolution(w: number, h: number): void {
      resolution = [w, h];
    },

    reset(): void {
      startTime = -1;
      lastTime = -1;
      frame = 0;
      prevMouse = [0, 0];
    },
  };
}
