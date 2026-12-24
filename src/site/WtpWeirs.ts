import * as THREE from 'three';
import type { SkyUniforms } from '../water/WaterMaterial';

/**
 * Water pouring through V-notch weirs (90 deg): the settler launders (SED-C-02) and the filter inlet weirs (FIL-C-02).
 *
 * A notch passes Q = 1.38 h^2.5 m3/s (h = head over the notch bottom, m). The water leaves the notch as a V-shaped sheet
 * (the notch filled from its bottom to the drawn-down surface), springs out at about 0.7 sqrt(2 g h), falls on a parabola,
 * thins as it speeds up (continuity) and rounds into a jet, then lands with a patch of white water and bubbles.
 *
 * Every notch is one jet: a ring of points (the V section morphing to a round one) at rows down the fall. The fall itself
 * is worked out in the vertex shader from the notch head (uHeadK scales the design head with the flow) and the level of the
 * water it falls into (uBottom), so a filter's jets follow its rising level without rebuilding anything.
 */
export interface Notch {
  /** notch bottom (apex) on the weir plate */
  x: number;
  y: number;
  z: number;
  /** horizontal direction the water leaves in (unit) */
  nx: number;
  nz: number;
  /** design head over the notch bottom (m) */
  h: number;
}

/** Head (m) over a 90 deg V-notch passing q m3/s. */
export function vNotchHead(q: number): number {
  return Math.pow(Math.max(0, q) / 1.38, 0.4);
}

const VERT = /* glsl */ `
#include <fog_pars_vertex>
attribute vec3 aDir;   // n.x, n.z, design head
attribute vec4 aShape; // V section (x across, y up from the notch bottom, in heads) | round section (centred, in heads)
attribute float aS;    // 0..1 down the fall; < 0: the landing foam (aShape.xy = disc point)
uniform float uBottom, uHeadK;
varying vec3 vW;
varying vec2 vUv;
varying float vFoam;
varying float vDrop;
void main() {
  float h = max(0.0005, aDir.z * uHeadK);
  vec3 n = vec3(aDir.x, 0.0, aDir.y);
  vec3 t = vec3(-n.z, 0.0, n.x);
  float u0 = 0.7 * sqrt(2.0 * 9.81 * h);
  float yc = position.y + 0.45 * h; // centre of the section at the notch
  float D = max(0.004, yc - uBottom);
  vec3 p;
  if (aS < 0.0) {
    float tl = sqrt(2.0 * D / 9.81);
    float R = 1.6 * h + 0.12 * D;
    vec3 c = position + n * (u0 * tl * 1.08);
    p = vec3(c.x, uBottom + 0.006, c.z) + (t * aShape.x + n * aShape.y * 1.25) * R;
    vFoam = 1.0;
    vUv = aShape.xy;
    vDrop = D;
  } else {
    float d = D * aS;
    float tt = sqrt(2.0 * d / 9.81);
    float vy = 9.81 * tt;
    float V = sqrt(u0 * u0 + vy * vy);
    float k = sqrt(u0 / V) * (1.0 - 0.12 * aS); // thinner as it speeds up
    float m = smoothstep(0.0, 3.0 * h, d);
    vec2 sh = mix(aShape.xy - vec2(0.0, 0.45), aShape.zw, m) * h * k;
    vec3 B = normalize(n * vy + vec3(0.0, u0, 0.0));
    p = vec3(position.x, yc, position.z) + n * (u0 * tt) - vec3(0.0, d, 0.0) + t * sh.x + B * sh.y;
    vFoam = 0.0;
    vUv = vec2(atan(aShape.w, aShape.z), d);
    vDrop = d;
  }
  vec4 w = modelMatrix * vec4(p, 1.0);
  vW = w.xyz;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
#include <fog_pars_fragment>
uniform float uTime, uOpacity, uTurb;
uniform vec3 uCol, uHorizon, uZenith, uSunColor, uSunDir;
varying vec3 vW;
varying vec2 vUv;
varying float vFoam;
varying float vDrop;
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float nz(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x), mix(h1(i + vec2(0.0, 1.0)), h1(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec3 N = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 V = normalize(cameraPosition - vW);
  if (dot(N, V) < 0.0) N = -N;
  float fr = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uHorizon, uZenith, clamp(R.y, 0.0, 1.0));
  float dayK = clamp(dot(uZenith, vec3(0.3, 0.59, 0.11)) * 2.5, 0.06, 1.0);
  vec3 white = vec3(0.93, 0.95, 0.95) * dayK;
  vec3 body = mix(uCol, vec3(0.42, 0.36, 0.25), uTurb) * dayK;
  float a;
  vec3 col;
  if (vFoam > 0.5) {
    // landing: white water at the centre, bubbles and broken foam out to the edge, boiling
    float r = length(vUv);
    if (r > 1.0) discard;
    float b = nz(vUv * 9.0 + vec2(uTime * 1.7, -uTime * 2.3)) * 0.6 + nz(vUv * 23.0 - uTime * 4.0) * 0.4;
    float core = smoothstep(0.55, 0.0, r);
    float f = clamp(core + smoothstep(0.45, 0.8, b) * (1.0 - r), 0.0, 1.0);
    col = mix(body, white, f);
    a = f * smoothstep(1.0, 0.6, r) * 0.8;
  } else {
    // the falling sheet: glassy at the lip, streaky and aerated further down
    float st = nz(vec2(vUv.x * 5.0, vUv.y * 9.0 - uTime * 7.0)) * 0.6 + nz(vec2(vUv.x * 13.0, vUv.y * 21.0 - uTime * 11.0)) * 0.4;
    float aer = clamp(vUv.y * 1.6 + 0.15, 0.0, 0.85);
    float wk = clamp(aer * (0.55 + 0.6 * st), 0.0, 1.0);
    col = mix(body, white, wk);
    col = mix(col, sky, fr * 0.55);
    col += uSunColor * pow(max(dot(R, normalize(uSunDir)), 0.0), 120.0) * 1.2;
    a = clamp(uOpacity + wk * 0.45 + fr * 0.3, 0.0, 0.96);
  }
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** One material per group of jets that share a fall level and a flow (a filter, the settlers). */
export function jetMaterial(sky: SkyUniforms, time: { value: number }, bottom: number, col = 0x5f8f86, opacity = 0.42): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uBottom: { value: bottom },
        uHeadK: { value: 1 },
        uOpacity: { value: opacity },
        uTurb: { value: 0.05 },
        uCol: { value: new THREE.Color(col) },
      },
    ]),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  m.uniforms.uTime = time;
  m.uniforms.uHorizon = sky.uHorizon;
  m.uniforms.uZenith = sky.uZenith;
  m.uniforms.uSunColor = sky.uSunColor;
  m.uniforms.uSunDir = sky.uSunDir;
  return m;
}

/**
 * Jets for the notches: `ring` points round the section, `rows` rows down the fall (closer near the lip, where it bends
 * most), and a foam disc where each lands (`foam` segments round it, 0 = none).
 */
export function jetGeometry(notches: Notch[], ring = 8, rows = 8, foam = 10): THREE.BufferGeometry {
  // the V section (notch bottom at 0, surface drawn down to 0.8 h) and the round one of the same area, `ring` points each
  const tri: [number, number][] = [];
  const circ: [number, number][] = [];
  const P: [number, number][] = [[0, 0], [0.8, 0.8], [-0.8, 0.8]];
  const per = [Math.hypot(0.8, 0.8), 1.6, Math.hypot(0.8, 0.8)];
  const total = per[0] + per[1] + per[2];
  const r0 = Math.sqrt(0.64 / Math.PI);
  for (let i = 0; i < ring; i++) {
    let s = (i / ring) * total;
    let e = 0;
    while (s > per[e]) s -= per[e++];
    const a = P[e];
    const b = P[(e + 1) % 3];
    const f = s / per[e];
    tri.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    const ang = Math.atan2(tri[i][1] - 0.45, tri[i][0]);
    circ.push([Math.cos(ang) * r0, Math.sin(ang) * r0]);
  }
  const pos: number[] = [];
  const dir: number[] = [];
  const shape: number[] = [];
  const sArr: number[] = [];
  const idx: number[] = [];
  let base = 0;
  for (const n of notches) {
    for (let j = 0; j < rows; j++) {
      const s = (j / (rows - 1)) ** 1.6;
      for (let i = 0; i < ring; i++) {
        pos.push(n.x, n.y, n.z);
        dir.push(n.nx, n.nz, n.h);
        shape.push(tri[i][0], tri[i][1], circ[i][0], circ[i][1]);
        sArr.push(s);
      }
    }
    for (let j = 0; j + 1 < rows; j++)
      for (let i = 0; i < ring; i++) {
        const a = base + j * ring + i;
        const b = base + j * ring + ((i + 1) % ring);
        idx.push(a, a + ring, b, b, a + ring, b + ring);
      }
    base += rows * ring;
    if (foam > 0) {
      pos.push(n.x, n.y, n.z);
      dir.push(n.nx, n.nz, n.h);
      shape.push(0, 0, 0, 0);
      sArr.push(-1);
      for (let i = 0; i < foam; i++) {
        const a = (i / foam) * Math.PI * 2;
        pos.push(n.x, n.y, n.z);
        dir.push(n.nx, n.nz, n.h);
        shape.push(Math.cos(a), Math.sin(a), 0, 0);
        sArr.push(-1);
      }
      for (let i = 0; i < foam; i++) idx.push(base, base + 1 + i, base + 1 + ((i + 1) % foam));
      base += foam + 1;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 3));
  g.setAttribute('aShape', new THREE.Float32BufferAttribute(shape, 4));
  g.setAttribute('aS', new THREE.Float32BufferAttribute(sArr, 1));
  g.setIndex(idx);
  // the shader moves every vertex down the fall: a generous box so the jets are not culled
  g.boundingSphere = new THREE.Sphere();
  g.computeBoundingBox();
  g.boundingBox!.min.y -= 3;
  g.boundingBox!.expandByScalar(1.5);
  g.boundingBox!.getBoundingSphere(g.boundingSphere);
  return g;
}

export function jetMesh(notches: Notch[], mat: THREE.ShaderMaterial, ring?: number, rows?: number, foam?: number): THREE.Mesh {
  const m = new THREE.Mesh(jetGeometry(notches, ring, rows, foam), mat);
  m.renderOrder = 4;
  return m;
}
