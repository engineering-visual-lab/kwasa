import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { Batch } from './SiteIntake';
import type { SiteLights } from './SiteLights';
import type { SiteWtp, WtpStructure } from './SiteWtp';

/**
 * Mechanical fit-out of the chemical / chlorine building under the Parshall flume and of the Water ATM:
 *  - chemical room (KWSP2-AWTP-CF-M-01 plan, CF-M-02 section A-A, PDF p150-151): four fibre-glass chemical preparation tanks with
 *    top-mounted mixers along the 600 working platform, four diaphragm dosing pumps on plinths, suction with ball valves, the
 *    feeding lines along the wall and up to the Parshall flume, service water from the overhead (backwash) tank, overflow / drain
 *    lines to the SS-304L grating surface drain;
 *  - chlorine room (KWSP2-AWTP-CS-M-01 / -02, p152-153): three chlorinator trains, each three 68 kg chlorine cylinders on a
 *    weighing scale with flex connectors to a header, ball valve, pressure gauge, vacuum regulator, automatic gas control valve
 *    panel and ejector; the online analyser; two booster pumps with suction / delivery valves and expansion joints on the service
 *    water line, chlorine solution to the distribution main;
 *  - Water ATM (KWSP2-AWTP-WA-M-01, p154): 5.0 x 5.0 m room: raw water tank, feed pump, three multimedia / carbon filter vessels,
 *    RO system, treated water tank, UV system and the water dispenser through the wall.
 * The chemical / chlorine rooms are in the SketchUp block (model coordinates: x from the filter end, z across, y from +6.80);
 * the room walls are the model's. The Water ATM room is drawn here (it replaces the plain block of the layout).
 */

const FRP = 0xd8d0b8;
const MOTOR = 0x2f6fa8;
const PUMP = 0x3a7fc0;
const PVC_BLUE = 0x3d5fc4; // service water / suction
const PVC_RED = 0xc23b32; // chemical feeding
const GREY = 0x8d969c;
const STEEL = 0xa9b1b8;
const CL2 = 0x4f8f3c; // chlorine cylinders (green)
const PANEL = 0xd65a4a;
const SS = 0xc9ced3;
const PLASTER = 0xe9e3d6;

export class SiteChemical {
  readonly root = new THREE.Group();
  private B: Batch;
  private spin: THREE.Object3D[] = [];
  private pulse: THREE.Object3D[] = [];
  /** running 0..1 of each mixer / dosing pump (set by the plant control) */
  readonly spinOn: number[] = [];
  readonly pulseOn: number[] = [];
  /** dosing pumps DP-1..4, mixers MX-1..4, booster pumps BP-1/2 (world positions) */
  readonly parts: { tag: string; name: string; kind: 'pump' | 'mixer'; at: THREE.Vector3 }[] = [];
  private t = 0;
  private fm: THREE.Matrix4;
  private fa?: THREE.Matrix4;

  constructor(model: THREE.Object3D, physics: PhysicsWorld, site: SiteWtp, atm?: WtpStructure, pad = 6.5) {
    this.root.name = 'chemical-mech';
    this.B = new Batch(physics, physics.world.createRigidBody(physics.RAPIER.RigidBodyDesc.fixed()));
    model.updateMatrix();
    const f = model.matrix.clone();
    this.fm = f;
    this.chemicalRoom(f);
    this.chlorineRoom(f);
    if (atm) this.waterAtm(atm, pad, site);
    this.B.finish(this.root);
  }

  // ------------------------------------------------------------------ helpers (all in the frame f)
  private box(f: THREE.Matrix4, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: number, solid = false): void {
    this.B.box(f, (x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, color, solid);
  }

  /** Vertical cylinder (centre x, z), y0 .. y1. */
  private cyl(f: THREE.Matrix4, x: number, z: number, y0: number, y1: number, r: number, color: number, seg = 16): void {
    const g = new THREE.CylinderGeometry(r, r, y1 - y0, seg);
    g.translate(x, (y0 + y1) / 2, z);
    this.B.mesh(g.applyMatrix4(f), color);
  }

  /** Pipe through the points (x, y, z) in frame f, radius r, with a little elbow ball at each bend. */
  private pipe(f: THREE.Matrix4, pts: [number, number, number][], r: number, color: number): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = new THREE.Vector3(...pts[i]);
      const b = new THREE.Vector3(...pts[i + 1]);
      const L = a.distanceTo(b);
      if (L < 1e-3) continue;
      const g = new THREE.CylinderGeometry(r, r, L, 16, 1, true);
      g.translate(0, L / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      this.B.mesh(g.applyMatrix4(f), color);
      if (i > 0) {
        const s = new THREE.SphereGeometry(r * 1.15, 16, 12);
        s.translate(a.x, a.y, a.z);
        this.B.mesh(s.applyMatrix4(f), color);
      }
    }
  }

  /** Inline valve (ball / gate) on a pipe at (x, y, z): body and a handle, `ax` = pipe direction. */
  private valve(f: THREE.Matrix4, x: number, y: number, z: number, r: number, ax: 'x' | 'y' | 'z', color = 0x2d2f33, handle = 0xd23a2a): void {
    const L = r * 3.2;
    const s = r * 2.2;
    const [w, h, d] = ax === 'x' ? [L, s, s] : ax === 'y' ? [s, L, s] : [s, s, L];
    this.B.box(f, x, y - h / 2, z, w, h, d, color, false);
    this.B.box(f, x, y + s / 2, z, ax === 'x' ? r * 0.6 : r * 3.5, r * 0.5, ax === 'x' ? r * 3.5 : r * 0.6, handle, false);
  }

  /** A part that turns (mixer shaft and coupling): its own mesh, turned in update(). */
  private spinner(f: THREE.Matrix4, x: number, y: number, z: number, r: number, h: number, color: number): void {
    const g = new THREE.CylinderGeometry(r, r, h, 12);
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color }));
    const p = new THREE.Vector3(x, y + h / 2, z).applyMatrix4(f);
    m.position.copy(p);
    m.quaternion.setFromRotationMatrix(f);
    this.root.add(m);
    this.spin.push(m);
  }

  // ------------------------------------------------------------------ chemical room (CF-M-01 / -02)
  private chemicalRoom(f: THREE.Matrix4): void {
    // room: x 47.20 (block wall) .. 51.70 (outer wall), z -20.85 .. -11.90, floor 0; working platform x 47.20 .. 48.30 at +0.60
    const tanks = [-18.67, -17.17, -15.66, -14.08];
    const TX = 49.05; // tank centres, next to the platform
    const R = 0.55; // fibre-glass tanks Ø1100
    const H = 1.65;
    for (const z of tanks) {
      // tank on a 100 plinth, conical lid, top bridge with the mixer motor and gearbox (section A-A)
      this.box(f, TX - R - 0.05, 0, z - R - 0.05, TX + R + 0.05, 0.1, z + R + 0.05, 0xb7b2a6, true);
      this.cyl(f, TX, z, 0.1, 0.1 + H, R, FRP, 24);
      this.cyl(f, TX, z, 0.1 + H, 0.1 + H + 0.04, R + 0.03, 0xc8c0a6, 24); // rim
      this.box(f, TX - R, 0.14 + H, z - 0.06, TX + R, 0.22 + H, z + 0.06, GREY); // mixer bridge (channel)
      this.cyl(f, TX, z, 0.22 + H, 0.42 + H, 0.11, 0x40464c, 12); // gearbox
      this.cyl(f, TX, z, 0.42 + H, 0.72 + H, 0.13, MOTOR, 12); // motor
      this.cyl(f, TX, z, 0.72 + H, 0.76 + H, 0.1, 0x22272b, 12); // fan cowl
      this.spinner(f, TX, 0.1 + H - 0.05, z, 0.025, 0.2, 0x2a2e33); // shaft into the tank (turns)
      this.parts.push({ tag: `MX-${tanks.indexOf(z) + 1}`, name: 'Chemical tank mixer', kind: 'mixer', at: new THREE.Vector3(TX, 0.6 + 0.9, z).applyMatrix4(f) });
      // level gauge tube and the outlet near the bottom with a ball valve (BV)
      this.pipe(f, [[TX + R + 0.03, 0.3, z - 0.25], [TX + R + 0.03, 0.1 + H - 0.1, z - 0.25]], 0.012, 0xe6eef2);
      this.pipe(f, [[TX + R, 0.25, z], [TX + R + 0.35, 0.25, z]], 0.025, PVC_BLUE);
      this.valve(f, TX + R + 0.2, 0.25, z, 0.03, 'x', 0x2d2f33, 0x3a64d8);
      // overflow near the top, down to the floor drain along the outer wall
      this.pipe(f, [[TX, 0.1 + H - 0.15, z + R], [TX, 0.1 + H - 0.15, z + R + 0.12], [TX, 0.05, z + R + 0.12], [51.45, 0.05, z + R + 0.12]], 0.02, 0xdedede);
    }
    // ladder-free working platform: SS hand rail on its open side (the platform itself is the model's)
    for (const z of [-19.86, -13.65]) this.pipe(f, [[48.3, 0.6, z], [48.3, 1.5, z]], 0.02, SS);
    this.pipe(f, [[48.3, 1.5, -19.86], [48.3, 1.5, -13.65]], 0.022, SS);
    this.pipe(f, [[48.3, 1.05, -19.86], [48.3, 1.05, -13.65]], 0.018, SS);
    // diaphragm dosing pumps (02) on plinths, suction from the tanks, delivery to the feeding header
    const pumps = [-18.29, -17.27, -15.36, -14.35];
    const PX = 50.65;
    pumps.forEach((z, i) => {
      this.box(f, PX - 0.3, 0, z - 0.22, PX + 0.3, 0.15, z + 0.22, 0xb7b2a6, true);
      this.box(f, PX - 0.18, 0.15, z - 0.12, PX + 0.08, 0.42, z + 0.12, PUMP); // drive housing
      this.cyl(f, PX + 0.15, z, 0.18, 0.4, 0.09, 0x1e2b38, 12); // diaphragm head
      this.cyl(f, PX - 0.05, z, 0.42, 0.62, 0.08, MOTOR, 12); // motor
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), new THREE.MeshLambertMaterial({ color: 0xd8d8d8 }));
      head.position.copy(new THREE.Vector3(PX + 0.26, 0.29, z).applyMatrix4(f));
      this.root.add(head);
      this.pulse.push(head);
      this.parts.push({ tag: `DP-${i + 1}`, name: 'Diaphragm dosing pump', kind: 'pump', at: new THREE.Vector3(PX, 0.7, z).applyMatrix4(f) });
      // suction: tank outlet -> pump
      const tz = tanks[i];
      this.pipe(f, [[TX + R + 0.35, 0.25, tz], [PX + 0.15, 0.25, tz], [PX + 0.15, 0.25, z]], 0.02, PVC_BLUE);
      // delivery: up and to the feeding header on the outer wall
      this.pipe(f, [[PX + 0.15, 0.4, z], [PX + 0.15, 1.9, z], [51.4, 1.9, z]], 0.016, PVC_RED);
      this.valve(f, PX + 0.15, 1.2, z, 0.02, 'y', 0x2d2f33, 0xd23a2a);
    });
    // feeding header along the outer wall, out at the platform end and up through the slab to the Parshall flume (+6.34)
    this.pipe(f, [[51.4, 1.9, -13.8], [51.4, 1.9, -20.5], [49.0, 1.9, -20.5], [49.0, 4.0, -20.5], [49.0, 4.0, -18.6], [49.0, 6.35, -18.6]], 0.02, PVC_RED);
    this.pipe(f, [[51.48, 2.1, -13.8], [51.48, 2.1, -20.6], [48.8, 2.1, -20.6], [48.8, 4.0, -20.6], [48.8, 4.0, -18.5], [48.8, 6.35, -18.5]], 0.02, PVC_RED); // stand-by line
    // service water from the overhead backwash tank to the tanks (ball valve over each)
    this.pipe(f, [[47.35, 3.4, -11.95], [47.35, 3.4, -20.6]], 0.025, PVC_BLUE);
    for (const z of tanks) {
      this.pipe(f, [[47.35, 3.4, z], [TX - 0.15, 3.4, z], [TX - 0.15, 0.1 + H + 0.25, z]], 0.018, PVC_BLUE);
      this.valve(f, TX - 0.15, 2.6, z, 0.022, 'y', 0x2d2f33, 0x3a64d8);
    }
    // SS-304L grating over the surface drain along the outer wall
    for (let z = -20.75; z < -12.0; z += 0.5) this.box(f, 51.35, 0, z, 51.69, 0.02, z + 0.48, SS);
    // chemical stock: alum / lime bags on a pallet by the partition
    this.box(f, 49.2, 0, -12.9, 50.6, 0.12, -12.0, 0x8a6a45, true);
    for (let k = 0; k < 6; k++) this.box(f, 49.25 + (k % 3) * 0.45, 0.12 + Math.floor(k / 3) * 0.18, -12.85, 49.68 + (k % 3) * 0.45, 0.29 + Math.floor(k / 3) * 0.18, -12.05, 0xe8e2d0, true);
  }

  // ------------------------------------------------------------------ chlorine room (CS-M-01 / -02)
  private chlorineRoom(f: THREE.Matrix4): void {
    // room: x 47.20 .. 51.70, z -26.56 .. -21.35; three trains (rows) of three cylinders against the block wall
    const rows = [-25.83, -24.78, -23.77];
    const cx = [48.49, 48.89, 49.28];
    for (const z of rows) {
      // weighing scale under the cylinders
      this.box(f, 48.2, 0, z - 0.25, 49.55, 0.08, z + 0.25, 0x5b8f3a, true);
      for (const x of cx) {
        this.cyl(f, x, z, 0.08, 1.45, 0.15, CL2, 16);
        this.cyl(f, x, z, 1.45, 1.55, 0.09, CL2, 12); // shoulder
        this.cyl(f, x, z, 1.55, 1.68, 0.04, 0x9a8c55, 8); // valve + hood
        // flex connector to the header
        this.pipe(f, [[x, 1.68, z], [x, 1.85, z], [x + 0.04, 1.95, z]], 0.008, 0x6db0d6);
      }
      // header, ball valve, PG, vacuum regulator, automatic gas control valve panel, ejector (left to right, p152)
      this.pipe(f, [[48.3, 1.95, z], [50.6, 1.95, z]], 0.015, 0x6db0d6);
      this.valve(f, 49.7, 1.95, z, 0.018, 'x');
      this.cyl(f, 49.85, z, 1.95, 2.08, 0.012, 0x777777, 6);
      this.cyl(f, 49.85, z, 2.08, 2.1, 0.04, 0xd03aa0, 12); // gauge
      this.box(f, 50.05, 1.75, z - 0.12, 50.3, 2.1, z + 0.12, PANEL); // vacuum regulator
      this.box(f, 50.45, 1.3, z - 0.18, 50.62, 1.85, z + 0.18, PANEL); // gas control valve panel (wall)
      this.cyl(f, 50.95, z, 1.0, 1.25, 0.06, 0xe0e0e0, 10); // ejector
      this.pipe(f, [[50.62, 1.5, z], [50.95, 1.5, z], [50.95, 1.25, z]], 0.012, 0x6db0d6);
    }
    // chlorine solution / motive water header along the outer side, to the distribution main
    this.pipe(f, [[50.95, 1.0, -26.2], [50.95, 1.0, -22.0], [51.75, 1.0, -22.0]], 0.03, 0x6db0d6);
    // online analyser on the wall
    this.box(f, 51.5, 1.2, -23.1, 51.69, 1.75, -22.55, 0xf0f0ee);
    this.box(f, 51.48, 1.45, -23.0, 51.5, 1.65, -22.75, 0x1d2a33);
    // two booster pumps on the service water line (p152 lower part): pump + motor, valves, expansion joints
    for (const z of [-22.5, -21.85]) {
      this.parts.push({ tag: `BP-${z < -22 ? 1 : 2}`, name: 'Chlorine booster pump', kind: 'pump', at: new THREE.Vector3(49.9, 0.8, z).applyMatrix4(f) });
      this.box(f, 49.4, 0, z - 0.2, 50.4, 0.15, z + 0.2, 0xb7b2a6, true);
      this.cyl(f, 49.75, z, 0.15, 0.55, 0.14, 0x2f5fa0, 14); // pump casing
      this.box(f, 49.95, 0.2, z - 0.12, 50.35, 0.45, z + 0.12, MOTOR); // motor
      this.pipe(f, [[49.75, 0.35, z], [49.2, 0.35, z], [49.2, 1.0, z]], 0.035, PVC_BLUE);
      this.valve(f, 49.2, 0.7, z, 0.04, 'y', 0x2d2f33, 0x3a64d8);
      this.pipe(f, [[49.75, 0.55, z], [49.75, 1.0, z], [50.95, 1.0, z]], 0.035, PVC_BLUE);
      this.valve(f, 49.75, 0.8, z, 0.04, 'y', 0x2d2f33, 0x3a64d8);
    }
    this.pipe(f, [[47.35, 1.0, -21.4], [49.2, 1.0, -21.4], [49.2, 1.0, -22.5]], 0.035, PVC_BLUE); // service water in
  }

  // ------------------------------------------------------------------ Water ATM (WA-M-01)
  private waterAtm(s: WtpStructure, pad: number, site: SiteWtp): void {
    // room 5.0 x 5.0 inside, 250 walls; plan origin = inner corner (x right, y down on the sheet)
    const f = new THREE.Matrix4()
      .compose(new THREE.Vector3(s.x, pad, s.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw), new THREE.Vector3(1, 1, 1))
      .multiply(new THREE.Matrix4().makeTranslation(-2.5, 0, -2.5));
    this.fa = f;
    const T = 0.25;
    const H = 3.0;
    const PLx = 0.3; // plinth
    this.box(f, -T - 0.2, -0.05, -T - 0.2, 5 + T + 0.2, PLx, 5 + T + 0.2, 0xa8a294, true);
    const wall = (x0: number, z0: number, x1: number, z1: number, y0 = PLx, y1 = PLx + H) => this.box(f, x0, y0, z0, x1, y1, z1, PLASTER, true);
    // top (z < 0) and bottom (z > 5) walls with a window 1.73 .. 3.27 (sill 1.0, head 2.2)
    for (const [z0, z1] of [[-T, 0], [5, 5 + T]]) {
      wall(-T, z0, 1.73, z1);
      wall(3.27, z0, 5 + T, z1);
      wall(1.73, z0, 3.27, z1, PLx, PLx + 1.0);
      wall(1.73, z0, 3.27, z1, PLx + 2.2, PLx + H);
      this.box(f, 1.73, PLx + 1.0, (z0 + z1) / 2 - 0.02, 3.27, PLx + 2.2, (z0 + z1) / 2 + 0.02, 0x9fb8c4);
    }
    // left wall with the door (y 4.10 .. 5.00 on the sheet)
    wall(-T, 0, 0, 4.05);
    wall(-T, 4.05, 0, 5, PLx + 2.1, PLx + H);
    this.box(f, -T + 0.03, PLx, 4.08, -0.03, PLx + 2.08, 4.12, 0x6b4a2f); // door leaf, open against the wall
    // right wall with the dispenser counter (y 1.80 .. 3.40): the taps come out through it
    wall(5, 0, 5 + T, 1.8);
    wall(5, 3.4, 5 + T, 5);
    wall(5, 1.8, 5 + T, 3.4, PLx, PLx + 0.9);
    wall(5, 1.8, 5 + T, 3.4, PLx + 2.2, PLx + H);
    this.box(f, 5 - 0.02, PLx + 0.9, 1.8, 5 + T + 0.02, PLx + 2.2, 3.4, 0x9fb8c4);
    this.box(f, 5 + T, PLx + 0.85, 1.6, 5 + T + 0.4, PLx + 0.95, 3.6, SS); // counter outside
    this.box(f, -T - 0.3, PLx + H, -T - 0.3, 5 + T + 0.3, PLx + H + 0.15, 5 + T + 0.3, 0xd6d0c2, true); // roof slab
    const y = PLx;
    // raw water tank (Ø0.85), feed pump, pre-filter, three filter vessels, RO unit, treated water tank, UV, dispenser
    this.cyl(f, 0.9, 2.53, y, y + 1.2, 0.42, 0xe0c23a, 20);
    this.cyl(f, 0.9, 2.53, y + 1.2, y + 1.26, 0.15, 0x333333, 10);
    this.box(f, 1.42, y, 2.4, 1.8, y + 0.28, 2.66, 0x3a5fc8);
    this.cyl(f, 2.0, 2.53, y, y + 0.55, 0.07, 0xd23a2a, 10);
    for (const x of [2.37, 2.65, 2.96]) {
      this.cyl(f, x, 2.13, y, y + 1.15, 0.12, 0x2a5aa0, 14);
      this.cyl(f, x, 2.13, y + 1.15, y + 1.25, 0.06, 0x111111, 8);
    }
    this.box(f, 2.85, y, 1.45, 3.45, y + 1.3, 1.85, 0xe8ecee); // RO frame / membranes
    for (let k = 0; k < 2; k++) this.pipe(f, [[2.9, y + 0.6 + k * 0.4, 1.4], [3.4, y + 0.6 + k * 0.4, 1.4]], 0.05, 0x3a6ab8);
    this.cyl(f, 3.94, 2.17, y, y + 1.2, 0.42, 0x3aa84a, 20);
    this.box(f, 4.35, y + 1.3, 1.7, 4.6, y + 1.42, 1.86, 0xe8e8e8); // UV
    this.box(f, 4.65, y + 1.0, 1.65, 4.98, y + 1.4, 1.95, 0xd8dde2); // dispenser
    for (const z of [1.75, 1.85]) this.pipe(f, [[4.98, y + 1.1, z], [5.45, y + 1.1, z], [5.45, y + 1.0, z]], 0.012, SS); // taps outside
    // the line through it all (red on the sheet)
    this.pipe(f, [[-T, y + 0.2, 2.53], [0.48, y + 0.2, 2.53]], 0.02, 0x1d1d1d);
    this.pipe(f, [[1.32, y + 0.15, 2.53], [1.42, y + 0.15, 2.53]], 0.02, 0x1d1d1d);
    this.pipe(f, [[1.8, y + 0.15, 2.53], [2.0, y + 0.15, 2.53], [2.0, y + 0.15, 2.13], [2.96, y + 0.15, 2.13], [2.96, y + 0.15, 1.65], [2.85, y + 0.15, 1.65]], 0.02, 0x1d1d1d);
    this.pipe(f, [[3.45, y + 1.0, 1.65], [3.94, y + 1.0, 1.65], [3.94, y + 1.25, 1.65], [3.94, y + 1.25, 2.17]], 0.02, 0x1d1d1d);
    this.pipe(f, [[4.36, y + 0.3, 2.17], [4.47, y + 0.3, 2.17], [4.47, y + 1.3, 2.17], [4.47, y + 1.3, 1.78]], 0.02, 0x1d1d1d);
    const c = new THREE.Vector3(2.5, PLx + H + 1.8, 2.5).applyMatrix4(f);
    site.label('Water ATM', c.x, c.y, c.z);
  }

  /** Mixers turn, the diaphragm pump heads stroke (about 1 Hz). */
  // ------------------------------------------------------------------ lighting (E-01 p169 chemical building, CRB-E-01 p173, p177 ATM)
  /**
   * Bulkhead wall lights, ceiling fans and switch boards: chemical room (SB-1 at the door, SB-2 on the partition), chemical /
   * chlorine storage (SB-3), chlorine room (SB-1 / SB-2 on one circuit here), Water ATM (SB-1 by the door); outdoor "P" lights
   * over the doors and on the outer walls on the photocell. Sheet top = the outer wall x 51.70, sheet right = +z.
   */
  wire(net: SiteLights): void {
    const f = this.fm;
    const C = 4.0; // ceiling (roof slab soffit)
    const BY = 1.35;
    const WY = 2.6;
    const OUT = net.photocell;
    // chemical room z -20.85 .. -11.90
    const chem = net.circuit('Chemical room SB-1', null);
    net.circuits[chem].pos = net.board(f, 51.7, BY, -14.05, -1, 0, chem);
    net.board(f, 50.1, BY, -11.9, 0, -1, chem); // SB-2 (same room)
    for (const z of [-19.69, -17.27, -14.85]) {
      net.bulkhead(f, 51.7, WY, z, -1, 0, chem);
      net.bulkhead(f, 47.2, WY + 0.4, z, 1, 0, chem); // above the working platform
    }
    for (const x of [50.4, 48.6]) net.bulkhead(f, x, WY, -20.85, 0, 1, chem);
    for (const z of [-19.06, -16.11, -13.07]) net.fan(f, 48.6, C, z, chem);
    for (const z of [-19.5, -14.8]) net.bulkhead(f, 52.02, 3.0, z, 1, 0, OUT);
    // chemical & chlorine storage z -11.60 .. -6.75
    const st = net.circuit('Chemical / chlorine storage SB-3', null);
    net.circuits[st].pos = net.board(f, 50.1, BY, -11.6, 0, 1, st);
    net.bulkhead(f, 51.7, WY, -9.2, -1, 0, st);
    net.bulkhead(f, 47.2, WY, -9.2, 1, 0, st);
    net.bulkhead(f, 49.45, WY, -6.75, 0, -1, st);
    net.bulkhead(f, 48.6, WY, -11.6, 0, 1, st);
    for (const x of [50.4, 48.55]) net.fan(f, x, C, -9.2, st);
    net.bulkhead(f, 52.02, 3.0, -9.2, 1, 0, OUT);
    net.bulkhead(f, 49.45, 3.0, -6.5, 0, 1, OUT);
    // chlorine room z -26.56 .. -21.35
    const cl = net.circuit('Chlorine room SB-1', null);
    net.circuits[cl].pos = net.board(f, 51.7, BY, -22.1, -1, 0, cl);
    net.board(f, 51.0, BY, -21.35, 0, -1, cl); // SB-2
    net.bulkhead(f, 51.7, WY, -24.1, -1, 0, cl);
    net.bulkhead(f, 47.2, WY, -24.1, 1, 0, cl);
    for (const x of [50.4, 48.3]) net.bulkhead(f, x, WY, -26.56, 0, 1, cl);
    net.bulkhead(f, 48.9, WY, -21.35, 0, -1, cl);
    for (const x of [50.5, 48.55]) net.fan(f, x, C, -24.27, cl);
    net.bulkhead(f, 52.02, 3.0, -24.1, 1, 0, OUT);
    net.bulkhead(f, 49.4, 3.0, -26.81, 0, -1, OUT);
    // Water ATM (room 0 .. 5, floor +0.30, ceiling +3.30)
    const a = this.fa;
    if (a) {
      const atm = net.circuit('Water ATM SB-1', null);
      net.circuits[atm].pos = net.board(a, 0, 0.3 + BY, 3.6, 1, 0, atm);
      net.bulkhead(a, 2.5, 2.85, 0, 0, 1, atm);
      net.bulkhead(a, 2.5, 2.85, 5, 0, -1, atm);
      net.bulkhead(a, 0, 2.6, 1.6, 1, 0, atm);
      net.bulkhead(a, 5, 2.85, 2.65, -1, 0, atm);
      net.bulkhead(a, -0.25, 2.75, 4.5, -1, 0, OUT); // over the door outside
      net.bulkhead(a, 5.25, 2.85, 2.6, 1, 0, OUT); // over the dispenser
    }
  }

  update(dt: number): void {
    this.t += dt;
    this.spin.forEach((m, i) => m.rotateY(dt * 9 * (this.spinOn[i] ?? 1)));
    const k = Math.sin(this.t * 6.3) * 0.5 + 0.5;
    this.pulse.forEach((p, i) => p.scale.setScalar(0.85 + 0.3 * k * (this.pulseOn[i] ?? 1)));
  }
}
