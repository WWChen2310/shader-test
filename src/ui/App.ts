import type { Renderer } from '../core/Renderer';
import type { ShaderExample } from '../core/ShaderExample';
import { WebGL2Renderer } from '../core/WebGL2Renderer';
import { WebGPURenderer } from '../core/WebGPURenderer';
import { ShaderCompileError } from '../core/ShaderCompileError';
import { loadRegistry } from '../core/registry';
import { createBuiltinTracker } from '../inputs/builtins';
import { buildControls } from './controls';

export async function startApp(root: HTMLElement): Promise<void> {
  root.innerHTML = `
    <div id="toolbar">
      <label>Example:</label>
      <select id="example-select"></select>
      <label>API:</label>
      <select id="api-select">
        <option value="webgl2">WebGL2</option>
        <option value="webgpu">WebGPU</option>
      </select>
      <span id="fps"></span>
    </div>
    <div id="canvas-wrap">
      <canvas id="main-canvas"></canvas>
      <div id="error-console"></div>
    </div>
    <div id="controls-wrap"></div>
  `;

  const exampleSelect = root.querySelector<HTMLSelectElement>('#example-select')!;
  const apiSelect = root.querySelector<HTMLSelectElement>('#api-select')!;
  const canvas = root.querySelector<HTMLCanvasElement>('#main-canvas')!;
  const errorConsole = root.querySelector<HTMLDivElement>('#error-console')!;
  const fpsEl = root.querySelector<HTMLSpanElement>('#fps')!;
  const controlsWrap = root.querySelector<HTMLDivElement>('#controls-wrap')!;

  const examples = await loadRegistry();
  examples.forEach(ex => {
    const opt = document.createElement('option');
    opt.value = ex.id;
    opt.textContent = `${ex.id} — ${ex.title}`;
    exampleSelect.appendChild(opt);
  });

  let renderer: Renderer | null = null;
  let currentExample: ShaderExample | null = null;
  let rafId = 0;
  let destroyControls = () => {};

  const tracker = createBuiltinTracker();
  const cleanupMouse = tracker.attachMouse(canvas);

  const ro = new ResizeObserver(entries => {
    const entry = entries[0];
    if (!entry) return;
    const { width, height } = entry.contentRect;
    canvas.width = Math.round(width * devicePixelRatio);
    canvas.height = Math.round(height * devicePixelRatio);
    tracker.setResolution(canvas.width, canvas.height);
  });
  ro.observe(canvas.parentElement!);

  function showError(msg: string): void {
    errorConsole.textContent = msg;
    errorConsole.classList.add('visible');
  }

  function clearError(): void {
    errorConsole.textContent = '';
    errorConsole.classList.remove('visible');
  }

  async function loadExample(example: ShaderExample, apiTarget: 'webgl2' | 'webgpu'): Promise<void> {
    cancelAnimationFrame(rafId);
    clearError();
    destroyControls();
    controlsWrap.innerHTML = '';

    if (!example.supports.includes(apiTarget)) {
      showError(`Example "${example.id}" does not support ${apiTarget.toUpperCase()}.\nSupported: ${example.supports.join(', ')}`);
      return;
    }

    if (renderer) {
      renderer.dispose();
      renderer = null;
    }

    try {
      if (apiTarget === 'webgpu') {
        const r = new WebGPURenderer();
        await r.init(canvas);
        renderer = r;
      } else {
        const r = new WebGL2Renderer();
        await r.init(canvas);
        renderer = r;
      }
    } catch (err) {
      showError(`Failed to initialize ${apiTarget.toUpperCase()} renderer:\n${err}`);
      return;
    }

    try {
      await renderer.compile(example);
    } catch (err) {
      if (err instanceof ShaderCompileError) {
        showError(`Shader compile error:\n${err.message}`);
      } else {
        showError(`Unexpected error during compile:\n${err}`);
      }
      return;
    }

    currentExample = example;
    tracker.reset();

    for (const schema of example.uniforms) {
      renderer.setUniform(schema.name, schema.default);
    }

    if (example.textures?.length) {
      const r = renderer;
      if (!r) return;
      await Promise.all(
        example.textures.map(t => loadImage(t.url).then(img => r.setTexture(t.channel, img)))
      );
    }

    destroyControls = buildControls(controlsWrap, example.uniforms, (name, value) => {
      renderer?.setUniform(name, value);
    });

    let frameCount = 0;
    let lastFpsTime = performance.now();

    function loop(ts: number): void {
      const state = tracker.tick(ts);
      renderer!.render(state);

      frameCount++;
      const now = performance.now();
      if (now - lastFpsTime >= 500) {
        fpsEl.textContent = `${Math.round(frameCount / ((now - lastFpsTime) / 1000))} fps`;
        frameCount = 0;
        lastFpsTime = now;
      }

      rafId = requestAnimationFrame(loop);
    }
    rafId = requestAnimationFrame(loop);
  }

  exampleSelect.addEventListener('change', () => {
    const ex = examples.find(e => e.id === exampleSelect.value);
    if (ex) loadExample(ex, apiSelect.value as 'webgl2' | 'webgpu');
  });

  apiSelect.addEventListener('change', () => {
    if (currentExample) {
      loadExample(currentExample, apiSelect.value as 'webgl2' | 'webgpu');
    }
  });

  if (examples[0]) {
    loadExample(examples[0], 'webgl2');
  }

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    cleanupMouse();
    ro.disconnect();
    renderer?.dispose();
  });
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load texture: ${url}`));
    img.crossOrigin = 'anonymous';
    img.src = url;
  });
}
