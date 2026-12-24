import { RAMP_STEPS, type SunKind } from './sun-kinds';

/**
 * WebGL2 renderer for the shared sun's flowing plasma and corona textures (`sun.ts`), using the exact same
 * 32-bit integer value-noise hash (`noise.ts`) and 5-stop heat ramp (`sun-kinds.ts`) so the output matches
 * the CPU path pixel-for-pixel while avoiding ~12ms periodic plasma spikes and ~180ms first-frame corona freezes.
 */

const VERT = `#version 300 es
in vec2 aAt;
out vec2 vUv;
void main() {
  vUv = vec2(aAt.x * 0.5 + 0.5, 0.5 - aAt.y * 0.5);
  gl_Position = vec4(aAt, 0.0, 1.0);
}`;

const NOISE_GLSL = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

float hash3(int x, int y, int z, int seed) {
  uint h = (uint(x) * 374761393u) ^ (uint(y) * 668265263u) ^ (uint(z) * 1440662683u) ^ uint(seed);
  h = (h ^ (h >> 13u)) * 1274126177u;
  return float(h ^ (h >> 16u)) / 4294967295.0;
}

float noise3(vec3 p, int seed) {
  ivec3 i = ivec3(floor(p));
  vec3 f = p - vec3(i);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float c000 = hash3(i.x,     i.y,     i.z,     seed);
  float c100 = hash3(i.x + 1, i.y,     i.z,     seed);
  float c010 = hash3(i.x,     i.y + 1, i.z,     seed);
  float c110 = hash3(i.x + 1, i.y + 1, i.z,     seed);
  float c001 = hash3(i.x,     i.y,     i.z + 1, seed);
  float c101 = hash3(i.x + 1, i.y,     i.z + 1, seed);
  float c011 = hash3(i.x,     i.y + 1, i.z + 1, seed);
  float c111 = hash3(i.x + 1, i.y + 1, i.z + 1, seed);
  return mix(
    mix(mix(c000, c100, u.x), mix(c010, c110, u.x), u.y),
    mix(mix(c001, c101, u.x), mix(c011, c111, u.x), u.y),
    u.z
  );
}

float fbm3(vec3 p, int seed) {
  float sum = 0.0;
  float amp = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 3; i++) {
    sum += amp * noise3(p, seed + i * 1013);
    norm += amp;
    amp *= 0.5;
    p *= 2.03;
  }
  return sum / norm;
}
`;

const PLASMA_FRAG = `${NOISE_GLSL}
uniform float uTime;
uniform int uSeed;
uniform float uGiant;
uniform float uGrain;
uniform float uChurn;
uniform float uSpots;
uniform vec3 uRamp[5];

vec3 heatRamp(float t) {
  float x = clamp(t, 0.0, 1.0);
  if (x <= ${RAMP_STEPS[1].toFixed(2)}) return mix(uRamp[0], uRamp[1], (x - ${RAMP_STEPS[0].toFixed(2)}) / ${(RAMP_STEPS[1] - RAMP_STEPS[0]).toFixed(2)});
  if (x <= ${RAMP_STEPS[2].toFixed(2)}) return mix(uRamp[1], uRamp[2], (x - ${RAMP_STEPS[1].toFixed(2)}) / ${(RAMP_STEPS[2] - RAMP_STEPS[1]).toFixed(2)});
  if (x <= ${RAMP_STEPS[3].toFixed(2)}) return mix(uRamp[2], uRamp[3], (x - ${RAMP_STEPS[2].toFixed(2)}) / ${(RAMP_STEPS[3] - RAMP_STEPS[2]).toFixed(2)});
  return mix(uRamp[3], uRamp[4], (x - ${RAMP_STEPS[3].toFixed(2)}) / ${(RAMP_STEPS[4] - RAMP_STEPS[3]).toFixed(2)});
}

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float rr = length(p);
  if (rr >= 1.0) {
    outColor = vec4(0.0);
    return;
  }
  float z = sqrt(1.0 - rr * rr);
  float t = uTime * 0.16 * uChurn;
  float g = uGrain;
  vec3 pg = vec3(p, z) * g;
  float qx = fbm3(vec3(pg.x * 1.9 + t, pg.y * 1.9, pg.z * 1.9), uSeed);
  float qy = fbm3(vec3(pg.x * 1.9, pg.y * 1.9 + t * 0.8, pg.z * 1.9 + 4.0), uSeed + 7);
  float f = fbm3(vec3(pg.x * 2.8 + qx * 2.6 + 1.7, pg.y * 2.8 + qy * 2.6 + 9.2, pg.z * 2.8 + t * 0.6), uSeed + 13);
  float spot = uSpots > 0.0
    ? uSpots * smoothstep(0.6 + 0.08 * (1.0 - uSpots), 0.7, fbm3(vec3(p.x * 3.4 - t * 0.25, p.y * 3.4, z * 3.4 + 7.0), uSeed + 21))
    : 0.0;
  float temp = (0.12 + 1.05 * pow(f, 1.4)) * (0.5 + 0.5 * sqrt(z)) * (1.0 - 0.62 * uGiant) * (1.0 - 0.5 * spot);
  float a = 1.0 - smoothstep(0.97, 1.0, rr);
  vec3 col = heatRamp(temp);
  outColor = vec4(col * a, a);
}`;

const CORONA_FRAG = `${NOISE_GLSL}
uniform int uSeed;
uniform float uReach;
uniform vec3 uNear;
uniform vec3 uFar;

void main() {
  vec2 p = (vUv * 2.0 - 1.0) * uReach;
  float rho = length(p);
  if (rho >= uReach || rho < 0.85) {
    outColor = vec4(0.0);
    return;
  }
  float theta = atan(p.y, p.x) + rho * 0.22;
  float c = cos(theta);
  float s = sin(theta);
  float broad = fbm3(vec3(c * 1.7 + 4.0, s * 1.7, rho * 0.18), uSeed + 5);
  float fine = fbm3(vec3(c * 4.6, s * 4.6 + 9.0, rho * 0.35), uSeed + 13);
  float ray = pow(smoothstep(0.3, 0.78, broad * 0.65 + fine * 0.35), 1.5);
  float falloff = exp(-(rho - 1.0) * 1.1);
  float glow = 0.16 * exp(-(rho - 1.0) * 1.9);
  float a = min(1.0, (ray * falloff * 0.9 + glow) * (1.0 - smoothstep(uReach * 0.7, uReach, rho)) * smoothstep(0.85, 1.05, rho));
  float t = min(1.0, (rho - 1.0) / 1.9);
  vec3 col = mix(uNear, uFar, t);
  outColor = vec4(col * a, a);
}`;

interface GlProg {
  program: WebGLProgram;
  loc: Map<string, WebGLUniformLocation | null>;
}

interface SunGl {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  plasma: GlProg;
  corona: GlProg;
}

let state: SunGl | null = null;
let unavailable = false;

function compile(gl: WebGL2RenderingContext, frag: string): GlProg | null {
  const mk = (type: number, src: string): WebGLShader | null => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    return s;
  };
  const vs = mk(gl.VERTEX_SHADER, VERT);
  const fs = mk(gl.FRAGMENT_SHADER, frag);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, 'aAt');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  return { program, loc: new Map() };
}

function spot(gl: WebGL2RenderingContext, p: GlProg, name: string): WebGLUniformLocation | null {
  let u = p.loc.get(name);
  if (u === undefined) {
    u = gl.getUniformLocation(p.program, name);
    p.loc.set(name, u);
  }
  return u;
}

function getSunGl(): SunGl | null {
  if (unavailable || typeof document === 'undefined') return null;
  if (state) return state;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 400;
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: true });
  if (!gl) {
    unavailable = true;
    return null;
  }
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  const plasma = compile(gl, PLASMA_FRAG);
  const corona = compile(gl, CORONA_FRAG);
  if (!plasma || !corona) {
    unavailable = true;
    return null;
  }
  canvas.addEventListener?.('webglcontextlost', (e) => {
    e.preventDefault();
    state = null;
  });
  state = { canvas, gl, plasma, corona };
  return state;
}

/** Paints the `size` × `size` sun plasma into `target` on WebGL2; returns false when WebGL2 is unavailable. */
export function renderSunPlasmaGl(target: HTMLCanvasElement, size: number, seed: number, time: number, giant: number, kind: SunKind): boolean {
  const s = getSunGl();
  if (!s) return false;
  const { gl, plasma, canvas } = s;
  if (canvas.width < size || canvas.height < size) {
    canvas.width = Math.max(canvas.width, size);
    canvas.height = Math.max(canvas.height, size);
  }
  gl.viewport(0, canvas.height - size, size, size);
  gl.useProgram(plasma.program);
  gl.uniform1f(spot(gl, plasma, 'uTime'), time);
  gl.uniform1i(spot(gl, plasma, 'uSeed'), seed | 0);
  gl.uniform1f(spot(gl, plasma, 'uGiant'), giant);
  gl.uniform1f(spot(gl, plasma, 'uGrain'), kind.grain);
  gl.uniform1f(spot(gl, plasma, 'uChurn'), kind.churn);
  gl.uniform1f(spot(gl, plasma, 'uSpots'), kind.spots);
  for (let i = 0; i < 5; i++) {
    const c = kind.ramp[i];
    gl.uniform3f(spot(gl, plasma, `uRamp[${i}]`), c[0] / 255, c[1] / 255, c[2] / 255);
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const ctx = target.getContext('2d')!;
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(canvas, 0, 0, size, size, 0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  return true;
}

/** Paints the `size` × `size` sun corona into `target` on WebGL2; returns false when WebGL2 is unavailable. */
export function renderSunCoronaGl(target: HTMLCanvasElement, size: number, reach: number, seed: number, kind: SunKind): boolean {
  const s = getSunGl();
  if (!s) return false;
  const { gl, corona, canvas } = s;
  if (canvas.width < size || canvas.height < size) {
    canvas.width = Math.max(canvas.width, size);
    canvas.height = Math.max(canvas.height, size);
  }
  gl.viewport(0, canvas.height - size, size, size);
  gl.useProgram(corona.program);
  gl.uniform1i(spot(gl, corona, 'uSeed'), seed | 0);
  gl.uniform1f(spot(gl, corona, 'uReach'), reach);
  const [near, far] = kind.corona;
  gl.uniform3f(spot(gl, corona, 'uNear'), near[0] / 255, near[1] / 255, near[2] / 255);
  gl.uniform3f(spot(gl, corona, 'uFar'), far[0] / 255, far[1] / 255, far[2] / 255);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const ctx = target.getContext('2d')!;
  ctx.globalCompositeOperation = 'copy';
  ctx.drawImage(canvas, 0, 0, size, size, 0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';
  return true;
}
