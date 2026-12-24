import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { Batch } from './SiteIntake';
import type { SiteWtp } from './SiteWtp';

/**
 * Overhead water tank 400 m3 of the Afil Gate WTP (package 7: KWSP2-STD-OHT-A-01 elevation / section X-X p17, A-02 plan and
 * section Y-Y p18; pipe connection KWSP2-AFIL-CWR-M-05 p111).
 *
 * Staging: 10 RCC columns (450 square) on a ring of R 3800, 36 degrees apart, ring beams every 3.0 m (levels 1..8), the
 * staircase inside (two flights a level), a cantilever platform at level 8 (+24.000). Tank: ring beam +26.100..+27.300, conical
 * bottom to +29.300, gallery slab +29.800 (11700 across), cylindrical wall 10000 inside up to +34.600, dome to +36.163;
 * LWL +29.300, HWL +34.300 (about 393 m3 between). From the level 8 platform a steel stair goes up to the gallery, a caged
 * ladder to the roof.
 *
 * Pipes (M-05): the incoming main from the pump house (TOP 3.70) rises at the column ring into the tank bottom; the overflow
 * pipe from the HWL down and back to the distribution reservoir; the drain off the incoming pipe through a valve to the
 * drainage system. The inlet valve (motorized) and the drain valve sit in a chamber next to the tank.
 *
 * Frame: origin at the tank axis on y = 0 (RL), the ground (FGL) at `gl`; local +x towards the pipes. U shows the water in the
 * tank through the wall and the dome.
 */
const RCC = 0xbdb9b0;
const TANK = 0xe6e1d7; // own mesh: see-through with U
const STEEL = 0x9aa3a8;
const RAIL = 0xd9c23a;
const PIPE = 0x3f6d9a;
const OVER = 0x5c8a5a;
const DARK = 0x4a4f55;

const R_COL = 3.8;
const LEVEL = 3.0;
const TOP_STAGING = 24.0;
const T_BOT = 27.3; // bottom of the cone
const T_GAL = 29.8;
const T_WALL = 34.6;
const T_DOME = 36.163;
export const OHT_LWL = 29.3;
export const OHT_HWL = 34.3;
const RI = 5.0; // inside radius of the wall
const RW = 5.25; // outside

export interface OhtAt {
  x: number;
  z: number;
  yaw: number;
  gl: number;
}

export class SiteOht {
  readonly root = new THREE.Group();
  readonly parts: { tag: string; name: string; kind: 'valve' | 'pump'; at: THREE.Vector3; on: boolean; auto: boolean }[] = [];
  /** the gas cylinders' valve hand wheels turn / the panel lamp shows while the chlorinator doses */
  readonly hooks: Record<string, (f: number, dt: number) => void> = {};
  private B: Batch;
  private f: THREE.Matrix4;
  private water: THREE.Mesh;
  private gl: number;

  constructor(
    readonly at: OhtAt,
    private physics: PhysicsWorld,
    site: SiteWtp,
  ) {
    this.root.name = 'oht';
    this.gl = at.gl;
    this.B = new Batch(physics, physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed()));
    this.f = new THREE.Matrix4().compose(new THREE.Vector3(at.x, 0, at.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), at.yaw), new THREE.Vector3(1, 1, 1));
    this.staging();
    this.stair();
    this.platform();
    this.tank();
    this.pipes();
    this.chlorination(8.0, -6.5);
    this.B.finish(this.root);
    this.root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial | undefined;
      if (m && m.color && m.color.getHex() === TANK) m.userData.ground = true;
    });
    this.water = this.buildWater();
    this.root.add(this.water);
    site.label('Overhead tank 400 m³', at.x, at.gl + T_DOME + 2.5, at.z);
    const k = this.v(8.0, 3.6, -6.5).applyMatrix4(this.f);
    site.label('Portable chlorination room', k.x, k.y + 1.0, k.z);
    this.root.add(this.gasLamp);
  }

  private box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, solid = true): void {
    this.B.box(this.f, (x0 + x1) / 2, this.gl + y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, solid);
  }

  private v(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, this.gl + y, z);
  }

  /** a rod / pipe between two local points (y over the ground), not solid */
  private rod(a: THREE.Vector3, b: THREE.Vector3, r: number, color: number, seg = 8): void {
    const d = b.clone().sub(a);
    const L = d.length();
    if (L < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, L, seg, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    this.B.mesh(g.applyMatrix4(this.f), color);
  }

  /** a box turned by `rot` about y, centre (x, z), from y0 to y1 (over the ground) */
  private rbox(x: number, z: number, rot: number, w: number, d: number, y0: number, y1: number, color: number, solid = true): void {
    const f = this.f.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(1, 1, 1)));
    this.B.box(f, 0, this.gl + y0, 0, w, y1 - y0, d, color, solid);
  }

  /** railing (visual) along a polyline at height h, posts every 1.5 m; with a collider when `wall` */
  private railing(pts: [number, number][], y: number, wall = true): void {
    for (let i = 1; i < pts.length; i++) {
      const [x0, z0] = pts[i - 1];
      const [x1, z1] = pts[i];
      const L = Math.hypot(x1 - x0, z1 - z0);
      for (const h of [0.5, 1.0]) this.rod(this.v(x0, y + h, z0), this.v(x1, y + h, z1), 0.025, RAIL, 6);
      for (let t = 0; t <= L + 1e-3; t += 1.5) {
        const k = L > 0 ? t / L : 0;
        const x = x0 + (x1 - x0) * k;
        const z = z0 + (z1 - z0) * k;
        this.rod(this.v(x, y, z), this.v(x, y + 1.0, z), 0.025, RAIL, 6);
      }
      if (wall) this.coll((x0 + x1) / 2, (z0 + z1) / 2, -Math.atan2(z1 - z0, x1 - x0), L, 0.06, y, y + 1.05);
    }
  }

  /** collider only, a box turned by `rot` about y */
  private coll(x: number, z: number, rot: number, w: number, d: number, y0: number, y1: number): void {
    const f = this.f.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(1, 1, 1)));
    this.B.collider(f, 0, this.gl + y0, 0, w, y1 - y0, d);
  }

  // ------------------------------------------------------------------ staging (p18 plan, section Y-Y)
  private staging(): void {
    // raft (round, top 150 over the ground)
    const raft = new THREE.CylinderGeometry(5.2, 5.2, 0.45, 32);
    raft.translate(0, this.gl - 0.3 + 0.225, 0);
    this.B.mesh(raft.applyMatrix4(this.f), DARK);
    this.box(-3.6, -0.3, -3.6, 3.6, 0.15, 3.6, DARK, true);
    const ang = (i: number) => ((18 + 36 * i) * Math.PI) / 180;
    for (let i = 0; i < 10; i++) {
      const a = ang(i);
      this.rbox(Math.cos(a) * R_COL, Math.sin(a) * R_COL, -a, 0.45, 0.45, 0.15, 26.1, RCC);
    }
    // ring beams 300 x 450 at the levels, between the columns
    for (let L = LEVEL; L <= TOP_STAGING + 1e-3; L += LEVEL)
      for (let i = 0; i < 10; i++) {
        const a0 = ang(i);
        const a1 = ang(i + 1);
        const x0 = Math.cos(a0) * R_COL, z0 = Math.sin(a0) * R_COL, x1 = Math.cos(a1) * R_COL, z1 = Math.sin(a1) * R_COL;
        this.rbox((x0 + x1) / 2, (z0 + z1) / 2, -Math.atan2(z1 - z0, x1 - x0), Math.hypot(x1 - x0, z1 - z0), 0.3, L - 0.45, L, RCC, L > LEVEL);
      }
  }

  // ------------------------------------------------------------------ staircase inside: two flights a level (1.5 m each)
  private stair(): void {
    const N = 10;
    const RISE = LEVEL / 2 / N; // 150
    const RUN = 3.0 / N; // 300
    const A: [number, number] = [-2.45, -1.55]; // up towards +x
    const Bz: [number, number] = [-1.55, -0.65]; // back towards -x
    for (let L = 0; L < TOP_STAGING - 1e-3; L += LEVEL) {
      for (let i = 0; i < N; i++) {
        const y = L + (i + 1) * RISE;
        const x = -1.5 + i * RUN;
        this.box(x, y - 0.12, A[0], x + RUN, y, A[1], RCC);
        const y2 = L + LEVEL / 2 + (i + 1) * RISE;
        const x2 = 1.5 - i * RUN;
        this.box(x2 - RUN, y2 - 0.12, Bz[0], x2, y2, Bz[1], RCC);
      }
      // landings: east at L + 1.5, west at L + 3.0
      this.box(1.5, L + LEVEL / 2 - 0.15, A[0], 2.6, L + LEVEL / 2, Bz[1], RCC);
      this.box(-2.6, L + LEVEL - 0.15, A[0], -1.5, L + LEVEL, Bz[1], RCC);
      // hand rail on the open side of flight A and the outer side of the landings
      this.rod(this.v(-1.5, L + 1.0, A[0]), this.v(1.5, L + LEVEL / 2 + 1.0, A[0]), 0.025, STEEL, 6);
      this.rod(this.v(1.5, L + LEVEL / 2 + 1.0, Bz[1]), this.v(-1.5, L + LEVEL + 1.0, Bz[1]), 0.025, STEEL, 6);
      this.B.collider(this.f, 2.6, this.gl + L + LEVEL / 2, (A[0] + Bz[1]) / 2, 0.06, 1.0, Bz[1] - A[0]);
    }
  }

  // ------------------------------------------------------------------ level 8 floor, the cantilever platform, the steel stair up to the gallery
  private platform(): void {
    const y = TOP_STAGING;
    this.box(-2.6, y - 0.15, -0.65, 3.9, y, 0.7, RCC);
    this.box(-2.6, y - 0.15, 0.7, 2.6, y, 2.4, RCC);
    // platform outside (p17: braced cantilever on the +x side)
    this.box(3.9, y - 0.15, -0.7, 7.0, y, 2.2, STEEL);
    for (const z of [-0.6, 2.1]) this.rod(this.v(3.8, y - 3.0, z), this.v(6.9, y - 0.15, z), 0.06, STEEL);
    this.railing([[3.9, -0.7], [7.0, -0.7], [7.0, 2.2]], y);
    this.railing([[6.0, 2.2], [3.9, 2.2]], y);
    // steel stair: flight 1 along +z on x 6.0..6.8 up to a landing, flight 2 back on x 6.8..7.6 to the gallery level
    const n = 12;
    const H1 = (T_GAL - y) / 2;
    const run = 2.6 / n;
    for (let i = 0; i < n; i++) {
      const y1 = y + ((i + 1) * H1) / n;
      this.box(6.0, y1 - 0.05, 2.2 + i * run, 6.8, y1, 2.2 + (i + 1) * run, STEEL);
      const y2 = y + H1 + ((i + 1) * H1) / n;
      this.box(6.8, y2 - 0.05, 4.8 - (i + 1) * run, 7.6, y2, 4.8 - i * run, STEEL);
    }
    this.box(6.0, y + H1 - 0.08, 4.8, 7.6, y + H1, 5.8, STEEL);
    this.railing([[6.0, 4.8], [6.0, 5.8], [7.6, 5.8], [7.6, 4.8]], y + H1);
    this.rod(this.v(6.0, y + 1.0, 2.2), this.v(6.0, y + H1 + 1.0, 4.8), 0.025, RAIL, 6);
    this.rod(this.v(7.6, y + H1 + 1.0, 4.8), this.v(7.6, T_GAL + 1.0, 2.2), 0.025, RAIL, 6);
    this.B.collider(this.f, 7.63, this.gl + y + H1, 3.5, 0.06, H1 + 1.0, 2.6);
    this.box(5.6, T_GAL - 0.08, 1.2, 7.6, T_GAL, 2.2, STEEL);
    this.railing([[7.6, 2.2], [7.6, 1.2], [6.23, 1.21]], T_GAL);
    this.railing([[5.93, 2.28], [6.8, 2.2]], T_GAL);
    // posts down to the platform
    for (const [x, z] of [[6.0, 4.8], [7.6, 5.8], [7.6, 1.2]] as const) this.rod(this.v(x, y, z), this.v(x, x === 6.0 ? y + H1 : T_GAL, z), 0.05, STEEL);
  }

  // ------------------------------------------------------------------ tank (p17 section X-X)
  private tank(): void {
    const g = this.gl;
    // ring beam under the tank with openings, the conical bottom, the wall, the dome (lathe profiles)
    const lathe = (pts: [number, number][], color: number) => {
      const geo = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, g + y)), 48);
      this.B.mesh(geo.applyMatrix4(this.f), color);
    };
    lathe([[3.4, 26.1], [4.2, 26.1], [4.2, 27.3], [3.4, 27.3], [3.4, 26.1]], RCC);
    lathe([[0.01, 27.3], [4.2, 27.3], [5.85, T_GAL - 0.5], [6.4, T_GAL - 0.5], [6.4, T_GAL], [RW, T_GAL]], TANK);
    lathe([[RW, T_GAL], [RW, T_WALL], [RW + 0.25, T_WALL], [RW + 0.25, T_WALL + 0.3], [RW, T_WALL + 0.3]], TANK);
    const dome: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const r = RW * (1 - i / 12);
      dome.push([Math.max(0.01, r), T_WALL + 0.3 + (T_DOME - T_WALL - 0.3) * (1 - (r / RW) ** 2)]);
    }
    lathe(dome, TANK);
    // inside face (shows with U as the tank lining)
    lathe([[RI, T_GAL], [RI, T_WALL]], 0xa8c4cf);
    // vent and manhole on the dome
    const vent = new THREE.CylinderGeometry(0.15, 0.15, 0.9, 20);
    vent.translate(0, g + T_DOME + 0.45, 0);
    this.B.mesh(vent.applyMatrix4(this.f), STEEL);
    const cap = new THREE.ConeGeometry(0.35, 0.3, 10);
    cap.translate(0, g + T_DOME + 1.0, 0);
    this.B.mesh(cap.applyMatrix4(this.f), STEEL);
    this.rbox(0, -2.5, 0, 0.9, 0.9, T_DOME - 0.45, T_DOME - 0.2, STEEL, false);
    // dome railing on the ring beam
    const ring: [number, number][] = [];
    for (let i = 0; i <= 32; i++) ring.push([Math.cos((i / 32) * Math.PI * 2) * (RW + 0.15), Math.sin((i / 32) * Math.PI * 2) * (RW + 0.15)]);
    this.railing(ring, T_WALL + 0.3, false);
    // gallery railing on the outer edge, open where the steel stair landing joins (local angle 11..21 degrees)
    const gal: [number, number][] = [];
    for (let i = 0; i <= 36; i++) {
      const a = (21 + (i / 36) * 350) * (Math.PI / 180);
      gal.push([Math.cos(a) * 6.35, Math.sin(a) * 6.35]);
    }
    this.railing(gal, T_GAL);
    // caged ladder from the gallery to the roof ring (-x side of the stair landing)
    const lx = RW + 0.35;
    for (const dz of [-0.25, 0.25]) this.rod(this.v(lx, T_GAL, 0.9 + dz), this.v(lx, T_WALL + 1.2, 0.9 + dz), 0.025, STEEL, 6);
    for (let y = T_GAL + 0.3; y < T_WALL + 0.3; y += 0.3) this.rod(this.v(lx, y, 0.65), this.v(lx, y, 1.15), 0.015, STEEL, 4);
    for (let y = T_GAL + 2.2; y < T_WALL + 1.2; y += 0.8) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 8; i++) {
        const a = -Math.PI / 2 + (i / 8) * Math.PI;
        pts.push(this.v(lx + Math.cos(a) * 0.4, y, 0.9 + Math.sin(a) * 0.4));
      }
      for (let i = 1; i < pts.length; i++) this.rod(pts[i - 1], pts[i], 0.015, STEEL, 4);
    }
    // colliders: the tank body, the gallery ring
    const R = this.physics.RAPIER;
    const c = new THREE.Vector3(0, 0, 0).applyMatrix4(this.f);
    const body = this.physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.physics.world.createCollider(R.ColliderDesc.cylinder((T_WALL + 0.3 - 26.1) / 2, RW).setTranslation(c.x, g + (T_WALL + 0.3 + 26.1) / 2, c.z), body);
    this.physics.world.createCollider(R.ColliderDesc.cone((T_DOME - T_WALL - 0.3) / 2, RW).setTranslation(c.x, g + (T_DOME + T_WALL + 0.3) / 2, c.z), body);
    for (let i = 0; i < 24; i++) {
      const a = ((i + 0.5) / 24) * Math.PI * 2;
      this.coll(Math.cos(a) * 5.85, Math.sin(a) * 5.85, -a + Math.PI / 2, 1.65, 1.3, T_GAL - 0.5, T_GAL);
    }
  }

  // ------------------------------------------------------------------ pipe connection (M-05 p111)
  private pipes(): void {
    const top = 3.7; // RL of the pipe tops in the ground
    const r3 = 0.16;
    const r2 = 0.11;
    const d = (y: number, r: number) => y - this.gl - r; // pipe centre for a TOP level (RL) as local y
    // incoming main: from the pump house side (+x) at TOP 3.70, the valve chamber, up the column ring into the tank bottom
    const xi = 2.1;
    const zi = 2.6;
    const yi = d(top, r3);
    this.rod(this.v(16, yi, zi), this.v(xi, yi, zi), r3, PIPE, 14);
    this.rod(this.v(xi, yi, zi), this.v(xi, 27.6, zi), r3, PIPE, 14);
    this.rod(this.v(xi, 27.6, zi), this.v(1.2, 28.0, zi * 0.5), r3, PIPE, 14);
    for (let y = 3; y < 26; y += LEVEL) this.rbox(xi + 0.25, zi, 0, 0.35, 0.2, y - 0.6, y - 0.45, STEEL, false); // clamps on the beams
    // overflow: bell mouth at the HWL inside, down beside the inlet and back to the reservoir
    const xo = 2.6;
    const zo = 1.5;
    const yo = d(top, r3);
    this.rod(this.v(0.8, OHT_HWL, 0.5), this.v(0.8, 28.2, 0.5), r3, OVER, 14);
    const bell = new THREE.CylinderGeometry(0.32, r3, 0.3, 28, 1, true);
    bell.translate(0.8, this.gl + OHT_HWL + 0.15, 0.5);
    this.B.mesh(bell.applyMatrix4(this.f), OVER);
    this.rod(this.v(0.8, 28.2, 0.5), this.v(xo, 27.8, zo), r3, OVER, 14);
    this.rod(this.v(xo, 27.8, zo), this.v(xo, yo, zo), r3, OVER, 14);
    this.rod(this.v(xo, yo, zo), this.v(16, yo, zo), r3, OVER, 14);
    // drain: off the incoming pipe 1.0 m over the ground (p111 section) through the drain valve to the drainage system
    const yd = d(top, r2);
    this.rod(this.v(xi, 1.0, zi), this.v(xi + 0.8, 1.0, zi), r2, PIPE, 10);
    this.rod(this.v(xi + 0.8, 1.0, zi), this.v(xi + 0.8, yd, zi), r2, PIPE, 10);
    this.rod(this.v(xi + 0.8, yd, zi), this.v(xi + 0.8, yd, 3.6), r2, PIPE, 10);
    this.rod(this.v(xi + 0.8, yd, 3.6), this.v(16, yd, 3.6), r2, PIPE, 10);
    // valve chamber (RCC, cover slab at the ground) with the motorized inlet valve and the drain valve
    const vx = 5.6;
    this.box(vx - 1.2, -0.05, 1.2, vx + 1.2, 0.12, 4.4, RCC);
    this.rbox(vx, zi, 0, 0.6, 0.6, yi - 0.5, yi + 0.5, 0x2b3a4a, false); // inlet BFV body
    this.rbox(vx, zi, 0, 0.45, 0.45, 0.12, 0.62, 0xc8a020, false); // actuator over the cover
    this.rbox(vx, 3.6, 0, 0.4, 0.4, yd - 0.3, yd + 0.3, 0x2b3a4a, false); // drain valve
    this.rod(this.v(vx, yd, 3.6), this.v(vx, 0.9, 3.6), 0.03, STEEL, 6); // extension spindle
    const wheel = new THREE.TorusGeometry(0.22, 0.025, 12, 32);
    wheel.rotateX(Math.PI / 2);
    wheel.translate(vx, this.gl + 0.9, 3.6);
    this.B.mesh(wheel.applyMatrix4(this.f), 0xc0302a);
    this.parts.push({ tag: 'OHT-IV', name: 'OHT inlet motorized BFV DN300', kind: 'valve', at: this.v(vx, 1.0, zi).applyMatrix4(this.f), on: true, auto: true });
    this.parts.push({ tag: 'OHT-DV', name: 'OHT drain valve DN200 (manual)', kind: 'valve', at: this.v(vx, 1.2, 3.6).applyMatrix4(this.f), on: false, auto: false });
  }

  // ------------------------------------------------------------------ portable chlorination room (KWSP2-STD-CHL-M-01 p114)
  /**
   * SS 304 kiosk 2.6 x 2.8 m on a plinth, door on the +x side, exhaust fan at the back; inside three chlorine cylinders on a
   * gas header (flexible connectors, ball valves, pressure gauge), the vacuum regulator, the automatic gas control valve panel
   * and the online analyser; the chlorine solution line goes down to the injection point on the distribution main (from the
   * CWR, to the DMA), the water sample point at least 9 m downstream. Centre (cx, cz) in the frame.
   */
  private chlorination(cx: number, cz: number): void {
    const SS = 0xc9ced2;
    const W = 1.3; // half width (x)
    const D = 1.4; // half depth (z)
    const H = 2.8;
    const P0 = 0.3;
    const t = 0.06;
    this.box(cx - W - 0.3, -0.1, cz - D - 0.3, cx + W + 0.3, P0, cz + D + 0.3, RCC);
    this.box(cx - W, P0, cz - D, cx - W + t, P0 + H, cz + D, SS); // back
    this.box(cx - W, P0, cz - D, cx + W, P0 + H, cz - D + t, SS);
    this.box(cx - W, P0, cz + D - t, cx + W, P0 + H, cz + D, SS);
    // front with the door (900 x 2100), the door leaf stands open
    this.box(cx + W - t, P0, cz - D, cx + W, P0 + H, cz - 0.45, SS);
    this.box(cx + W - t, P0, cz + 0.45, cx + W, P0 + H, cz + D, SS);
    this.box(cx + W - t, P0 + 2.1, cz - 0.45, cx + W, P0 + H, cz + 0.45, SS);
    this.rbox(cx + W + 0.45, cz + 0.45 + 0.02, 0, 0.9, 0.04, P0, P0 + 2.1, 0xb4babf, false);
    this.box(cx - W - 0.15, P0 + H, cz - D - 0.15, cx + W + 0.15, P0 + H + 0.12, cz + D + 0.15, SS);
    // exhaust fan on the back wall (low: chlorine is heavier than air), louvre
    const fan = new THREE.CylinderGeometry(0.25, 0.25, 0.08, 32);
    fan.rotateZ(Math.PI / 2);
    fan.translate(cx - W - 0.04, this.gl + P0 + 2.2, cz);
    this.B.mesh(fan.applyMatrix4(this.f), DARK);
    // three cylinders along the back wall, the header, connectors
    const GREEN = 0x3c9a4a;
    for (let i = 0; i < 3; i++) {
      const z = cz - 0.8 + i * 0.5;
      const c = new THREE.CylinderGeometry(0.13, 0.13, 1.35, 28);
      c.translate(cx - W + 0.3, this.gl + P0 + 0.675, z);
      this.B.mesh(c.applyMatrix4(this.f), GREEN);
      const top = new THREE.SphereGeometry(0.13, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2);
      top.translate(cx - W + 0.3, this.gl + P0 + 1.35, z);
      this.B.mesh(top.applyMatrix4(this.f), GREEN);
      this.rod(this.v(cx - W + 0.3, P0 + 1.5, z), this.v(cx - W + 0.3, P0 + 1.85, z), 0.012, 0x777777, 6);
      this.rbox(cx - W + 0.3, z, 0, 0.06, 0.06, P0 + 1.45, P0 + 1.55, 0xc8a020, false);
    }
    this.rod(this.v(cx - W + 0.3, P0 + 1.85, cz - 0.9), this.v(cx - W + 0.3, P0 + 1.85, cz + 0.7), 0.02, 0x2c5fd0, 6);
    this.rod(this.v(cx - W + 0.3, P0 + 1.85, cz + 0.7), this.v(cx - W + 0.9, P0 + 1.85, cz + 0.9), 0.02, 0x2c5fd0, 6);
    // vacuum regulator, gas control valve panel, analyser on the side wall (+z)
    this.rbox(cx - W + 0.95, cz + D - 0.15, 0, 0.25, 0.18, P0 + 1.55, P0 + 1.9, 0xeeeeee, false);
    this.rbox(cx - W + 0.95, cz + D - 0.15, 0, 0.45, 0.2, P0 + 0.9, P0 + 1.45, 0xc0302a, false);
    this.rbox(cx - W + 1.6, cz + D - 0.15, 0, 0.4, 0.2, P0 + 0.5, P0 + 0.95, 0xc0302a, false);
    this.gasLamp.position.copy(this.v(cx - W + 0.95, P0 + 1.5, cz + D - 0.27).applyMatrix4(this.f));
    this.hooks['CL-1'] = (f) => {
      (this.gasLamp.material as THREE.MeshBasicMaterial).color.setHex(f > 0.5 ? 0x33ff66 : 0x553333);
    };
    // chlorine gas sensor on the back wall, low
    this.rbox(cx - W + 0.1, cz + 0.9, 0, 0.08, 0.15, P0 + 0.3, P0 + 0.5, 0xf0e040, false);
    // solution line: down the side wall, through the plinth, to the injection point on the distribution main (buried, U)
    const main = 3.7 - this.gl - 0.21; // DN400 at TOP 3.70
    const sx = cx - W + 1.9;
    const sz = cz + D - 0.12;
    this.rod(this.v(cx - W + 0.95, P0 + 0.9, sz), this.v(sx, P0 + 0.9, sz), 0.02, 0x2c5fd0, 6);
    this.rod(this.v(sx, P0 + 0.9, sz), this.v(sx, main + 0.21, sz), 0.02, 0x2c5fd0, 6);
    this.rod(this.v(sx, main + 0.21, sz), this.v(sx, main + 0.21, cz + 4.0), 0.02, 0x2c5fd0, 6);
    // the main along z (from the CWR at -z, to the DMA at +z), injection at cz + 4.0, sample point 9 m further
    this.rod(this.v(sx, main, cz - 12), this.v(sx, main, cz + 18), 0.21, 0x7a3a8a, 16);
    const inj = new THREE.SphereGeometry(0.07, 16, 12);
    inj.translate(sx, this.gl + main + 0.25, cz + 4.0);
    this.B.mesh(inj.applyMatrix4(this.f), 0x2c5fd0);
    this.rod(this.v(sx, main + 0.2, cz + 13.0), this.v(sx, 0.9, cz + 13.0), 0.02, 0xaaaaaa, 6);
    this.rbox(sx, cz + 13.0, 0, 0.12, 0.12, 0.85, 0.95, 0xc0302a, false); // sample tap
    this.rbox(sx, cz + 13.0, 0, 0.5, 0.5, -0.05, 0.08, RCC, false);
    this.parts.push({ tag: 'CL-1', name: 'Gas chlorinator (vacuum regulator + auto control panel)', kind: 'pump', at: this.v(cx + W + 0.4, 1.3, cz).applyMatrix4(this.f), on: false, auto: true });
  }

  private gasLamp = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshBasicMaterial({ color: 0x553333 }));

  // ------------------------------------------------------------------ water (level from the plant balance)
  private buildWater(): THREE.Mesh {
    const g = new THREE.CircleGeometry(RI - 0.02, 40);
    g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x2a6f95, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.85 }));
    m.matrixAutoUpdate = false;
    m.name = 'oht-water';
    this.setLevel(32, m);
    return m;
  }

  /** Water level over the ground (LWL 29.30 .. HWL 34.30; under the LWL the cone empties to 27.3). */
  setLevel(level: number, m = this.water): void {
    const y = Math.max(T_BOT + 0.05, Math.min(OHT_HWL + 0.05, level));
    m.visible = level > T_BOT + 0.05;
    m.matrix.copy(this.f).multiply(new THREE.Matrix4().makeTranslation(0, this.gl + y, 0));
    m.matrixWorldNeedsUpdate = true;
  }
}
