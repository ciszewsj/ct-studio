import type { Mat2h } from '../geometry/viewTransform';

const VERT = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }
`;

const IMAGE_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D uImage;
uniform highp sampler2D uLut;
uniform mat3 uScreenToPixel;
uniform float uCanvasHeight;
uniform ivec2 uImageSize;
uniform float uLow;
uniform float uHigh;
uniform bool uInvert;
uniform vec3 uBackground;
out vec4 outColor;
void main() {
  vec2 s = vec2(gl_FragCoord.x, uCanvasHeight - gl_FragCoord.y);
  vec2 p = (uScreenToPixel * vec3(s, 1.0)).xy;
  ivec2 t = ivec2(floor(p));
  if (t.x < 0 || t.y < 0 || t.x >= uImageSize.x || t.y >= uImageSize.y) { outColor = vec4(uBackground, 1.0); return; }
  float v = texelFetch(uImage, t, 0).r;
  float n = clamp((v - uLow) / max(uHigh - uLow, 1e-6), 0.0, 1.0);
  if (uInvert) n = 1.0 - n;
  int idx = int(floor(n * 255.0 + 0.5));
  outColor = vec4(texelFetch(uLut, ivec2(idx, 0), 0).rgb, 1.0);
}
`;

const LABEL_FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D uLabels;
uniform highp sampler2D uPalette;
uniform mat3 uScreenToPixel;
uniform float uCanvasHeight;
uniform ivec2 uImageSize;
uniform bool uOutline;
uniform float uThickness;
uniform float uOutlineAlpha;
out vec4 outColor;
uint labelAt(vec2 s) {
  vec2 p = (uScreenToPixel * vec3(s, 1.0)).xy;
  ivec2 t = ivec2(floor(p));
  if (t.x < 0 || t.y < 0 || t.x >= uImageSize.x || t.y >= uImageSize.y) return 0u;
  return texelFetch(uLabels, t, 0).r;
}
void main() {
  vec2 s = vec2(gl_FragCoord.x, uCanvasHeight - gl_FragCoord.y);
  uint l = labelAt(s);
  if (l == 0u) discard;
  vec4 c = texelFetch(uPalette, ivec2(int(l), 0), 0);
  if (c.a <= 0.0) discard;
  if (uOutline) {
    float d = uThickness;
    bool edge = labelAt(s + vec2(d, 0.0)) != l || labelAt(s - vec2(d, 0.0)) != l ||
                labelAt(s + vec2(0.0, d)) != l || labelAt(s - vec2(0.0, d)) != l;
    if (!edge) discard;
    c.a = uOutlineAlpha;
  }
  outColor = c;
}
`;

export interface LabelLayerDraw {
  key: string;
  /** New slice data (display order) to upload, or null if the stored texture is current. */
  data: Uint8Array | null;
  /** New 256×RGBA palette, or null if unchanged. */
  palette: Uint8Array | null;
  outline: boolean;
  /** Outline thickness in device pixels. */
  thickness: number;
  outlineAlpha: number;
}

export interface SliceDrawParams {
  canvasWidth: number;
  canvasHeight: number;
  /** Device px (y down) → display pixel coordinates. */
  screenToPixel: Mat2h;
  imageWidth: number;
  imageHeight: number;
  /** New image slice to upload, or null if unchanged. */
  imageData: Float32Array | null;
  low: number;
  high: number;
  invert: boolean;
  /** New colour map LUT, or null if unchanged. */
  lut: Uint8Array | null;
  layers: LabelLayerDraw[];
  background?: [number, number, number];
}

interface LayerTextures {
  labels: WebGLTexture;
  palette: WebGLTexture;
  w: number;
  h: number;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`Shader compile error: ${gl.getShaderInfoLog(sh)}`);
  return sh;
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`Program link error: ${gl.getProgramInfoLog(p)}`);
  return p;
}

function nearestTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

/** Row-major 2D homogeneous matrix → column-major array for uniformMatrix3fv. */
function toGl(m: Mat2h): Float32Array {
  return new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]);
}

/**
 * WebGL2 renderer for one viewport: an R32F image slice with window/LUT, plus any number of
 * R8UI label layers drawn with alpha blending (filled or outline).
 */
export class SliceRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly imageProg: WebGLProgram;
  private readonly labelProg: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly imageTex: WebGLTexture;
  private readonly lutTex: WebGLTexture;
  private imageW = 0;
  private imageH = 0;
  private readonly layers = new Map<string, LayerTextures>();
  private readonly uImage: Record<string, WebGLUniformLocation | null>;
  private readonly uLabel: Record<string, WebGLUniformLocation | null>;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('WebGL2 is not available in this browser. CT Studio needs WebGL2 (Chrome, Edge, Firefox or Safari 15+).');
    this.gl = gl;
    this.imageProg = program(gl, VERT, IMAGE_FRAG);
    this.labelProg = program(gl, VERT, LABEL_FRAG);
    this.vao = gl.createVertexArray()!;
    this.imageTex = nearestTexture(gl);
    this.lutTex = nearestTexture(gl);
    const lut = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) lut.set([i, i, i, 255], i * 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    const names = ['uImage', 'uLut', 'uScreenToPixel', 'uCanvasHeight', 'uImageSize', 'uLow', 'uHigh', 'uInvert', 'uBackground'];
    this.uImage = Object.fromEntries(names.map((n) => [n, gl.getUniformLocation(this.imageProg, n)]));
    const lnames = ['uLabels', 'uPalette', 'uScreenToPixel', 'uCanvasHeight', 'uImageSize', 'uOutline', 'uThickness', 'uOutlineAlpha'];
    this.uLabel = Object.fromEntries(lnames.map((n) => [n, gl.getUniformLocation(this.labelProg, n)]));
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  get isContextLost(): boolean {
    return this.gl.isContextLost();
  }

  draw(p: SliceDrawParams): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    if (this.canvas.width !== p.canvasWidth || this.canvas.height !== p.canvasHeight) {
      this.canvas.width = p.canvasWidth;
      this.canvas.height = p.canvasHeight;
    }
    gl.viewport(0, 0, p.canvasWidth, p.canvasHeight);
    gl.bindVertexArray(this.vao);
    const m = toGl(p.screenToPixel);

    // image
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    if (p.imageData) {
      if (p.imageWidth !== this.imageW || p.imageHeight !== this.imageH) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, p.imageWidth, p.imageHeight, 0, gl.RED, gl.FLOAT, p.imageData);
        this.imageW = p.imageWidth;
        this.imageH = p.imageHeight;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, p.imageWidth, p.imageHeight, gl.RED, gl.FLOAT, p.imageData);
      }
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    if (p.lut) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, p.lut);

    gl.disable(gl.BLEND);
    gl.useProgram(this.imageProg);
    const u = this.uImage;
    gl.uniform1i(u.uImage, 0);
    gl.uniform1i(u.uLut, 1);
    gl.uniformMatrix3fv(u.uScreenToPixel, false, m);
    gl.uniform1f(u.uCanvasHeight, p.canvasHeight);
    gl.uniform2i(u.uImageSize, this.imageW, this.imageH);
    gl.uniform1f(u.uLow, p.low);
    gl.uniform1f(u.uHigh, p.high);
    gl.uniform1i(u.uInvert, p.invert ? 1 : 0);
    const bg = p.background ?? [0.02, 0.02, 0.03];
    gl.uniform3f(u.uBackground, bg[0], bg[1], bg[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // label layers
    const seen = new Set<string>();
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.labelProg);
    const ul = this.uLabel;
    gl.uniform1i(ul.uLabels, 2);
    gl.uniform1i(ul.uPalette, 3);
    gl.uniformMatrix3fv(ul.uScreenToPixel, false, m);
    gl.uniform1f(ul.uCanvasHeight, p.canvasHeight);
    for (const layer of p.layers) {
      seen.add(layer.key);
      let t = this.layers.get(layer.key);
      if (!t) {
        const palette = nearestTexture(gl);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(1024));
        t = { labels: nearestTexture(gl), palette, w: 0, h: 0 };
        this.layers.set(layer.key, t);
      }
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, t.labels);
      if (layer.data) {
        if (t.w !== p.imageWidth || t.h !== p.imageHeight) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, p.imageWidth, p.imageHeight, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, layer.data);
          t.w = p.imageWidth;
          t.h = p.imageHeight;
        } else {
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, p.imageWidth, p.imageHeight, gl.RED_INTEGER, gl.UNSIGNED_BYTE, layer.data);
        }
      }
      if (t.w !== p.imageWidth || t.h !== p.imageHeight) continue; // no data for this geometry yet
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, t.palette);
      if (layer.palette) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, layer.palette);
      gl.uniform2i(ul.uImageSize, t.w, t.h);
      gl.uniform1i(ul.uOutline, layer.outline ? 1 : 0);
      gl.uniform1f(ul.uThickness, Math.max(1, layer.thickness));
      gl.uniform1f(ul.uOutlineAlpha, layer.outlineAlpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    for (const [key, t] of this.layers) {
      if (!seen.has(key)) {
        gl.deleteTexture(t.labels);
        gl.deleteTexture(t.palette);
        this.layers.delete(key);
      }
    }
    gl.bindVertexArray(null);
  }

  /** Forget uploaded textures (forces re-upload on the next draw). */
  invalidate(): void {
    this.imageW = 0;
    this.imageH = 0;
    for (const t of this.layers.values()) {
      t.w = 0;
      t.h = 0;
    }
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.layers.values()) {
      gl.deleteTexture(t.labels);
      gl.deleteTexture(t.palette);
    }
    this.layers.clear();
    gl.deleteTexture(this.imageTex);
    gl.deleteTexture(this.lutTex);
    gl.deleteProgram(this.imageProg);
    gl.deleteProgram(this.labelProg);
    gl.deleteVertexArray(this.vao);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
