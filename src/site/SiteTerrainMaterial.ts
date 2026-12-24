import * as THREE from 'three';
import { getGroundTextures } from '../terrain/GroundTextures';

/**
 * The reference game's ground look (terrain/TerrainMaterial.ts) for the site: grass, brown soil patches, rock on steep banks,
 * sand on the river banks, a sandy / dark river bed, all with the game's painted ground textures as detail.
 * Heights here are the real DEM (land 2..8 m, river water 1 m), so the sand / seabed bands are measured from the river level.
 * Roads come from a per-vertex attribute: aRoad.x = paved, aRoad.y = gravel shoulder.
 */
const VERT_HEADER = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWNrm;
attribute vec2 aRoad;
varying vec2 vRoad;
`;
const VERT_BODY = /* glsl */ `
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * normal);
vRoad = aRoad;
`;

const FRAG_HEADER = /* glsl */ `
varying vec3 vWPos;
varying vec3 vWNrm;
varying vec2 vRoad;
uniform vec2 uOrigin;
uniform float uWaterY;
uniform sampler2D uGrassTex;
uniform sampler2D uDirtTex;
uniform sampler2D uRockTex;
uniform sampler2D uSandTex;
uniform vec3 uGrassMean;
uniform vec3 uDirtMean;
uniform vec3 uRockMean;
uniform vec3 uSandMean;

vec3 evcDetail(sampler2D t, vec3 mean, vec2 p, float s1, float s2) {
  vec3 a = texture2D(t, p / s1).rgb / mean;
  vec3 b = texture2D(t, p / s2 + vec2(0.37, 0.61)).rgb / mean;
  return a * mix(vec3(1.0), b, 0.65);
}
vec3 evcRockDetail(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  w /= (w.x + w.y + w.z);
  return (texture2D(uRockTex, p.yz / 5.0).rgb * w.x + texture2D(uRockTex, p.zx / 5.0).rgb * w.y + texture2D(uRockTex, p.xy / 5.0).rgb * w.z) / uRockMean;
}
float evcHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float evcNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(evcHash(i), evcHash(i + vec2(1.0, 0.0)), f.x), mix(evcHash(i + vec2(0.0, 1.0)), evcHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

const FRAG_COLOR = /* glsl */ `
{
  vec3 nrm = normalize(vWNrm);
  float h = vWPos.y - uWaterY;           // height above the river water
  vec2 ap = vWPos.xz + uOrigin;
  vec3 p3 = vec3(ap.x, vWPos.y, ap.y);
  float nMid = evcNoise(ap * 0.03);
  float nHi = evcNoise(ap * 0.35);
  float slope = 1.0 - nrm.y;

  // lowland Bengal ground: green grass / paddy-green, some dry straw and brown soil patches (fields, yards)
  vec3 grass = mix(vec3(0.24, 0.36, 0.12), vec3(0.36, 0.47, 0.16), nMid * 0.6 + nHi * 0.4);
  grass = mix(grass, vec3(0.46, 0.48, 0.20), smoothstep(0.58, 0.82, evcNoise(ap * 0.05 + 3.1)) * 0.45);
  vec3 soil = mix(vec3(0.33, 0.25, 0.16), vec3(0.46, 0.35, 0.23), nMid * 0.5 + nHi * 0.5);
  vec3 rock = mix(vec3(0.36, 0.33, 0.29), vec3(0.50, 0.46, 0.40), nHi);
  vec3 sand = mix(vec3(0.66, 0.59, 0.42), vec3(0.76, 0.69, 0.51), nHi);

  float soilN = evcNoise(ap * 0.0035 + 7.3) * 0.62 + evcNoise(ap * 0.012 + 1.7) * 0.28 + nHi * 0.10;
  float soilAmt = smoothstep(0.58, 0.74, soilN);
  vec3 col = mix(grass, soil, soilAmt * 0.8);
  float slopeSoil = smoothstep(0.05, 0.16, slope) * 0.5;
  col = mix(col, soil, slopeSoil);
  float rockAmt = smoothstep(0.30, 0.50, slope + (nMid - 0.5) * 0.1) * 0.6;
  col = mix(col, rock, rockAmt);
  // sandy / silty river bank just above the water
  float sandAmt = 1.0 - smoothstep(0.2, 1.4 + nMid * 0.8, h);
  col = mix(col, sand, sandAmt);
  // river bed: silt, darker and blue-green with depth
  float depthW = max(-h, 0.0);
  vec3 bed = mix(vec3(0.52, 0.45, 0.32), vec3(0.40, 0.35, 0.26), nHi);
  bed = mix(bed, vec3(0.09, 0.2, 0.25), 1.0 - exp(-depthW * 0.25));
  col = mix(col, bed, smoothstep(0.0, 0.3, depthW));

  float camDist = distance(vWPos, cameraPosition);
  float strength = 1.0 - smoothstep(700.0, 2400.0, camDist) * 0.85;
  float gNear = 1.0 - smoothstep(10.0, 70.0, camDist);
  vec3 gFine = texture2D(uGrassTex, ap / 5.5).rgb / uGrassMean;
  vec3 gCoarse = texture2D(uGrassTex, ap / 19.0 + vec2(0.37, 0.61)).rgb / uGrassMean;
  vec3 det = mix(vec3(1.0), gFine, 0.7 * gNear) * mix(vec3(1.0), gCoarse, 0.55);
  det = mix(det, evcDetail(uDirtTex, uDirtMean, ap, 3.1, 11.3), clamp(soilAmt * 0.8 + slopeSoil, 0.0, 1.0));
  det = mix(det, evcRockDetail(p3, nrm), rockAmt);
  det = mix(det, evcDetail(uSandTex, uSandMean, ap, 2.8, 12.9), sandAmt);
  col *= mix(vec3(1.0), det, strength);

  // roads: gravel shoulder, then the paved strip
  col = mix(col, vec3(0.43, 0.40, 0.34), vRoad.y * 0.9);
  col = mix(col, vec3(0.40, 0.41, 0.42) + nHi * 0.03, vRoad.x);

  col = pow(col, vec3(2.2));
  diffuseColor.rgb = col;
}
`;

let shared: THREE.MeshLambertMaterial | null = null;
const uOrigin = { value: new THREE.Vector2() };

// ---- holes: the ground is not drawn over buried structures (tanks, channels, pits), see SiteTerrain.dig()
const MAX_HOLES = 64; // WTP, CWR, intake tank / channel / pits ... (24 was full: the intake channel was not cut)
const uHoleA = { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) }; // x, z, cos(yaw), sin(yaw)
const uHoleB = { value: Array.from({ length: MAX_HOLES }, () => new THREE.Vector4()) }; // half w, half d, r (> 0 = circle)
const uHoleN = { value: 0 };

/** Set the footprints where the ground is cut away (local metres). */
export function setSiteHoles(holes: { x: number; z: number; yaw?: number; w?: number; d?: number; r?: number }[]): void {
  uHoleN.value = Math.min(MAX_HOLES, holes.length);
  if (holes.length > MAX_HOLES) console.warn(`site terrain: ${holes.length} holes, only ${MAX_HOLES} cut in the drawn ground`);
  holes.slice(0, MAX_HOLES).forEach((h, i) => {
    uHoleA.value[i].set(h.x, h.z, Math.cos(h.yaw ?? 0), Math.sin(h.yaw ?? 0));
    uHoleB.value[i].set((h.w ?? 0) / 2, (h.d ?? 0) / 2, h.r ?? 0, 0);
  });
}

const HOLE_GLSL = /* glsl */ `
uniform vec4 uHoleA[${MAX_HOLES}];
uniform vec4 uHoleB[${MAX_HOLES}];
uniform int uHoleN;
uniform vec2 uHoleOrigin;
varying vec3 vHoleWPos;
bool siteInHole(vec2 p) {
  for (int i = 0; i < ${MAX_HOLES}; i++) {
    if (i >= uHoleN) break;
    vec2 d = p - uHoleA[i].xy;
    if (uHoleB[i].z > 0.0) {
      if (dot(d, d) < uHoleB[i].z * uHoleB[i].z) return true;
    } else {
      float u = d.x * uHoleA[i].z - d.y * uHoleA[i].w;
      float v = d.x * uHoleA[i].w + d.y * uHoleA[i].z;
      if (abs(u) < uHoleB[i].x && abs(v) < uHoleB[i].y) return true;
    }
  }
  return false;
}
`;

/** Add the hole cut-out to a material's shader (call inside onBeforeCompile). */
export function applySiteHoles(shader: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }): void {
  Object.assign(shader.uniforms, { uHoleA, uHoleB, uHoleN, uHoleOrigin: uOrigin });
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vHoleWPos;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHoleWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + HOLE_GLSL)
    .replace('void main() {', 'void main() {\n  if (uHoleN > 0 && siteInHole(vHoleWPos.xz + uHoleOrigin)) discard;');
}

/** One material for all the site ground (tiles and the apron round the image). */
export function siteTerrainMaterial(waterY: number): THREE.MeshLambertMaterial {
  if (shared) return shared;
  const G = getGroundTextures();
  const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
  m.userData.ground = true; // see-through with U (buried pipes)
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uOrigin,
      uWaterY: { value: waterY },
      uGrassTex: { value: G.grass }, uDirtTex: { value: G.dirt }, uRockTex: { value: G.rock }, uSandTex: { value: G.sand },
      uGrassMean: { value: G.grassMean }, uDirtMean: { value: G.dirtMean }, uRockMean: { value: G.rockMean }, uSandMean: { value: G.sandMean },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEADER)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_BODY);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEADER)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_COLOR);
    applySiteHoles(shader);
  };
  m.customProgramCacheKey = () => 'site-terrain-v2-holes';
  shared = m;
  return m;
}

/** Floating origin: absolute x,z of the scene origin, so the texture does not slide when the origin shifts. */
export function setSiteTerrainOrigin(x: number, z: number): void {
  uOrigin.value.set(x, z);
}

/** Road widths (m) for the traced road centrelines in site.json. */
const ROAD_W: Record<string, number> = { highway: 7.5, leftroad: 4.5, millroad: 4.5, southroad: 4.5 };

/** aRoad for every vertex: x = paved (1 on the strip), y = gravel shoulder (1.5 m each side). */
export function roadAttribute(pos: ArrayLike<number>, roads: Record<string, [number, number][]>, widths: Record<string, number> = {}): Float32Array {
  const n = pos.length / 3;
  const out = new Float32Array(n * 2);
  const segs: [number, number, number, number, number][] = [];
  for (const [name, pts] of Object.entries(roads)) {
    const hw = (widths[name] ?? ROAD_W[name] ?? 4) / 2;
    for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], hw]);
  }
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3];
    const z = pos[v * 3 + 2];
    let paved = 0;
    let shoulder = 0;
    for (const [ax, az, bx, bz, hw] of segs) {
      if (x < Math.min(ax, bx) - hw - 3 || x > Math.max(ax, bx) + hw + 3 || z < Math.min(az, bz) - hw - 3 || z > Math.max(az, bz) + hw + 3) continue;
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      paved = Math.max(paved, 1 - smooth(hw - 0.6, hw + 0.6, d));
      shoulder = Math.max(shoulder, 1 - smooth(hw + 1.0, hw + 2.2, d));
    }
    out[v * 2] = paved;
    out[v * 2 + 1] = shoulder;
  }
  return out;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
