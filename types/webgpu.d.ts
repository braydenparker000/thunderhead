// Ambient WebGPU type declarations for `tsc` across `frontend/lab/engine/` and `frontend/photos/`
// (tsconfig.json uses `"types": []`, so browser WebGPU types live here without adding a runtime dependency).

declare const GPUBufferUsage: {
  readonly MAP_READ: number;
  readonly MAP_WRITE: number;
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly INDEX: number;
  readonly VERTEX: number;
  readonly UNIFORM: number;
  readonly STORAGE: number;
  readonly INDIRECT: number;
  readonly QUERY_RESOLVE: number;
};

declare const GPUTextureUsage: {
  readonly COPY_SRC: number;
  readonly COPY_DST: number;
  readonly TEXTURE_BINDING: number;
  readonly STORAGE_BINDING: number;
  readonly RENDER_ATTACHMENT: number;
};

declare const GPUMapMode: {
  readonly READ: number;
  readonly WRITE: number;
};

type GPUFeatureName = string;
type GPUErrorFilter = 'validation' | 'out-of-memory' | 'internal';

interface GPUSupportedLimits {
  readonly maxTextureDimension1D: number;
  readonly maxTextureDimension2D: number;
  readonly maxTextureDimension3D: number;
  readonly maxTextureArrayLayers: number;
  readonly maxBindGroups: number;
  readonly maxBindingsPerBindGroup: number;
  readonly maxStorageBuffersPerShaderStage: number;
  readonly maxStorageTexturesPerShaderStage: number;
  readonly maxUniformBufferBindingSize: number;
  readonly maxStorageBufferBindingSize: number;
  readonly maxBufferSize: number;
  readonly maxComputeWorkgroupStorageSize: number;
  readonly maxComputeInvocationsPerWorkgroup: number;
  readonly maxComputeWorkgroupSizeX: number;
  readonly maxComputeWorkgroupSizeY: number;
  readonly maxComputeWorkgroupSizeZ: number;
  readonly maxComputeWorkgroupsPerDimension: number;
  readonly [k: string]: number;
}

interface GPUBuffer {
  readonly size: number;
  readonly usage: number;
  readonly mapState?: string;
  mapAsync(mode: number, offset?: number, size?: number): Promise<void>;
  getMappedRange(offset?: number, size?: number): ArrayBuffer;
  unmap(): void;
  destroy(): void;
}

interface GPUTextureView {
  label?: string;
}

interface GPUTextureDescriptor {
  size: number[] | { width: number; height?: number; depthOrArrayLayers?: number };
  format: string;
  usage: number;
  dimension?: '1d' | '2d' | '3d';
  mipLevelCount?: number;
  sampleCount?: number;
  label?: string;
}

interface GPUTexture {
  readonly width: number;
  readonly height: number;
  readonly depthOrArrayLayers: number;
  readonly format: string;
  readonly usage: number;
  createView(desc?: Record<string, any>): GPUTextureView;
  destroy(): void;
}

interface GPUSampler {
  label?: string;
}

type GPUBindingResource =
  | GPUSampler
  | GPUTextureView
  | { buffer: GPUBuffer; offset?: number; size?: number };

interface GPUBindGroupEntry {
  binding: number;
  resource: GPUBindingResource;
}

interface GPUBindGroup {
  label?: string;
}

interface GPUShaderModule {
  getCompilationInfo?(): Promise<{ messages: Array<{ type: string; message: string; lineNum: number; linePos: number }> }>;
}

interface GPUComputePipeline {
  getBindGroupLayout(index: number): any;
}

interface GPURenderPipeline {
  getBindGroupLayout(index: number): any;
}

interface GPUComputePassEncoder {
  setPipeline(pipeline: GPUComputePipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup | null, dynamicOffsets?: number[]): void;
  dispatchWorkgroups(x: number, y?: number, z?: number): void;
  end(): void;
}

interface GPURenderPassEncoder {
  setPipeline(pipeline: GPURenderPipeline): void;
  setBindGroup(index: number, bindGroup: GPUBindGroup | null, dynamicOffsets?: number[]): void;
  draw(vertexCount: number, instanceCount?: number, firstVertex?: number, firstInstance?: number): void;
  end(): void;
}

interface GPUCommandBuffer {
  label?: string;
}

interface GPUCommandEncoder {
  beginComputePass(desc?: Record<string, any>): GPUComputePassEncoder;
  beginRenderPass(desc: Record<string, any>): GPURenderPassEncoder;
  copyBufferToBuffer(src: GPUBuffer, srcOff: number, dst: GPUBuffer, dstOff: number, size: number): void;
  copyBufferToTexture(src: Record<string, any>, dst: Record<string, any>, copySize: number[] | Record<string, number>): void;
  copyTextureToBuffer(src: Record<string, any>, dst: Record<string, any>, copySize: number[] | Record<string, number>): void;
  copyTextureToTexture(src: Record<string, any>, dst: Record<string, any>, copySize: number[] | Record<string, number>): void;
  clearBuffer(buffer: GPUBuffer, offset?: number, size?: number): void;
  finish(desc?: Record<string, any>): GPUCommandBuffer;
}

interface GPUQueue {
  submit(buffers: GPUCommandBuffer[]): void;
  writeBuffer(buffer: GPUBuffer, bufferOffset: number, data: ArrayBufferLike | ArrayBufferView, dataOffset?: number, size?: number): void;
  writeTexture(dst: Record<string, any>, data: ArrayBufferLike | ArrayBufferView, dataLayout: Record<string, any>, size: number[] | Record<string, number>): void;
  copyExternalImageToTexture(src: Record<string, any>, dst: Record<string, any>, copySize: number[] | Record<string, number>): void;
  onSubmittedWorkDone(): Promise<void>;
}

interface GPUError {
  readonly message: string;
}

declare class GPUOutOfMemoryError implements GPUError {
  readonly message: string;
}

interface GPUUncapturedErrorEvent extends Event {
  readonly error: GPUError;
}

interface GPUDeviceLostInfo {
  readonly reason: 'unknown' | 'destroyed' | string;
  readonly message: string;
}

interface GPUDevice extends EventTarget {
  readonly features: ReadonlySet<string>;
  readonly limits: GPUSupportedLimits;
  readonly queue: GPUQueue;
  readonly lost: Promise<GPUDeviceLostInfo>;
  createBuffer(desc: { size: number; usage: number; mappedAtCreation?: boolean; label?: string }): GPUBuffer;
  createTexture(desc: GPUTextureDescriptor): GPUTexture;
  createSampler(desc?: Record<string, any>): GPUSampler;
  createShaderModule(desc: { code: string; label?: string }): GPUShaderModule;
  createBindGroupLayout(desc: Record<string, any>): any;
  createPipelineLayout(desc: Record<string, any>): any;
  createBindGroup(desc: { layout: any; entries: GPUBindGroupEntry[]; label?: string }): GPUBindGroup;
  createComputePipeline(desc: Record<string, any>): GPUComputePipeline;
  createComputePipelineAsync(desc: Record<string, any>): Promise<GPUComputePipeline>;
  createRenderPipeline(desc: Record<string, any>): GPURenderPipeline;
  createRenderPipelineAsync(desc: Record<string, any>): Promise<GPURenderPipeline>;
  createCommandEncoder(desc?: Record<string, any>): GPUCommandEncoder;
  pushErrorScope(filter: GPUErrorFilter): void;
  popErrorScope(): Promise<GPUError | null>;
  destroy(): void;
}

interface GPUAdapter {
  readonly features: ReadonlySet<string>;
  readonly limits: GPUSupportedLimits;
  readonly info?: { vendor?: string; architecture?: string; device?: string; description?: string };
  readonly isFallbackAdapter?: boolean;
  requestDevice(desc?: { requiredFeatures?: GPUFeatureName[]; requiredLimits?: Record<string, number> }): Promise<GPUDevice>;
}

interface GPU {
  requestAdapter(options?: { powerPreference?: 'low-power' | 'high-performance'; forceFallbackAdapter?: boolean }): Promise<GPUAdapter | null>;
  getPreferredCanvasFormat(): string;
}

interface GPUCanvasContext {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  configure(config: Record<string, any>): void;
  unconfigure(): void;
  getCurrentTexture(): GPUTexture;
}

interface Navigator {
  readonly gpu?: GPU;
}

interface WorkerNavigator {
  readonly gpu?: GPU;
}

interface HTMLCanvasElement {
  getContext(contextId: 'webgpu'): GPUCanvasContext | null;
}

interface OffscreenCanvas {
  getContext(contextId: 'webgpu'): GPUCanvasContext | null;
}
