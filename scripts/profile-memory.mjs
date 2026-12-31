// Injected only into the local profiler, before Three creates its context.
// Estimate storage requested by WebGL, excluding driver padding, swapchain,
// render surface compression, staging copies and program binaries.
export function trackAllocations() {
  const proto = WebGL2RenderingContext.prototype;
  const buffers = new Map(), textures = new Map(), targets = new Map();
  const wrap = (name, track) => {
    const original = proto[name];
    proto[name] = function (...args) {
      const result = original.apply(this, args);
      track(this, ...args);
      return result;
    };
  };
  const bpp = (gl, format) => {
    if ([gl.R8, gl.RED, gl.ALPHA, gl.STENCIL_INDEX8].includes(format)) return 1;
    if ([gl.RG8, gl.R16F, gl.DEPTH_COMPONENT16].includes(format)) return 2;
    if ([gl.RGBA16F, gl.RG32F, gl.DEPTH32F_STENCIL8].includes(format)) return 8;
    return format === gl.RGBA32F ? 16 : 4;
  };
  wrap('bufferData', (gl, target, source, _usage, offset = 0, length = 0) => {
    const buffer = gl.getParameter(target === gl.ARRAY_BUFFER ? gl.ARRAY_BUFFER_BINDING : gl.ELEMENT_ARRAY_BUFFER_BINDING);
    buffers.set(buffer, typeof source === 'number' ? source : length ? length * source.BYTES_PER_ELEMENT : source.byteLength - offset * (source.BYTES_PER_ELEMENT || 1));
  });
  function storage(gl, target, levels, format, w, h, depth = 1) {
    const binding = target === gl.TEXTURE_2D ? gl.TEXTURE_BINDING_2D
      : target === gl.TEXTURE_2D_ARRAY ? gl.TEXTURE_BINDING_2D_ARRAY
      : target === gl.TEXTURE_3D ? gl.TEXTURE_BINDING_3D : gl.TEXTURE_BINDING_CUBE_MAP;
    let bytes = 0;
    for (let i = 0; i < levels; i++) {
      bytes += w * h * depth * bpp(gl, format);
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      if (target === gl.TEXTURE_3D) depth = Math.max(1, depth >> 1);
    }
    textures.set(gl.getParameter(binding), bytes * (binding === gl.TEXTURE_BINDING_CUBE_MAP ? 6 : 1));
  }
  wrap('texStorage2D', storage);
  wrap('texStorage3D', storage);
  wrap('texImage2D', (gl, target, level, format, w, h, ...rest) => {
    if (level) return;
    if (rest.length === 1) ({ width: w, height: h } = rest[0]);
    storage(gl, target, 1, format, w, h);
  });
  function renderbuffer(gl, _target, samples, format, w, h) {
    targets.set(gl.getParameter(gl.RENDERBUFFER_BINDING), w * h * Math.max(1, samples) * bpp(gl, format));
  }
  wrap('renderbufferStorage', (gl, target, ...args) => renderbuffer(gl, target, 1, ...args));
  wrap('renderbufferStorageMultisample', renderbuffer);
  wrap('deleteBuffer', (_, obj) => buffers.delete(obj));
  wrap('deleteTexture', (_, obj) => textures.delete(obj));
  wrap('deleteRenderbuffer', (_, obj) => targets.delete(obj));
  const sum = map => [...map.values()].reduce((a, b) => a + b, 0);
  window.__graphicsMemory = () => ({
    buffers: buffers.size, bufferBytes: sum(buffers), textureBytes: sum(textures),
    renderbufferBytes: sum(targets), estimatedBytes: sum(buffers) + sum(textures) + sum(targets),
    jsHeapBytes: performance.memory?.usedJSHeapSize ?? null,
    caveat: 'Estimated live WebGL buffers, textures and renderbuffers only. Not total GPU or process memory.'
  });
}
