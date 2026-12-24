import * as THREE from 'three';
import { LAUNDERS, LAUNDER_WATER, NOTCH_BOTTOM, launderNotches } from './WtpSettlers';
import { jetMaterial, jetMesh } from './WtpWeirs';
import type { SkyUniforms } from '../water/WaterMaterial';
import type { WtpDetailData } from './SiteWtpDetail';

/**
 * Moving water through the treatment block, from the Parshall flume to the filters (model coordinates: y = 0 at RL +6.80).
 *
 *  - Parshall flume (the model's own water surface): fast, from the inlet (+x) through the throat; the hydraulic jump below
 *    the throat (white water) is the flash mixing of the alum;
 *  - hydraulic (around-the-end) flocculators, two units of three channels each: the water winds across each channel round the
 *    baffles, -x in the first, back +x in the second, -x in the third, and out to the settling tank; flocs grow on the way
 *    (dark specks more and bigger);
 *  - settling tanks: slow towards the filter end and the launder side, the flocs settle out (fewer, the water clears);
 *  - launders: the settled water pours through the V-notches on the inner faces of their walls and runs out to the end
 *    channel under the outer walkway, on to the filter channels;
 *  - the filter inlet channel along the filter block: out from the middle to both rows of filters.
 *
 * Every surface carries a per-vertex flow vector (m/s at the design flow), a churn (white water) and a floc amount; the
 * shader advects its ripples with a two-phase flow map, scaled by the plant flow (`setFlow`, 1 = 1560 m3/h): with no flow the
 * water stands still.
 */
const VERT = /* glsl */ `
#include <fog_pars_vertex>
attribute vec2 aFlow;
attribute float aChurn;
attribute float aFloc;
varying vec3 vW;
varying vec2 vL;
varying vec2 vFlow;
varying float vChurn;
varying float vFloc;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vL = position.xz;
  vFlow = aFlow;
  vChurn = aChurn;
  vFloc = aFloc;
  vec4 mvPosition = viewMatrix * w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
#include <fog_pars_fragment>
uniform float uTime, uQ, uTurb, uOpacity, uFlocK;
uniform vec3 uClear, uDirty, uFlocCol, uHorizon, uZenith, uSunColor, uSunDir;
varying vec3 vW;
varying vec2 vL;
varying vec2 vFlow;
varying float vChurn;
varying float vFloc;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y);
}
float wave(vec2 q, float ch) {
  float a = n(q * 2.5 + uTime * 0.2) * 0.5 + n(q * 6.0 - uTime * 0.3) * 0.3 + n(q * 13.0 + uTime * 0.7) * 0.2;
  a += ch * (n(q * 5.0 + vec2(0.0, uTime * 3.0)) * 0.8 + n(q * 12.0 - uTime * 5.0) * 0.6);
  return a;
}
// two-phase flow map: two copies of the pattern carried along the flow, each reset while the other is fully shown
const float PER = 2.5;
void phases(out float p0, out float p1, out float w0) {
  float t = uTime / PER;
  p0 = fract(t);
  p1 = fract(t + 0.5);
  w0 = 1.0 - abs(2.0 * p0 - 1.0);
}
float flowH(vec2 p, vec2 fl, float ch) {
  float p0, p1, w0;
  phases(p0, p1, w0);
  return w0 * wave(p - fl * p0 * PER, ch) + (1.0 - w0) * wave(p - fl * p1 * PER + vec2(0.37, 0.71), ch);
}
float flocs(vec2 p, vec2 fl) {
  float p0, p1, w0;
  phases(p0, p1, w0);
  float a = n((p - fl * p0 * PER) * 22.0);
  float b = n((p - fl * p1 * PER + vec2(0.37, 0.71)) * 22.0);
  float m = w0 * a + (1.0 - w0) * b;
  return smoothstep(0.86 - 0.22 * vFloc, 0.9 - 0.2 * vFloc, m);
}
void main() {
  vec2 fl = vFlow * uQ;
  float ch = vChurn * clamp(uQ * 1.3, 0.0, 1.0);
  vec2 p = vL;
  float e = 0.03;
  float dx = (flowH(p + vec2(e, 0.0), fl, ch) - flowH(p - vec2(e, 0.0), fl, ch)) / (2.0 * e);
  float dz = (flowH(p + vec2(0.0, e), fl, ch) - flowH(p - vec2(0.0, e), fl, ch)) / (2.0 * e);
  float amp = 0.014 + ch * 0.09 + length(fl) * 0.02;
  vec3 N = normalize(vec3(-dx * amp, 1.0, -dz * amp));
  vec3 V = normalize(cameraPosition - vW);
  float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = mix(uHorizon, uZenith, clamp(R.y, 0.0, 1.0));
  vec3 body = mix(uClear, uDirty, uTurb);
  float dayK = clamp(dot(uZenith, vec3(0.3, 0.59, 0.11)) * 2.5, 0.06, 1.0); // dark water at night
  body *= dayK;
  float fk = flocs(p, fl) * vFloc * uFlocK;
  body = mix(body, uFlocCol, fk * 0.8);
  float foam = ch * smoothstep(0.5, 0.85, n(p * 7.0 - fl * 2.0 + vec2(uTime * 2.0, -uTime * 1.3)) * 0.6 + n(p * 19.0 - uTime * 4.0) * 0.4);
  vec3 col = mix(body, sky, fr * 0.6);
  col += uSunColor * pow(max(dot(R, normalize(uSunDir)), 0.0), 180.0) * 1.5;
  col = mix(col, vec3(0.88, 0.86, 0.8) * dayK, foam * 0.85);
  float a = max(mix(uOpacity, 0.97, uTurb), foam);
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function flowMaterial(sky: SkyUniforms, time: { value: number }, q: { value: number }, clear: number, dirty: number, turb: number, opacity: number, flocK: number): THREE.ShaderMaterial {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTurb: { value: turb },
        uOpacity: { value: opacity },
        uFlocK: { value: flocK },
        uClear: { value: new THREE.Color(clear) },
        uDirty: { value: new THREE.Color(dirty) },
        uFlocCol: { value: new THREE.Color(0x3d3322) },
      },
    ]),
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  m.uniforms.uTime = time;
  m.uniforms.uQ = q;
  m.uniforms.uHorizon = sky.uHorizon;
  m.uniforms.uZenith = sky.uZenith;
  m.uniforms.uSunColor = sky.uSunColor;
  m.uniforms.uSunDir = sky.uSunDir;
  return m;
}

type FlowFn = (x: number, z: number) => [number, number, number, number]; // flow x, flow z (m/s), churn, floc

/** A water surface over a rectangle at height y, `step` m grid, the flow field from `fn`. */
function surface(x0: number, z0: number, x1: number, z1: number, y: number, step: number, fn: FlowFn): THREE.BufferGeometry {
  const nx = Math.max(1, Math.round((x1 - x0) / step));
  const nz = Math.max(1, Math.round((z1 - z0) / step));
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz);
  g.rotateX(-Math.PI / 2);
  g.translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  return withFlow(g, fn);
}

function withFlow(g: THREE.BufferGeometry, fn: FlowFn): THREE.BufferGeometry {
  const p = g.attributes.position;
  const fl = new Float32Array(p.count * 2);
  const ch = new Float32Array(p.count);
  const fc = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const [fx, fz, c, f] = fn(p.getX(i), p.getZ(i));
    fl[i * 2] = fx;
    fl[i * 2 + 1] = fz;
    ch[i] = c;
    fc[i] = f;
  }
  g.setAttribute('aFlow', new THREE.BufferAttribute(fl, 2));
  g.setAttribute('aChurn', new THREE.BufferAttribute(ch, 1));
  g.setAttribute('aFloc', new THREE.BufferAttribute(fc, 1));
  return g;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Filter inlet channel along the filter block (from the collection channel to both rows) and the distribution channels
 * under the outer walkways that feed the filter inlet V-notches (model y; RL = y + 6.80). */
export const INLET_CHANNEL_WATER = 6.6;
export const DISTRIBUTION_WATER = 6.55;

export class WtpFlow {
  private q = { value: 1 };
  private mats: THREE.ShaderMaterial[] = [];
  private launderJets?: THREE.ShaderMaterial;

  constructor(local: THREE.Group, model: THREE.Object3D, d: WtpDetailData, sky: SkyUniforms, time: { value: number }) {
    const add = (g: THREE.BufferGeometry, m: THREE.ShaderMaterial) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.renderOrder = 3;
      local.add(mesh);
      if (!this.mats.includes(m)) this.mats.push(m);
    };
    // ---- Parshall flume: take the model's water surface (into model coordinates) and give it the flow
    model.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(model.matrixWorld).invert();
    const flume: THREE.Mesh[] = [];
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((x) => /water_stream/i.test(x.name))) flume.push(m);
    });
    const fm = flowMaterial(sky, time, this.q, 0x5d6a55, 0x7a6a48, 0.45, 0.85, 0);
    for (const m of flume) {
      const g = m.geometry.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      for (const a of Object.keys(g.attributes)) if (a !== 'position') g.deleteAttribute(a);
      // fast towards -x; the jump below the throat (x < 48.3) churns: the alum is dosed into it (flash mixing)
      add(withFlow(g, (x) => [-1.4, 0, smooth(48.6, 48.0, x) * smooth(46.9, 47.5, x) + 0.15, 0]), fm);
      m.visible = false;
    }
    // ---- inlet chamber of the flume (behind the two flumes): the two raw water pipes come in through the back wall
    // (x 51.7, z -17.75 / -15.05, PLAN OF PARSHALL FLUME): boiling at the pipe mouths, then over the step into the flumes
    {
      const g = new THREE.PlaneGeometry(1.7, 3.3, 34, 66);
      g.rotateX(-Math.PI / 2);
      g.translate(50.85, 7.06, -16.4);
      add(
        withFlow(g, (x, z) => {
          const boil = Math.max(...[-17.75, -15.05].map((zp) => Math.exp(-((x - 51.6) ** 2 + (z - zp) ** 2) / 0.18)));
          const toMid = z < -16.4 ? 0.35 : -0.35; // spreads from the corners towards the two flume mouths
          return [-0.5 - boil * 0.4, toMid * (1 - boil), 0.25 + boil * 1.2, 0];
        }),
        fm,
      );
    }
    // ---- flocculators
    const floc = d.basins.filter((b) => b.kind === 'floc');
    const caps = d.caps ?? [];
    const fmat = flowMaterial(sky, time, this.q, 0x4a5a3a, 0x6f6646, 0.5, 0.85, 1);
    const X0 = 33.8;
    const X1 = 46.85;
    // unit 1 channels (z from the centre outwards), unit 2 is the mirror about z = -16.4
    const ch1: [number, number, number][] = [
      [-21.05, -16.55, -1],
      [-25.7, -21.2, 1],
      [-29.21, -25.85, -1],
    ];
    for (const [ui, bs] of floc.entries()) {
      const mirror = ui === 1;
      const y = bs.y;
      ch1.forEach(([za0, zb0, dir], ci) => {
        const za = mirror ? -32.8 - zb0 : za0;
        const zb = mirror ? -32.8 - za0 : zb0;
        // the baffles in this channel: x, and which end their gap is at (+1: near zb, -1: near za)
        const baf = caps
          .filter((c) => c[2] - c[0] < 0.3 && (c[1] + c[3]) / 2 > za && (c[1] + c[3]) / 2 < zb)
          .map((c) => ({ x: (c[0] + c[2]) / 2, gap: Math.abs(c[1] - za) < Math.abs(c[3] - zb) ? 1 : -1 }))
          .sort((a, b) => a.x - b.x);
        const fn: FlowFn = (x, z) => {
          // the baffle just upstream of x: water came through its gap and goes across to the other end
          let up: { x: number; gap: number } | undefined;
          if (dir < 0) up = baf.find((b) => b.x > x);
          else up = [...baf].reverse().find((b) => b.x < x);
          const prog = dir < 0 ? (X1 - x) / (X1 - X0) : (x - X0) / (X1 - X0);
          const flocAmt = Math.min(1, 0.15 + (ci + prog) / 3);
          if (!up) return [dir * 0.25, 0, 0.05, flocAmt];
          const s = -up.gap; // from the gap end to the other end
          const edge = Math.max(smooth(za + 0.7, za, z), smooth(zb - 0.7, zb, z));
          const v = 0.28;
          return [dir * v * (0.25 + edge), s * v * (1 - edge), 0.08 * edge, flocAmt];
        };
        add(surface(X0, za, X1, zb, y, 0.25, fn), fmat);
      });
    }
    // ---- settling tanks and launders
    // the settled water pours through the V-notches on the inner faces of the launder walls (WtpWeirs): about 1630 notches share the
    // plant flow, a head of some 33 mm each at 1560 m3/h; it falls 0.15 m onto the launder water
    const sed = d.basins.filter((b) => b.kind === 'sed').map((b) => ({ z0: b.r[1], z1: b.r[3] }));
    const notches = launderNotches(sed);
    const head = notches[0]?.h ?? 0.03;
    if (notches.length) {
      this.launderJets = jetMaterial(sky, time, LAUNDER_WATER, 0x3f6f68, 0.38);
      local.add(jetMesh(notches, this.launderJets, 6, 5, 8));
    }
    const smat = flowMaterial(sky, time, this.q, 0x2c5550, 0x5d5a40, 0.15, 0.75, 1);
    const lmat = flowMaterial(sky, time, this.q, 0x24504c, 0x5d5a40, 0.04, 0.7, 0);
    for (const bs of d.basins) {
      const [x0, z0, x1, z1] = bs.r;
      if (bs.kind === 'sed') {
        // away from the inlet (the middle of the block) towards the outer end, where the launders run out
        const out = (z0 + z1) / 2 < -16.4 ? -1 : 1;
        // the basin surface one notch head over the V-notch bottoms: over the plates and the launder wall tops, up to the
        // notch plates on the inner faces of the walls (the launder channels themselves are lower, not full)
        const cuts = LAUNDERS.map((l) => [l.c - l.w / 2, l.c + l.w / 2]).sort((a, b) => a[0] - b[0]);
        let xa = x0;
        for (const [la, lb] of [...cuts, [x1, x1]]) {
          if (la - xa > 0.01) {
            add(
              surface(Math.max(xa, x0), z0, Math.min(la, x1), z1, NOTCH_BOTTOM + head, 0.5, (x) => {
                const k = (x - x0) / (x1 - x0); // 1 at the flocculator side, 0 at the filter side
                return [-0.04, out * 0.02 * (1 - k), 0, Math.max(0, k * k) * 0.6];
              }),
              smat,
            );
          }
          xa = Math.max(xa, lb);
        }
        // in the launder channels: lower, quick, out to the end channel
        for (const l of LAUNDERS) add(surface(l.c - l.w / 2, z0 + 0.05, l.c + l.w / 2, z1 - 0.05, LAUNDER_WATER, 0.5, () => [0, out * 0.5, 0.15, 0]), lmat);
      } else if (bs.kind === 'clear') {
        // inlet chambers (537 + 663 beside the 2000 inlet channel, SED-C-02): the flocculated water comes in through the gates
        // and goes down through the perforated slab into the basin: a little above the basin level, stirred, full of flocs
        const out = (z0 + z1) / 2 < -16.4 ? -1 : 1;
        add(surface(x0, z0, x1, z1, NOTCH_BOTTOM + head + 0.015, 0.5, () => [0, out * 0.08, 0.12, 0.8]), smat);
      }
    }
    // ---- the filter inlet channel along the filter block (1000 wide, p91)
    add(
      surface(19.0, -29.0, 20.3, -3.8, INLET_CHANNEL_WATER, 0.5, (x, z) => {
        // fed at both ends from the sedimentation end channels, slow towards the ends where the filter channels start
        const s = Math.sign(z + 16.4) || 1;
        return [0, s * 0.08 * smooth(0, 6, Math.abs(z + 16.4)), 0.03, 0];
      }),
      lmat,
    );
  }

  /** Plant flow into the Parshall flume, m3/h (design 1560). */
  setFlow(q: number): void {
    const k = Math.max(0, q) / 1560;
    this.q.value += (k - this.q.value) * 0.02; // the water speeds up / slows down gradually
    // the notch head goes with Q^0.4; with no flow nothing pours
    if (this.launderJets) {
      this.launderJets.uniforms.uHeadK.value = Math.pow(Math.max(0, this.q.value), 0.4);
      this.launderJets.visible = this.q.value > 0.02;
    }
  }
}
