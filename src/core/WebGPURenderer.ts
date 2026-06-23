import type { Renderer, RendererCapabilities, FrameState } from './Renderer';
import type { ShaderExample, UniformSchema, UniformValue } from './ShaderExample';
import { ShaderCompileError, parseWGSLLog } from './ShaderCompileError';

const BUILTIN_FLOATS = 12; // 48 bytes
const SLOT_FLOATS = 4;     // each user uniform = 4 floats = 16 bytes

export class WebGPURenderer implements Renderer {
  private device!: GPUDevice;
  private context!: GPUCanvasContext;
  private format!: GPUTextureFormat;
  private pipeline: GPURenderPipeline | null = null;
  private computePipeline: GPUComputePipeline | null = null;
  private uniformBuffer!: GPUBuffer;
  private uniformData!: Float32Array;
  private bindGroup: GPUBindGroup | null = null;
  private uniformSchema: UniformSchema[] = [];
  private uniformSlots = new Map<string, number>();
  private computeStorageBuffer: GPUBuffer | null = null;
  private computeBindGroup: GPUBindGroup | null = null;
  private numParticles = 0;
  private renderVertexCount = 3;
  private renderInstanceCount = 1;

  readonly capabilities: RendererCapabilities = {
    supportsCompute: true,
    apiTarget: 'webgpu',
  };

  async init(canvas: HTMLCanvasElement): Promise<void> {
    if (!navigator.gpu) throw new Error('WebGPU is not supported in this browser.');
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No WebGPU adapter found.');
    this.device = await adapter.requestDevice();
    this.format = navigator.gpu.getPreferredCanvasFormat();

    const ctx = canvas.getContext('webgpu');
    if (!ctx) throw new Error('Failed to get WebGPU canvas context.');
    this.context = ctx;
    ctx.configure({ device: this.device, format: this.format, alphaMode: 'opaque' });
  }

  async compile(example: ShaderExample): Promise<void> {
    this.destroyPipelines();
    this.uniformSchema = example.uniforms;
    this.uniformSlots.clear();
    example.uniforms.forEach((u, i) => this.uniformSlots.set(u.name, i));

    const totalFloats = BUILTIN_FLOATS + example.uniforms.length * SLOT_FLOATS;
    const byteSize = Math.max(totalFloats * 4, 64);

    this.uniformBuffer = this.device.createBuffer({
      size: byteSize,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    this.uniformData = new Float32Array(totalFloats);

    for (const schema of example.uniforms) {
      this.setUniform(schema.name, schema.default);
    }

    const computePass = example.passes.find(p => p.isCompute);
    if (computePass && example.sources.webgpu?.compute) {
      await this.buildComputePipeline(example, computePass.id);
    }

    if (example.sources.webgpu?.render) {
      await this.buildRenderPipeline(example);
    }
  }

  private async buildRenderPipeline(example: ShaderExample): Promise<void> {
    const { device, format } = this;
    const passId = example.passes.find(p => !p.isCompute)?.id ?? 'render';
    const src = example.sources.webgpu!.render!;

    let module: GPUShaderModule;
    try {
      module = device.createShaderModule({ code: src });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(m => m.type === 'error');
      if (errors.length) {
        throw new ShaderCompileError(
          errors.map(e => ({ passId, line: e.lineNum ?? null, message: e.message }))
        );
      }
    } catch (err) {
      if (err instanceof ShaderCompileError) throw err;
      throw new ShaderCompileError([{ passId, line: null, message: String(err) }]);
    }

    const bindGroupLayout = device.createBindGroupLayout({
      entries: [
        {
          binding: 0,
          visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
          buffer: { type: 'uniform' },
        },
        ...(this.computeStorageBuffer
          ? [{
              binding: 1,
              visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
              buffer: { type: 'read-only-storage' as const },
            }]
          : []),
      ],
    });

    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] }),
      vertex: { module, entryPoint: 'vs_main' },
      fragment: { module, entryPoint: 'fs_main', targets: [{ format }] },
      primitive: { topology: 'triangle-list' },
    });

    this.bindGroup = device.createBindGroup({
      layout: bindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.uniformBuffer } },
        ...(this.computeStorageBuffer
          ? [{ binding: 1, resource: { buffer: this.computeStorageBuffer } }]
          : []),
      ],
    });

    if (!this.computeStorageBuffer) {
      this.renderVertexCount = 3;
      this.renderInstanceCount = 1;
    }
  }

  private async buildComputePipeline(example: ShaderExample, passId: string): Promise<void> {
    const { device } = this;
    const src = example.sources.webgpu!.compute!;
    const numParticles = 1024;
    this.numParticles = numParticles;
    this.renderVertexCount = 6;
    this.renderInstanceCount = numParticles;

    let module: GPUShaderModule;
    try {
      module = device.createShaderModule({ code: src });
      const info = await module.getCompilationInfo();
      const errors = info.messages.filter(m => m.type === 'error');
      if (errors.length) {
        throw new ShaderCompileError(
          errors.map(e => ({ passId, line: e.lineNum ?? null, message: e.message }))
        );
      }
    } catch (err) {
      if (err instanceof ShaderCompileError) throw err;
      throw new ShaderCompileError([{ passId, line: null, message: String(err) }]);
    }

    const particleData = new Float32Array(numParticles * 4);
    for (let i = 0; i < numParticles; i++) {
      particleData[i * 4 + 0] = (Math.random() * 2 - 1) * 0.9;
      particleData[i * 4 + 1] = (Math.random() * 2 - 1) * 0.9;
      particleData[i * 4 + 2] = (Math.random() - 0.5) * 0.01;
      particleData[i * 4 + 3] = (Math.random() - 0.5) * 0.01;
    }

    this.computeStorageBuffer = device.createBuffer({
      size: particleData.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      mappedAtCreation: true,
    });
    new Float32Array(this.computeStorageBuffer.getMappedRange()).set(particleData);
    this.computeStorageBuffer.unmap();

    const computeBindGroupLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
      ],
    });

    this.computePipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [computeBindGroupLayout] }),
      compute: { module, entryPoint: 'cs_main' },
    });

    this.computeBindGroup = device.createBindGroup({
      layout: computeBindGroupLayout,
      entries: [
        { binding: 0, resource: { buffer: this.computeStorageBuffer } },
        { binding: 1, resource: { buffer: this.uniformBuffer } },
      ],
    });
  }

  setUniform(name: string, value: UniformValue): void {
    const slot = this.uniformSlots.get(name);
    if (slot === undefined) return;

    const offset = BUILTIN_FLOATS + slot * SLOT_FLOATS;
    const data = this.uniformData;

    if (typeof value === 'boolean') {
      data[offset] = value ? 1 : 0;
    } else if (typeof value === 'number') {
      data[offset] = value;
    } else {
      for (let i = 0; i < value.length; i++) {
        data[offset + i] = value[i]!;
      }
    }
  }

  setTexture(_channel: number, _source: TexImageSource): void {
    throw new Error('[WebGPURenderer] setTexture not yet implemented');
  }

  render(state: FrameState): void {
    if (!this.pipeline) return;
    if (!this.bindGroup) return;

    const data = this.uniformData;
    data[0] = state.time;
    data[1] = state.timeDelta;
    data[2] = state.frame;
    data[3] = 0;
    data[4] = state.resolution[0];
    data[5] = state.resolution[1];
    data[6] = 0;
    data[7] = 0;
    data[8]  = state.mouse[0];
    data[9]  = state.mouse[1];
    data[10] = state.mouse[2];
    data[11] = state.mouse[3];

    this.device.queue.writeBuffer(this.uniformBuffer, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);

    const encoder = this.device.createCommandEncoder();

    if (this.computePipeline && this.computeBindGroup) {
      const cp = encoder.beginComputePass();
      cp.setPipeline(this.computePipeline);
      cp.setBindGroup(0, this.computeBindGroup);
      cp.dispatchWorkgroups(Math.ceil(this.numParticles / 64));
      cp.end();
    }

    const view = this.context.getCurrentTexture().createView();
    const rp = encoder.beginRenderPass({
      colorAttachments: [{
        view,
        clearValue: { r: 0, g: 0, b: 0, a: 1 },
        loadOp: 'clear',
        storeOp: 'store',
      }],
    });
    rp.setPipeline(this.pipeline);
    rp.setBindGroup(0, this.bindGroup);
    rp.draw(this.renderVertexCount, this.renderInstanceCount);
    rp.end();

    this.device.queue.submit([encoder.finish()]);
  }

  async readback(passId: string): Promise<ArrayBuffer> {
    if (!this.computeStorageBuffer) {
      return Promise.reject(new Error(`No compute storage buffer for pass "${passId}"`));
    }
    const { device, computeStorageBuffer } = this;
    const size = computeStorageBuffer.size;
    const staging = device.createBuffer({
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(computeStorageBuffer, 0, staging, 0, size);
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const result = staging.getMappedRange().slice(0);
    staging.unmap();
    staging.destroy();
    return result;
  }

  dispose(): void {
    this.destroyPipelines();
    this.uniformBuffer?.destroy();
  }

  private destroyPipelines(): void {
    this.pipeline = null;
    this.computePipeline = null;
    this.bindGroup = null;
    this.computeBindGroup = null;
    this.computeStorageBuffer?.destroy();
    this.computeStorageBuffer = null;
    this.renderVertexCount = 3;
    this.renderInstanceCount = 1;
  }
}
