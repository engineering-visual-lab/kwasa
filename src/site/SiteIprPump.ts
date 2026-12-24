import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteTerrain } from './SiteTerrain';
import type { SiteWtp } from './SiteWtp';
import { Batch } from './SiteIntake';

/**
 * IPR pumping station of the Afil Gate WTP, from the drawings
 *   KWSP2-AFIL-IPR-PUM-C-01 .. C-04 (plans at -0.50 / +7.50, sections A-A, B-B, C-C, detail A, scale 1:100 / 1:50),
 *   KWSP2-AWTP-IPR-M-01 .. M-03 (pumps, rising mains, valves) and its place on KWSP2-AWTP-IPR-S-01 (layout of the IPR, 1:800).
 *
 * Model frame: origin at the tower centre, y = level (m), +X into the reservoir (east), -X along the bridge to the west bank,
 * Z along the long side of the tower (10.9 m). The tower stands on the IPR side slope, 11.5 m inside the west sheet pile.
 */
export interface IprPumpAt {
  x: number;
  z: number;
  yaw: number;
}

const RCC = 0xb4b0a6;
const RCC_DARK = 0x8e8a80;
const ROOF_TOP = 0xc8c3b6;
const GRATING = 0x4a4f55;
const STEEL = 0xb9bec4;
const MS = 0x3a3f44;
const PIPE = 0x4a6a8a;
const PUMP = 0x2f5d8a;
const VALVE = 0x2b3a4a;
const WHEEL = 0xc0392b;

// ---- tower (C-01 .. C-04)
const TX = 2.1; // half of 4200 (bridge direction)
const TZ = 5.45; // half of 10900
const WALL = 0.4;
const FLOOR = -4.0; // wet well floor
const RAFT = [-4.5, -4.0, 2.5, 5.85] as const; // bottom, top, half x (5000), half z
const SLAB = [6.9, 7.5] as const; // pump floor slab
const ROOF = 13.6; // top of the roof (thermal & moisture protection concrete)
const COL_Z = [-5.25, -2.15, 2.15, 5.25]; // column lines along Z: 400 | 2700 | 400 | 3900 | 400 | 2700 | 400
const PUMP_Z = [-4.0, -2.0, 2.0, 4.0]; // the four submersible pumps (M-01) and the hatches over them (C-02)
// ---- bridge (C-03, section C-C: 300 | 1500 trough | 400 | 2000 road | 400 | 1500 trough | 300, 6400 wide)
const BW = 3.2;
const BX0 = -2.5; // bridge starts at the outer face of the 800 columns
const BX1 = -16.0; // deck end on the west embankment (pier 10.865 m from the tower)
const RAMP = 8.0; // embankment ramp from the deck (+7.50) down to the site ground (+6.50)
const PIPE_R = 0.205; // DN400 steel
const PIPE_Y = 6.31;
const PIPE_TZ = [-2.5, -1.8, 1.8, 2.5]; // rising mains in the two troughs, matching PUMP_Z
const RISER_X = -0.75;

/** Ground work for the pumping station: the troughs of the bridge are open at the top, so the bank is not drawn inside them. */
export function shapeIprPumpGround(t: SiteTerrain, at: IprPumpAt): void {
  const c = Math.cos(at.yaw);
  const s = Math.sin(at.yaw);
  const cx = (BX1 + 0.3 + BX0) / 2;
  for (const zc of [-2.15, 2.15]) t.dig({ x: at.x + cx * c + zc * s, z: at.z - cx * s + zc * c, yaw: at.yaw, w: BX0 - BX1 - 0.3, d: 1.5 }, 6.0);
}

export class SiteIprPump {
  readonly root = new THREE.Group();
  /** pumps P-1..P-4 (worked at their hatches) and the gate valves GV-1..GV-4 on the bridge, world positions */
  /** where each pump's main goes down into the ground (site): the buried header to the Parshall flume starts here */
  readonly outlets: THREE.Vector3[] = [];
  readonly parts: { tag: string; name: string; kind: 'pump' | 'valve'; at: THREE.Vector3 }[] = [];
  private batch: Batch;
  private f: THREE.Matrix4;

  constructor(
    private at: IprPumpAt,
    physics: PhysicsWorld,
    site: SiteWtp,
  ) {
    this.root.name = 'ipr-pumping-station';
    const R = physics.RAPIER;
    const body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.batch = new Batch(physics, body);
    this.f = new THREE.Matrix4().compose(new THREE.Vector3(at.x, 0, at.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.yaw), new THREE.Vector3(1, 1, 1));
    this.buildWetWell();
    this.buildPumpFloor();
    this.buildSuperstructure();
    this.buildBridge();
    this.buildPumpsAndPipes();
    this.batch.finish(this.root);
    site.label('IPR pumping station', at.x, ROOF + 2.4, at.z);
  }

  private box(cx: number, y0: number, cz: number, w: number, h: number, d: number, color: number, solid = true, tilt = 0): void {
    this.batch.box(this.f, cx, y0, cz, w, h, d, color, solid, tilt);
  }

  /** Box from corner ranges (x0..x1, y0..y1, z0..z1). */
  private span(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number, solid = true): void {
    this.box((x0 + x1) / 2, y0, (z0 + z1) / 2, Math.abs(x1 - x0), y1 - y0, Math.abs(z1 - z0), color, solid);
  }

  /** Looks-only cylinder / torus etc. given in model coordinates. */
  private mesh(g: THREE.BufferGeometry, color: number): void {
    g.applyMatrix4(this.f);
    this.batch.mesh(g, color);
  }

  /** Round bar from a to b (model coordinates). */
  private rod(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number, seg = 14): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.mesh(g, color);
  }

  // ------------------------------------------------------------------ wet well (C-01, C-03, C-04)
  /** Pile raft, RCC walls from the -4.00 floor up to the pump floor, 800 x 400 columns, inlet holes with steel grids. */
  private buildWetWell(): void {
    // 400 x 400 piles under the raft (sections A-A / B-B), driven into the IPR bed
    for (const x of [-2.0, -0.7, 0.7, 2.0]) for (const z of COL_Z) this.box(x, -10.5, z, 0.4, 6.0, 0.4, RCC_DARK);
    const [rb, rt, rx, rz] = RAFT;
    this.span(-rx, rx, rb, rt, -rz, rz, RCC_DARK);
    const y1 = SLAB[0];
    // long walls (x = +-1.9) with the inlet holes 410 x 820 on the reservoir side
    const holes = PUMP_Z.map((z) => ({ a0: z - 0.205, a1: z + 0.205, y0: -3.8, y1: -2.98 }));
    for (const sx of [-1, 1]) {
      const x = sx * (TX - WALL / 2);
      const hs = sx > 0 ? holes : [];
      wallPieces(-TZ, TZ, FLOOR, y1, hs, (a0, a1, p0, p1) => this.span(x - WALL / 2, x + WALL / 2, p0, p1, a0, a1, RCC));
    }
    // end walls
    for (const sz of [-1, 1]) this.span(-TX + WALL, TX - WALL, FLOOR, y1, sz * (TZ - WALL), sz * TZ, RCC);
    // steel grids in the inlet holes (5 cm grid)
    for (const h of holes) {
      for (let y = h.y0 + 0.05; y < h.y1; y += 0.05) this.span(TX - 0.06, TX - 0.04, y, y + 0.008, h.a0, h.a1, MS, false);
      for (let z = h.a0 + 0.05; z < h.a1; z += 0.05) this.span(TX - 0.06, TX - 0.04, h.y0, h.y1, z, z + 0.008, MS, false);
    }
    // 800 x 400 columns, 400 proud of the walls on both faces
    for (const sx of [-1, 1]) for (const z of COL_Z) this.span(sx * (TX - WALL), sx * (TX + WALL), FLOOR, y1, z - 0.2, z + 0.2, RCC);
  }

  // ------------------------------------------------------------------ pump floor +7.50 (C-02, M-02)
  /** 600 slab (+6.90 .. +7.50) with four grating hatches over the pumps, GI pipe railing on the open sides. */
  private buildPumpFloor(): void {
    const [y0, y1] = SLAB;
    const HX = 1.2; // hatch half width along X (2.4 m)
    const HZ = 0.75; // hatch half length along Z (1.5 m)
    this.span(-TX - WALL, -HX, y0, y1, -TZ, TZ, RCC);
    this.span(HX, TX, y0, y1, -TZ, TZ, RCC);
    const cuts = PUMP_Z.map((z) => ({ a0: z - HZ, a1: z + HZ, y0: -1e3, y1: 1e3 }));
    wallPieces(-TZ, TZ, y0, y1, cuts, (a0, a1, p0, p1) => this.span(-HX, HX, p0, p1, a0, a1, RCC));
    for (const z of PUMP_Z) {
      this.span(-HX, HX, y1 - 0.05, y1, z - HZ, z + HZ, GRATING); // walkable grating
      for (let a = -HX + 0.1; a < HX; a += 0.12) this.span(a, a + 0.03, y1, y1 + 0.015, z - HZ + 0.03, z + HZ - 0.03, 0x2c3034, false);
      // MS angle frame round the hatch
      this.span(-HX - 0.06, HX + 0.06, y1, y1 + 0.02, z - HZ - 0.06, z - HZ, MS, false);
      this.span(-HX - 0.06, HX + 0.06, y1, y1 + 0.02, z + HZ, z + HZ + 0.06, MS, false);
    }
    // railing (section B-B): reservoir side, both ends, and the bridge side beside the 6.4 m bridge
    const rail = (x0: number, x1: number, z0: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
      const cx = (x0 + x1) / 2;
      const cz = (z0 + z1) / 2;
      const w = alongX ? len : 0.05;
      const d = alongX ? 0.05 : len;
      this.box(cx, y1 + 0.95, cz, w, 0.05, d, STEEL, false);
      this.box(cx, y1 + 0.5, cz, alongX ? len : 0.04, 0.04, alongX ? 0.04 : len, STEEL, false);
      this.batch.collider(this.f, cx, y1, cz, alongX ? len : 0.05, 1.0, alongX ? 0.05 : len);
      const n = Math.max(1, Math.round(len / 1.5));
      for (let i = 0; i <= n; i++) this.box(x0 + ((x1 - x0) * i) / n, y1, z0 + ((z1 - z0) * i) / n, 0.05, 1.0, 0.05, STEEL, false);
    };
    const e = TX - 0.05;
    const ez = TZ - 0.05;
    rail(e, e, -ez, ez);
    rail(-e, e, -ez, -ez);
    rail(-e, e, ez, ez);
    rail(-e, -e, -ez, -BW);
    rail(-e, -e, BW, ez);
  }

  // ------------------------------------------------------------------ superstructure +7.50 .. +13.60 (C-03, C-04)
  /** Open RCC frame: 400 x 400 columns, 300 x 500 roof beams, roof slab with 500 overhang and protection concrete, MS I-beam hoist. */
  private buildSuperstructure(): void {
    const top = ROOF;
    const prot = 0.15;
    const slab = 0.2;
    const sb = top - prot - slab; // slab bottom
    const bb = sb - 0.5; // beam bottom
    const cx = TX - 0.2;
    for (const sx of [-1, 1]) for (const z of COL_Z) this.span(sx * cx - 0.2, sx * cx + 0.2, SLAB[1], sb, z - 0.2, z + 0.2, RCC);
    for (const sx of [-1, 1]) this.span(sx * cx - 0.15, sx * cx + 0.15, bb, sb, -TZ, TZ, RCC);
    for (const z of COL_Z) this.span(-TX, TX, bb, sb, z - 0.15, z + 0.15, RCC);
    this.span(-TX - 0.5, TX + 0.5, sb, sb + slab, -TZ - 0.5, TZ + 0.5, RCC);
    this.span(-TX - 0.4, TX + 0.4, sb + slab, top, -TZ - 0.4, TZ + 0.4, ROOF_TOP);
    // MS I-beam monorail along the tower over the hatches, chain block hook at +11.50
    const iy = bb; // top of the I-beam under the cross beams
    const ix = 0;
    this.span(ix - 0.08, ix + 0.08, iy - 0.02, iy, -TZ, TZ, MS, false);
    this.span(ix - 0.008, ix + 0.008, iy - 0.28, iy - 0.02, -TZ, TZ, MS, false);
    this.span(ix - 0.08, ix + 0.08, iy - 0.3, iy - 0.28, -TZ, TZ, MS, false);
    const hz = -2.0;
    this.span(ix - 0.14, ix + 0.14, iy - 0.42, iy - 0.3, hz - 0.18, hz + 0.18, 0x8a6d1f, false); // trolley
    this.span(ix - 0.12, ix + 0.12, iy - 0.75, iy - 0.45, hz - 0.12, hz + 0.12, 0xd4a017, false); // chain block
    this.rod(new THREE.Vector3(ix, iy - 0.75, hz), new THREE.Vector3(ix, 11.6, hz), 0.012, MS, 6);
    this.mesh(new THREE.TorusGeometry(0.06, 0.018, 12, 24).translate(ix, 11.55, hz), 0x8a6d1f);
  }

  // ------------------------------------------------------------------ bridge (C-02, C-03, section C-C, detail A)
  /** U-section RCC bridge: 2.0 m road on two 400 webs, 150 x 800 kerbs, a 1.5 m pipe trough each side; ramp down to the site ground. */
  private buildBridge(): void {
    const x0 = BX1;
    const x1 = BX0;
    for (const sz of [-1, 1]) {
      const z = (a: number, b: number): [number, number] => [sz * a, sz * b];
      this.span(x0, x1, 5.5, 6.0, ...z(1.4, BW), RCC); // trough floor
      this.span(x0, x1, 6.0, 7.5, ...z(BW - 0.3, BW), RCC); // outer wall
      this.span(x0, x1, 5.5, 7.0, ...z(1.0, 1.4), RCC); // web
      this.span(x0, -TX, 7.5, 8.3, ...z(1.25, 1.4), RCC); // kerb (detail A)
    }
    this.span(x0, x1, 7.0, 7.5, -1.4, 1.4, RCC); // road slab (the pump floor slab carries it over the columns)
    this.span(x0, x0 + 0.3, 5.5, 7.5, -BW, BW, RCC); // end wall on the embankment
    this.span(x0, -11.0, 5.5, 6.0, -1.0, 1.0, RCC); // closed under the road where it sits in the bank
    // the deck surface (thin dark wearing course) for the look of a road
    this.span(x0, -TX, 7.5, 7.52, -1.25, 1.25, 0x7d7a74, false);
    // embankment ramp, +7.50 down to the site ground
    const t = Math.atan2(1.0, RAMP);
    const T = 1.4;
    const len = Math.hypot(RAMP, 1.0) + 0.1;
    const mx = x0 - RAMP / 2;
    const my = 7.0 + 0.01;
    this.box(mx + Math.sin(t) * (T / 2), my - Math.cos(t) * (T / 2) - T / 2, 0, len, T, 2 * BW, RCC_DARK, true, t);
  }

  // ------------------------------------------------------------------ pumps and rising mains (M-01 .. M-03)
  /** Four submersible pumps on duckfoot bends at -4.00, DN400 risers up to +6.31, out through the bridge troughs with NRV and gate valve each. */
  private buildPumpsAndPipes(): void {
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    PUMP_Z.forEach((pz, i) => {
      const tz = PIPE_TZ[i];
      // duckfoot bend + pump
      this.span(RISER_X - 0.3, RISER_X + 0.3, FLOOR, FLOOR + 0.25, pz - 0.3, pz + 0.3, MS, false);
      this.mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.9, 32).translate(RISER_X + 0.65, FLOOR + 0.45 + 0.1, pz), PUMP);
      this.mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.35, 32).translate(RISER_X + 0.65, FLOOR + 1.12 + 0.1, pz), PUMP);
      this.rod(v(RISER_X + 0.35, FLOOR + 0.45, pz), v(RISER_X, FLOOR + 0.45, pz), 0.15, PUMP);
      // guide rails (2 pipes) up to the hatch
      for (const dz of [-0.18, 0.18]) this.rod(v(RISER_X + 0.35, FLOOR + 0.3, pz + dz), v(RISER_X + 0.35, SLAB[0], pz + dz), 0.025, STEEL, 6);
      // riser
      this.rod(v(RISER_X, FLOOR + 0.25, pz), v(RISER_X, PIPE_Y, pz), PIPE_R, PIPE);
      this.mesh(new THREE.SphereGeometry(PIPE_R * 1.02, 24, 16).translate(RISER_X, PIPE_Y, pz), PIPE);
      if (Math.abs(tz - pz) > 0.01) {
        this.rod(v(RISER_X, PIPE_Y, pz), v(RISER_X, PIPE_Y, tz), PIPE_R, PIPE);
        this.mesh(new THREE.SphereGeometry(PIPE_R * 1.02, 24, 16).translate(RISER_X, PIPE_Y, tz), PIPE);
      }
      // along the bridge trough to the embankment, then down to the header (buried, to the Parshall flume)
      const xe = BX1 + 0.55;
      this.rod(v(RISER_X, PIPE_Y, tz), v(xe, PIPE_Y, tz), PIPE_R, PIPE);
      this.mesh(new THREE.SphereGeometry(PIPE_R * 1.02, 24, 16).translate(xe, PIPE_Y, tz), PIPE);
      this.rod(v(xe, PIPE_Y, tz), v(xe, 5.6, tz), PIPE_R, PIPE);
      this.outlets.push(v(xe, 5.6, tz).applyMatrix4(this.f));
      // flanges
      for (let x = -3.0; x > xe + 0.5; x -= 3.0) this.rod(v(x + 0.02, PIPE_Y, tz), v(x - 0.02, PIPE_Y, tz), PIPE_R + 0.07, PIPE);
      // pipe saddles on the trough floor
      for (let x = -3.5; x > xe; x -= 3.0) this.span(x - 0.12, x + 0.12, 6.0, PIPE_Y - PIPE_R + 0.02, tz - 0.2, tz + 0.2, RCC_DARK, false);
      // non-return valve and gate valve (with its hand wheel)
      const nrv = -4.3;
      const gv = -5.6;
      this.span(nrv - 0.3, nrv + 0.3, PIPE_Y - 0.28, PIPE_Y + 0.3, tz - 0.27, tz + 0.27, VALVE, false);
      this.rod(v(gv + 0.18, PIPE_Y, tz), v(gv - 0.18, PIPE_Y, tz), PIPE_R + 0.09, VALVE);
      this.rod(v(gv, PIPE_Y, tz), v(gv, PIPE_Y + 0.62, tz), 0.03, STEEL, 6);
      this.mesh(new THREE.TorusGeometry(0.17, 0.02, 12, 28).rotateX(Math.PI / 2).translate(gv, PIPE_Y + 0.62, tz), WHEEL);
      this.parts.push({ tag: `P-${i + 1}`, name: 'IPR submersible pump 300 m3/h', kind: 'pump', at: v(RISER_X + 0.65, SLAB[1] + 0.3, pz).applyMatrix4(this.f) });
      this.parts.push({ tag: `GV-${i + 1}`, name: 'Gate valve DN400', kind: 'valve', at: v(gv, PIPE_Y + 0.62, tz).applyMatrix4(this.f) });
      for (const x of [nrv + 0.34, nrv - 0.34, gv + 0.22, gv - 0.22]) this.rod(v(x + 0.02, PIPE_Y, tz), v(x - 0.02, PIPE_Y, tz), PIPE_R + 0.07, PIPE);
    });
  }
}

/** A wall piece along `a` (a0..a1) from y0 to y1, minus its openings; `put(a0, a1, y0, y1)` draws one solid piece. */
function wallPieces(a0: number, a1: number, y0: number, y1: number, holes: { a0: number; a1: number; y0: number; y1: number }[], put: (a0: number, a1: number, y0: number, y1: number) => void): void {
  const hs = holes.filter((h) => h.a1 > a0 && h.a0 < a1).sort((p, q) => p.a0 - q.a0);
  let a = a0;
  for (const h of hs) {
    const h0 = Math.max(a0, h.a0);
    const h1 = Math.min(a1, h.a1);
    if (h0 > a) put(a, h0, y0, y1);
    if (h.y0 > y0) put(h0, h1, y0, Math.min(h.y0, y1));
    if (h.y1 < y1) put(h0, h1, Math.max(h.y1, y0), y1);
    a = Math.max(a, h1);
  }
  if (a < a1) put(a, a1, y0, y1);
}
