import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import { Batch } from './SiteIntake';

/**
 * Electrical lighting of the plant buildings (lighting layouts KWSP2-AWTR-AB-AE-01/03/07, KWSP2-AWTP-E-01, CRB-E-01, PDF p158 ..
 * p177): tube light fittings, bulkhead wall lights, ceiling fans, switch boards and the 9 m street light poles.
 *
 * Every fitting belongs to a circuit (the switch board of its room, SB-1 ..). The player switches a circuit at its board with L:
 * the lamps of the circuit glow and its fans run up to speed (and slow down when switched off). Outdoor lights and the street
 * lights are on a photocell circuit that follows the day / night cycle.
 *
 * Cheap on purpose: all the glowing parts of all circuits are one mesh (a per-vertex circuit number, the on/off states in a
 * uniform array), the fittings' bodies are merged per colour, the fan rotors are one instanced mesh, and only two pooled point
 * lights light the room the player stands in.
 */
export interface Circuit {
  name: string;
  on: boolean;
  /** photocell: on at night */
  auto: boolean;
  /** board position (world) */
  pos: THREE.Vector3 | null;
  fade: number;
}

const BODY = 0xeeeeea;
const MAX = 128;

// night glow (after the reference city's street lights): a soft pool of light on the ground under each outdoor lamp (additive)
// and a halo round the lamp seen from afar (additive points), both only at night
const HALO_VERT = /* glsl */ `
attribute float aSize;
attribute float aOn;
uniform float uScale;
varying float vA;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mv.z, 1.0);
  gl_PointSize = clamp(aSize * uScale / dist, 3.0, 70.0);
  vA = aOn * smoothstep(4.0, 30.0, dist) * (1.0 - smoothstep(2500.0, 4000.0, dist));
  gl_Position = projectionMatrix * mv;
}`;
const HALO_FRAG = /* glsl */ `
varying float vA;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a = pow(max(1.0 - length(q), 0.0), 2.2);
  gl_FragColor = vec4(vec3(1.0, 0.82, 0.5) * a * vA, 1.0);
}`;

function radialTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class SiteLights {
  readonly root = new THREE.Group();
  readonly circuits: Circuit[] = [];
  private B: Batch;
  private glow: THREE.BufferGeometry[] = [];
  private uOn = Array.from({ length: MAX / 4 }, () => new THREE.Vector4());
  private fans: { p: THREE.Vector3; q: THREE.Quaternion; c: number; a: number; w: number }[] = [];
  private rotor?: THREE.InstancedMesh;
  /** lamp positions (world) for the pooled point lights */
  private spots: { p: THREE.Vector3; c: number }[] = [];
  private pool: THREE.PointLight[] = [];
  private near = -1;
  private poolT = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private one = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);
  readonly photocell: number;
  /** ground height for the light pools of the outdoor lamps (set by the engine) */
  ground?: (x: number, z: number) => number;
  /** outdoor lamps: lamp position (world), pool radius, halo size, circuit */
  private outs: { p: THREE.Vector3; r: number; s: number; c: number; gx: number; gz: number }[] = [];
  private pools?: THREE.InstancedMesh;
  private poolMat?: THREE.MeshBasicMaterial;
  private halos?: THREE.Points;
  private haloOn?: THREE.BufferAttribute;
  private haloMat?: THREE.ShaderMaterial;

  constructor(physics: PhysicsWorld) {
    this.root.name = 'lights';
    this.B = new Batch(physics, physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed()));
    this.photocell = this.circuit('Photocell (outdoor / street lights)', null, true, true);
  }

  /** A new circuit; returns its number. */
  circuit(name: string, pos: THREE.Vector3 | null, on = true, auto = false): number {
    if (this.circuits.length >= MAX) return this.photocell;
    this.circuits.push({ name, on, auto, pos, fade: on ? 1 : 0 });
    return this.circuits.length - 1;
  }

  // ------------------------------------------------------------------ fittings (frame f: x right, y up, z; y = 0 at the floor)
  private add(g: THREE.BufferGeometry, f: THREE.Matrix4, c: number, color: number): void {
    const n = g.index ? g.toNonIndexed() : g;
    n.applyMatrix4(f);
    for (const a of Object.keys(n.attributes)) if (a !== 'position') n.deleteAttribute(a);
    const k = n.attributes.position.count;
    const col = new THREE.Color(color);
    const cs = new Float32Array(k * 3);
    for (let i = 0; i < k; i++) col.toArray(cs, i * 3);
    n.setAttribute('color', new THREE.BufferAttribute(cs, 3));
    n.setAttribute('circ', new THREE.BufferAttribute(new Float32Array(k).fill(c), 1));
    this.glow.push(n);
  }

  private spot(f: THREE.Matrix4, x: number, y: number, z: number, c: number): void {
    this.spots.push({ p: new THREE.Vector3(x, y, z).applyMatrix4(f), c });
  }

  /** A plain box (not glowing, no collider), e.g. a distribution board. */
  box(f: THREE.Matrix4, cx: number, y0: number, cz: number, w: number, h: number, d: number, color: number): void {
    this.B.box(f, cx, y0, cz, w, h, d, color, false);
  }

  /** Twin tube fitting 1200 mm under a ceiling at height y (bottom of the slab), along x (`ax` 'x') or z. */
  tube(f: THREE.Matrix4, x: number, y: number, z: number, ax: 'x' | 'z', c: number): void {
    const [w, d] = ax === 'x' ? [1.24, 0.16] : [0.16, 1.24];
    this.B.box(f, x, y - 0.06, z, w, 0.06, d, BODY, false);
    const g = new THREE.BoxGeometry(ax === 'x' ? 1.18 : 0.1, 0.03, ax === 'x' ? 0.1 : 1.18);
    g.translate(x, y - 0.075, z);
    this.add(g, f, c, 0xf4f8ff);
    this.spot(f, x, y - 0.3, z, c);
  }

  /** Bulkhead wall light at (x, y, z) on a wall whose face looks along (nx, nz). */
  bulkhead(f: THREE.Matrix4, x: number, y: number, z: number, nx: number, nz: number, c: number): void {
    const t = 0.05;
    this.B.box(f, x + nx * t / 2, y - 0.13, z + nz * t / 2, nx ? t : 0.26, 0.26, nz ? t : 0.26, 0x50565c, false);
    const g = new THREE.SphereGeometry(0.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    g.rotateX(Math.PI / 2);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(nx, 0, nz)));
    g.translate(x + nx * t, y, z + nz * t);
    this.add(g, f, c, 0xfff1c8);
    if (c !== this.photocell) this.spot(f, x + nx * 0.4, y, z + nz * 0.4, c);
    else {
      const p = new THREE.Vector3(x + nx * 0.12, y, z + nz * 0.12).applyMatrix4(f);
      const g = new THREE.Vector3(x + nx * 1.6, y, z + nz * 1.6).applyMatrix4(f);
      this.outs.push({ p, r: 4.5, s: 0.9, c, gx: g.x, gz: g.z });
    }
  }

  /** Switch board on a wall (face along nx, nz), its pilot lamp on the circuit. Returns the board position (world). */
  board(f: THREE.Matrix4, x: number, y: number, z: number, nx: number, nz: number, c: number): THREE.Vector3 {
    const t = 0.04;
    this.B.box(f, x + nx * t / 2, y - 0.15, z + nz * t / 2, nx ? t : 0.32, 0.3, nz ? t : 0.32, 0xf3f1ea, false);
    for (let i = 0; i < 4; i++) {
      const o = -0.11 + i * 0.075;
      this.B.box(f, x + nx * (t + 0.006) + (nz ? o : 0), y - 0.02, z + nz * (t + 0.006) + (nx ? o : 0), nx ? 0.012 : 0.04, 0.06, nz ? 0.012 : 0.04, 0x2b2b2b, false);
    }
    const g = new THREE.BoxGeometry(nx ? 0.012 : 0.03, 0.03, nz ? 0.012 : 0.03);
    g.translate(x + nx * (t + 0.006), y + 0.09, z + nz * (t + 0.006));
    this.add(g, f, c, 0xff4030);
    return new THREE.Vector3(x + nx * 0.3, y, z + nz * 0.3).applyMatrix4(f);
  }

  /** Ceiling fan 1200 mm sweep hanging from the ceiling at height y. */
  fan(f: THREE.Matrix4, x: number, y: number, z: number, c: number): void {
    this.B.box(f, x, y - 0.06, z, 0.14, 0.06, 0.14, BODY, false); // canopy
    this.B.box(f, x, y - 0.42, z, 0.025, 0.36, 0.025, BODY, false); // down rod
    const p = new THREE.Vector3(x, y - 0.5, z).applyMatrix4(f);
    const q = new THREE.Quaternion().setFromRotationMatrix(f);
    this.fans.push({ p, q, c, a: Math.random() * 6, w: 0 });
  }

  /** Street light pole (p159): octagonal tapered GI pole 9.24 m (Ø230 .. Ø110) on a base, double arm with two LED heads. */
  pole(x: number, z: number, yaw: number, terrain: SiteTerrain, h = 9.24): void {
    const y = terrain.heightAt(x, z);
    const f = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(this.up, -yaw), this.one);
    this.B.box(f, 0, -0.3, 0, 0.6, 0.55, 0.6, 0xb4b0a6, true); // foundation pedestal
    this.B.box(f, 0, 0.25, 0, 0.36, 0.02, 0.36, 0x6d7378, false); // base plate
    const g = new THREE.CylinderGeometry(0.055, 0.115, h, 8);
    g.translate(0, 0.25 + h / 2, 0);
    this.B.mesh(g.applyMatrix4(f), 0x9ea5ab);
    this.B.collider(f, 0, 0.25, 0, 0.25, h, 0.25);
    const top = 0.25 + h;
    for (const sg of [-1, 1]) {
      // C-channel arm rising out 1.5 m, the LED head at its end
      const a = new THREE.CylinderGeometry(0.03, 0.03, 1.55, 6);
      a.rotateZ((sg * Math.PI) / 2 - sg * 0.2);
      a.translate(sg * 0.75, top - 0.25, 0);
      this.B.mesh(a.applyMatrix4(f), 0x9ea5ab);
      this.B.box(f, sg * 1.62, top - 0.15, 0, 0.6, 0.09, 0.26, 0x4a5056, false);
      const l = new THREE.BoxGeometry(0.5, 0.02, 0.2);
      l.translate(sg * 1.62, top - 0.16, 0);
      this.add(l, f, this.photocell, 0xfff6e0);
      const p = new THREE.Vector3(sg * 1.62, top - 0.2, 0).applyMatrix4(f);
      const g = new THREE.Vector3(sg * 2.6, 0, 0).applyMatrix4(f);
      this.outs.push({ p, r: 9, s: 2.6, c: this.photocell, gx: g.x, gz: g.z });
    }
  }

  /** Merge everything; call once after all the buildings have added their fittings. */
  finish(): void {
    this.B.finish(this.root);
    const g = mergeGeometries(this.glow, false);
    if (g) {
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
      const uOn = { value: this.uOn };
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uOn = uOn;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>\nattribute float circ;\nuniform vec4 uOn[${MAX / 4}];\nvarying float vOn;`)
          .replace('#include <begin_vertex>', `#include <begin_vertex>\n{ int ci = int(circ + 0.5); vOn = uOn[ci / 4][ci - (ci / 4) * 4]; }`);
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vOn;')
          .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(0.62, 0.63, 0.62) * (0.35 + 0.25 * dot(diffuseColor.rgb, vec3(0.33))), diffuseColor.rgb * 1.6, vOn);');
      };
      const mesh = new THREE.Mesh(g, mat);
      mesh.frustumCulled = false;
      this.root.add(mesh);
    }
    if (this.fans.length) {
      const parts: THREE.BufferGeometry[] = [];
      const hub = new THREE.CylinderGeometry(0.11, 0.09, 0.13, 12);
      parts.push(hub.toNonIndexed());
      for (let i = 0; i < 3; i++) {
        const b = new THREE.BoxGeometry(0.5, 0.012, 0.11);
        b.translate(0.36, -0.03, 0);
        b.rotateX(0.08);
        b.rotateY((i * Math.PI * 2) / 3);
        parts.push(b.toNonIndexed());
      }
      for (const p of parts) for (const a of Object.keys(p.attributes)) if (a !== 'position') p.deleteAttribute(a);
      const rg = mergeGeometries(parts, false)!;
      rg.computeVertexNormals();
      this.rotor = new THREE.InstancedMesh(rg, new THREE.MeshLambertMaterial({ color: 0xe9e6dc, flatShading: true }), this.fans.length);
      this.rotor.castShadow = false;
      this.fans.forEach((fn, i) => this.rotor!.setMatrixAt(i, this.m.compose(fn.p, fn.q, this.one)));
      this.rotor.frustumCulled = false;
      this.root.add(this.rotor);
    }
    this.buildGlow();
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0xfff4e6, 0, 9, 2);
      this.pool.push(l);
      this.root.add(l);
    }
  }

  private buildGlow(): void {
    const n = this.outs.length;
    if (!n) return;
    const pg = new THREE.PlaneGeometry(1, 1);
    pg.rotateX(-Math.PI / 2);
    this.poolMat = new THREE.MeshBasicMaterial({
      map: radialTexture(),
      color: new THREE.Color(1.0, 0.8, 0.5),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.pools = new THREE.InstancedMesh(pg, this.poolMat, n);
    const pos = new Float32Array(n * 3);
    const size = new Float32Array(n);
    this.outs.forEach((o, i) => {
      const gy = this.ground ? this.ground(o.gx, o.gz) : o.p.y - 3;
      this.pools!.setMatrixAt(i, this.m.compose(new THREE.Vector3(o.gx, gy + 0.08, o.gz), this.q.identity(), new THREE.Vector3(o.r * 2, 1, o.r * 2)));
      this.pools!.setColorAt(i, new THREE.Color(0, 0, 0));
      pos.set([o.p.x, o.p.y, o.p.z], i * 3);
      size[i] = o.s;
    });
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 2;
    this.pools.visible = false;
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    hg.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    this.haloOn = new THREE.BufferAttribute(new Float32Array(n), 1);
    hg.setAttribute('aOn', this.haloOn);
    this.haloMat = new THREE.ShaderMaterial({
      vertexShader: HALO_VERT,
      fragmentShader: HALO_FRAG,
      uniforms: { uScale: { value: 800 } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    this.halos = new THREE.Points(hg, this.haloMat);
    this.halos.frustumCulled = false;
    this.halos.renderOrder = 3;
    this.halos.visible = false;
    this.root.add(this.pools, this.halos);
  }

  /** Night glow per frame: pools and halos follow their circuits. fovDeg / viewportPx size the halos. */
  nightGlow(fovDeg: number, viewportPx: number): void {
    if (!this.pools || !this.halos) return;
    let any = false;
    const col = new THREE.Color();
    this.outs.forEach((o, i) => {
      const k = this.circuits[o.c].fade;
      if (k > 0.01) any = true;
      this.pools!.setColorAt(i, col.setScalar(k));
      this.haloOn!.setX(i, k);
    });
    this.pools.instanceColor!.needsUpdate = true;
    this.haloOn!.needsUpdate = true;
    this.poolMat!.opacity = 0.55;
    this.pools.visible = this.halos.visible = any;
    this.haloMat!.uniforms.uScale.value = viewportPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /** The nearest switch board within reach of p (world), or -1. */
  private boardAt(p: THREE.Vector3): number {
    let best = -1;
    let bd = 1.6;
    this.circuits.forEach((c, i) => {
      if (!c.pos || Math.abs(p.y - c.pos.y) > 1.8) return;
      const d = Math.hypot(p.x - c.pos.x, p.z - c.pos.z);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /**
   * Per frame: `p` = the player (world), `lampOn` 0 .. 1 night, `press` = L was pressed. Returns a line for the HUD when the
   * player comes to a board or switches one.
   */
  update(dt: number, p: THREE.Vector3, lampOn: number, press: boolean): string | undefined {
    let msg: string | undefined;
    const b = this.boardAt(p);
    if (b >= 0) {
      const c = this.circuits[b];
      if (press) {
        c.on = !c.on;
        msg = `💡 ${c.name}: lights and fans ${c.on ? 'ON' : 'OFF'}`;
      } else if (b !== this.near) msg = `💡 ${c.name} (${c.on ? 'on' : 'off'}) — press L to switch`;
    }
    this.near = b;
    this.circuits.forEach((c, i) => {
      const want = c.auto ? (lampOn > 0.5 ? 1 : 0) : c.on ? 1 : 0;
      c.fade += (want - c.fade) * Math.min(1, dt * 12);
      this.uOn[i >> 2].setComponent(i & 3, c.fade);
    });
    // fans: speed up / run down, turned only near the player
    if (this.rotor) {
      let dirty = false;
      this.fans.forEach((fn, i) => {
        const want = this.circuits[fn.c].on ? 24 : 0;
        fn.w += (want - fn.w) * Math.min(1, dt * (want ? 0.6 : 0.3));
        if (fn.w < 0.01 || fn.p.distanceToSquared(p) > 3600) return;
        fn.a += fn.w * dt;
        this.q.setFromAxisAngle(this.up, fn.a);
        this.rotor!.setMatrixAt(i, this.m.compose(fn.p, this.q.premultiply(fn.q), this.one));
        this.q.identity();
        dirty = true;
      });
      if (dirty) this.rotor.instanceMatrix.needsUpdate = true;
    }
    // the two point lights go to the nearest lit fittings around the player (only inside, within 12 m)
    this.poolT -= dt;
    if (this.poolT <= 0) {
      this.poolT = 0.4;
      const cand = this.spots
        .filter((s) => this.circuits[s.c].on && Math.abs(s.p.y - p.y) < 3 && s.p.distanceToSquared(p) < 144)
        .sort((a, b2) => a.p.distanceToSquared(p) - b2.p.distanceToSquared(p));
      this.pool.forEach((l, i) => {
        const s = cand[i];
        if (s) {
          l.position.copy(s.p);
          l.intensity = 6;
        } else l.intensity = 0;
      });
    }
    return msg;
  }
}
