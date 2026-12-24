import * as THREE from 'three';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { SiteWtp } from './SiteWtp';
import { Batch, type IntakeBox, type IntakeCivil } from './SiteIntake';

/**
 * Afil Gate intake, mechanical facilities (drawings KWSP2-AFIL-INT-M-01 .. M-04, PDF pages 45 .. 48), on the civil works of SiteIntake:
 *  - intake channel: trash rake (01TR01) at the river mouth, two manual sluice gates 3000 x 1500 (01SG01 / 02: the channel and the
 *    branch to the pump-room reservoir), manual coarse screen (01CS01) and fine screen (01FS01) under the deck gratings;
 *  - DN900 DI inlet pipe (01IP01, 12 m) from the end of the channel to the central column of the pre-settling tank,
 *    DN800 DI outlet pipe (01OP01, 10 m) from the launder to the reservoir;
 *  - pre-settling tank: centrally driven half-bridge scraper (01BS01, SS316L): fixed walkway bridge, drive head on the central column,
 *    the cage and two scraper arms turning slowly over the floor;
 *  - sludge: two DI dia 400 sludge pipes (01SL01) from the hopper to the sludge pit, submersible sand pump (01SP01, 30 m3/h) on the
 *    pit floor -9.00, SS DN80 discharge (01DP01) to the river;
 *  - reservoir pumping station (sections 5-5 / 6-6): four submersible pumps 660 m3/h x 27 m (01RP01..04) on the -3.00 sump floor,
 *    DN300 risers (01RS01..04) to +8.125, dismantling joint, swing check valve (01CV), motorized butterfly valve (01MV), pressure
 *    gauge, DN450 common header (01HP01) with electro-magnetic flow meter (01FM01) and manual butterfly valves (01BV), out to the
 *    raw water main; 3 t electric hoist (01EH01) on a monorail over the pumps.
 * The pumps, valves and gates keep their drawing tags for the SCADA step (`parts`).
 */
const RCC = 0xb4b0a6;
const STEEL = 0xb9bec4;
const MS = 0x3a3f44;
const DI = 0x2f4f6f;
const SS = 0xc3c8ce;
const PUMP = 0x2f5d8a;
const VALVE = 0x2b4a7a;
const ACTUATOR = 0xc8a020;
const WHEEL = 0xc0392b;
const GATE = 0x5d6b78;

type V3 = THREE.Vector3;

/** Model frame of one structure: x, z on the ground, turned by yaw; y = level. */
class Frame {
  readonly m: THREE.Matrix4;
  constructor(x: number, z: number, yaw: number) {
    this.m = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
  }
  p(x: number, y: number, z: number): V3 {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.m);
  }
  /** World (x, z) -> model (x, z). */
  local(x: number, z: number): [number, number] {
    const v = new THREE.Vector3(x, 0, z).applyMatrix4(this.m.clone().invert());
    return [v.x, v.z];
  }
}

export interface MechPart {
  tag: string;
  name: string;
  kind: 'pump' | 'valve' | 'gate' | 'scraper' | 'meter';
  at: V3;
}

export class SiteIntakeMech {
  readonly root = new THREE.Group();
  /** Pumps, valves, gates by drawing tag (for SCADA later). */
  readonly parts: MechPart[] = [];
  private B: Batch;
  private physics: PhysicsWorld;
  private body: ReturnType<PhysicsWorld['world']['createRigidBody']>;
  private scraper = new THREE.Group();
  private scraperYaw = 0;
  private scraperBody?: ReturnType<PhysicsWorld['world']['createRigidBody']>;
  private turn = 0;
  private scraperSpeed = 1;
  /** visual hooks for the plant control (by tag): f = 0 stopped / shut .. 1 running / open */
  readonly hooks: Record<string, (f: number, dt: number) => void> = {};

  constructor(
    private civil: IntakeCivil,
    physics: PhysicsWorld,
    private site: SiteWtp,
  ) {
    this.root.name = 'intake-mech';
    const R = physics.RAPIER;
    this.physics = physics;
    this.body = physics.world.createRigidBody(R.RigidBodyDesc.fixed());
    this.B = new Batch(physics, this.body);
    this.hooks['01BS01'] = (f) => (this.scraperSpeed = f);
    const box = (id: string) => civil.boxes.find((b) => b.id === id)!;
    this.buildChannel(box('channel'));
    this.buildTankPipes(box('channel'), box('reservoir'));
    this.buildScraper(physics);
    this.buildSludge(box('sludge'));
    this.buildPumps(box('reservoir'));
    this.B.finish(this.root);
    this.root.add(this.scraper);
  }

  /** Scraper turns about once in two minutes. */
  update(dt: number): void {
    this.turn = (this.turn + this.scraperSpeed * dt * ((Math.PI * 2) / 120)) % (Math.PI * 2);
    this.scraper.rotation.y = this.scraperYaw + this.turn;
    // the bridge colliders turn with it (the body keeps its place; the floating origin moves it with everything else)
    const b = this.scraperBody;
    if (b) {
      b.setNextKinematicTranslation(b.translation());
      b.setNextKinematicRotation(this.yawQ(this.scraperYaw + this.turn));
    }
  }

  // ------------------------------------------------------------------ helpers
  private rod(a: V3, b: V3, r: number, color: number, seg = 14, into: Batch = this.B): void {
    const d = new THREE.Vector3().subVectors(b, a);
    const len = d.length();
    if (len < 1e-3) return;
    const g = new THREE.CylinderGeometry(r, r, len, seg);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    into.mesh(g, color);
  }

  /** Pipe through points with a ball at every bend. */
  private pipe(pts: V3[], r: number, color: number): void {
    for (let i = 1; i < pts.length; i++) this.rod(pts[i - 1], pts[i], r, color);
    for (let i = 1; i < pts.length - 1; i++) this.B.mesh(new THREE.SphereGeometry(r, 28, 20).translate(pts[i].x, pts[i].y, pts[i].z), color);
  }

  /** A flange pair / valve body ring on a pipe a -> b at fraction f. */
  private ring(a: V3, b: V3, f: number, r: number, w: number, color: number): void {
    const d = new THREE.Vector3().subVectors(b, a).normalize();
    const c = new THREE.Vector3().lerpVectors(a, b, f);
    this.rod(c.clone().addScaledVector(d, -w / 2), c.clone().addScaledVector(d, w / 2), r, color, 18);
  }

  private wheel(c: V3, r: number, flat = true): void {
    const g = new THREE.TorusGeometry(r, r * 0.11, 12, 32);
    if (flat) g.rotateX(Math.PI / 2);
    this.B.mesh(g.translate(c.x, c.y, c.z), WHEEL);
  }

  private tag(tag: string, name: string, kind: MechPart['kind'], at: V3, label = false): void {
    this.parts.push({ tag, name, kind, at: at.clone() });
    if (label) this.site.label(`${tag} ${name}`, at.x, at.y + 1.4, at.z);
  }

  // ------------------------------------------------------------------ intake channel (M-01, section 2-2 / 4-4)
  private buildChannel(ch: IntakeBox): void {
    const F = new Frame(ch.x, ch.z, ch.yaw);
    const B = this.B;
    const half = (ch.W - 2 * ch.wall) / 2; // 0.75
    const floor = ch.floor[0][2];
    const deck = ch.roof!.top;
    const under = deck - ch.roof!.t;
    const gr = ch.roof!.gratings;
    // trash rake at the river mouth: inclined rack of 50 mm openings, the rake carriage on a gantry over the deck grating
    {
      const u = (gr[0][0] + gr[0][1]) / 2;
      // the top leans downstream (towards the channel, -u)
      const tilt = -Math.atan2(under - floor, 1.2);
      const len = Math.hypot(under - floor, 1.2);
      for (let z = -half + 0.03; z < half; z += 0.06) B.box(F.m, u, floor + (under - floor) / 2 - 0.01, z, len, 0.02, 0.012, SS, false, tilt);
      for (const z of [-half - 0.35, half + 0.35]) B.box(F.m, u, deck, z, 0.2, 3.0, 0.2, MS); // gantry posts on the side walls
      B.box(F.m, u, deck + 3.0, 0, 0.25, 0.3, 2 * half + 1.0, MS, false); // gantry beam
      // rake carriage, arms and head: their own mesh, run down the rack and back up by the plant control (01TR01)
      const RB = new Batch(this.physics, this.body);
      RB.box(F.m, u, deck + 2.3, 0, 0.7, 0.7, 0.9, ACTUATOR, false); // rake carriage + motor
      this.rod(F.p(u, deck + 2.3, -0.3), F.p(u - 0.3, deck + 0.6, -0.3), 0.04, MS, 6, RB);
      this.rod(F.p(u, deck + 2.3, 0.3), F.p(u - 0.3, deck + 0.6, 0.3), 0.04, MS, 6, RB);
      RB.box(F.m, u - 0.3, deck + 0.45, 0, 0.12, 0.15, 2 * half - 0.1, MS, false); // rake head
      const rg = new THREE.Group();
      RB.finish(rg);
      this.root.add(rg);
      let ph = 0;
      const depth = under - floor - 1.0;
      this.hooks['01TR01'] = (f, dt) => {
        if (f > 0.5 || ph > 0) ph = (ph + dt / 30) % 1; // one stroke down and up in 30 s, finishes the stroke when stopped
        if (f <= 0.5 && ph < 0.02) ph = 0;
        rg.position.y = -depth * Math.sin(ph * Math.PI);
      };
      this.tag('01TR01', 'Trash rake', 'gate', F.p(u, deck + 3.3, 0), true);
    }
    // sluice gates 3000 x 1500 (manual): guide frames, the leaf (open: up under the deck), spindle to a headstock with hand wheel
    const sluice = (tag: string, u: number, zc: number, alongZ: boolean, open: boolean) => {
      const leafY = floor; // drawn shut; the plant control lifts it (open: up under the deck)
      const lift = under - 3.0 - floor;
      const w = 2 * half;
      const LB = new Batch(this.physics, this.body);
      if (alongZ) {
        for (const z of [-half, half]) B.box(F.m, u, floor, z, 0.25, under - floor, 0.12, GATE, false); // guide frames
        LB.box(F.m, u, leafY, 0, 0.1, 3.0, w, GATE, false);
      } else {
        for (const du of [-w / 2, w / 2]) B.box(F.m, u + du, floor, zc, 0.12, under - floor, 0.25, GATE, false);
        LB.box(F.m, u, leafY, zc, w, 3.0, 0.1, GATE, false);
      }
      const top = deck + 1.1;
      // the rising spindle goes up with the leaf (it sticks out over the hand wheel when the gate is open)
      this.rod(F.p(u, leafY + 3.0, zc), F.p(u, top + 0.2, zc), 0.035, STEEL, 8, LB);
      const lg = new THREE.Group();
      LB.finish(lg);
      this.root.add(lg);
      lg.position.y = open ? lift : 0;
      this.hooks[tag] = (f) => (lg.position.y = lift * f);
      B.box(F.m, u, deck, zc, 0.5, 0.9, 0.5, MS); // headstock pedestal
      this.wheel(F.p(u, top, zc), 0.28);
      this.tag(tag, 'Sluice gate 3000 x 1500', 'gate', F.p(u, top, zc), true);
    };
    sluice('01SG01', gr[0][0] - 1.4, 0, true, true);
    const op = ch.openings.find((o) => o.face === 'z-')!;
    sluice('01SG02', (op.a0 + op.a1) / 2, -half - 0.08, false, false);
    // bar screens under the deck gratings, inclined 75 deg: coarse (bars 10 mm at 60 mm) and fine (10 mm at 20 mm)
    const screen = (tag: string, name: string, g: [number, number], pitch: number) => {
      const run = (under - floor) / Math.tan((75 * Math.PI) / 180);
      const tilt = -Math.atan2(under - floor, run); // top downstream
      const len = Math.hypot(under - floor, run);
      const uc = (g[0] + g[1]) / 2;
      for (let z = -half + pitch / 2; z < half; z += pitch) B.box(F.m, uc, floor + (under - floor) / 2 - 0.006, z, len, 0.012, 0.01, SS, false, tilt);
      for (const y of [floor + 0.3, (floor + under) / 2, under - 0.3]) {
        const u = uc + run / 2 - ((y - floor) / (under - floor)) * run;
        B.box(F.m, u, y, 0, 0.08, 0.06, 2 * half, SS, false);
      }
      this.tag(tag, name, 'gate', F.p(uc, deck, 0));
    };
    screen('01CS01', 'Manual coarse screen', gr[1] as [number, number], 0.06);
    screen('01FS01', 'Manual fine screen', gr[2] as [number, number], 0.025);
  }

  // ------------------------------------------------------------------ DN900 inlet, DN800 outlet (M-02 section 1-1)
  private buildTankPipes(ch: IntakeBox, res: IntakeBox): void {
    const tk = this.civil.tank;
    const T = new Frame(tk.x, tk.z, tk.yaw);
    const C = new Frame(ch.x, ch.z, ch.yaw);
    const floor = ch.floor[0][2];
    // the inlet hole at the end of the channel (grating -10.1 .. -9.5): down through the channel floor, 45 deg, to the central column
    const gr = ch.roof!.gratings[3];
    const u = (gr[0] + gr[1]) / 2;
    const top = C.p(u, floor + 0.15, 0);
    // C-04 / M-02 section 1-1: straight down outside the tank wall to about -3.8, then the long inclined run through the hopper
    // floor into the foot of the central column, which it enters at about RL -8.0 (column floor -8.66)
    const knee = C.p(u, floor - 1.8, 0);
    const [kx, kz] = T.local(knee.x, knee.z);
    const kl = Math.hypot(kx, kz);
    const col = T.p((kx / kl) * 0.8, -8.0, (kz / kl) * 0.8);
    this.pipe([top, knee, col], 0.47, DI);
    // flanged joints at the bends (the double flange of the drawing at the lower bend)
    this.ring(knee, col, 0.04, 0.56, 0.06, DI);
    this.ring(knee, col, 0.09, 0.56, 0.06, DI);
    this.ring(top, knee, 0.02, 0.56, 0.06, DI);
    // DN800 outlet: from the launder (ledge -1.70) through the wall to the reservoir
    const [rx, rz] = T.local(res.x, res.z);
    const rl = Math.hypot(rx, rz);
    const a = T.p((rx / rl) * 6.1, -1.3, (rz / rl) * 6.1);
    const R = new Frame(res.x, res.z, res.yaw);
    const [ex, ez] = R.local(a.x, a.z);
    // enter the reservoir through its nearest face
    const fx = Math.abs(ex) / (res.L / 2) > Math.abs(ez) / (res.W / 2);
    const entry = fx ? R.p(Math.sign(ex) * (res.L / 2 - res.wall - 0.2), -1.3, Math.max(-res.W / 2 + 1, Math.min(res.W / 2 - 1, ez))) : R.p(Math.max(-res.L / 2 + 1, Math.min(res.L / 2 - 1, ex)), -1.3, Math.sign(ez) * (res.W / 2 - res.wall - 0.2));
    this.pipe([a, entry], 0.415, DI);
    this.B.mesh(new THREE.TorusGeometry(0.43, 0.06, 12, 32).rotateY(Math.atan2(entry.x - a.x, entry.z - a.z)).translate(a.x, a.y, a.z), DI);
  }

  // ------------------------------------------------------------------ half-bridge scraper (01BS01)
  /**
   * Centrally driven half-bridge scraper (KWSP2-AFIL-INT-M-01, section 1-1 on M-02): the walkway bridge spans from the drive
   * on the central column to the tank wall, where an end carriage wheel runs on the wall top; the scraper frame hangs under
   * the bridge on that side, down to the floor, blades along its foot. Bridge, frame and blades turn together round the
   * column (about once in two minutes); only the drive head on the column stays still.
   */
  private buildScraper(physics: PhysicsWorld): void {
    const tk = this.civil.tank;
    const T = new Frame(tk.x, tk.z, tk.yaw);
    const B = this.B;
    const gl = this.civil.gl;
    // fixed: drive head (slewing ring, gear motor) on the column top
    B.box(T.m, 0, gl, 0, 1.4, 0.35, 1.4, 0x3d5a80, false);
    B.box(T.m, 0.55, gl + 0.05, 0.55, 0.45, 0.3, 0.3, ACTUATOR, false);
    this.tag('01BS01', 'Centrally driven half-bridge scraper', 'scraper', T.p(0, gl + 1.8, 0), true);

    // turning: built in the tank frame (centre 0, bridge along +X) on a kinematic body that update() turns with the mesh
    const R = physics.RAPIER;
    const kin = physics.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(tk.x, 0, tk.z).setRotation(this.yawQ(tk.yaw)));
    this.scraperBody = kin;
    const S = new Batch(physics, kin);
    const I = new THREE.Matrix4();
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    const deck = gl + 0.9; // walking level of the bridge (clears the drive head)
    const L0 = -1.2; // over the drive, past the centre
    const L1 = 6.95; // end carriage on the wall top (R_IN 6.6 .. R_OUT 7.0)
    const Lc = (L0 + L1) / 2;
    const len = L1 - L0;
    for (const z of [-0.8, 0.8]) {
      S.box(I, Lc, deck - 0.45, z, len, 0.4, 0.18, MS); // side girders
      S.box(I, Lc, deck + 1.0, z, len, 0.05, 0.05, SS, false); // SS railing
      S.box(I, Lc, deck + 0.5, z, len, 0.04, 0.04, SS, false);
      for (let x = L0; x <= L1 + 0.01; x += 1.0) S.box(I, x, deck, z, 0.05, 1.0, 0.05, SS, false);
      S.collider(I, Lc, deck, z, len, 1.0, 0.05);
    }
    S.box(I, Lc, deck - 0.05, 0, len, 0.05, 1.45, 0x4a4f55); // grating walkway
    for (let x = L0 + 0.5; x < L1; x += 1.5) S.box(I, x, deck - 0.45, 0, 0.12, 0.3, 1.6, MS, false); // cross beams
    // end carriage on the wall top: frame and the wheel (it rolls round the coping)
    S.box(I, 6.8, gl + 0.05, 0, 0.5, deck - 0.45 - gl - 0.05, 1.8, MS, false);
    {
      const w = new THREE.CylinderGeometry(0.2, 0.2, 0.12, 32);
      w.rotateX(Math.PI / 2);
      w.translate(6.8, gl + 0.2, 0);
      S.mesh(w, 0x1f2326);
    }
    // the scraper frame under the bridge, two planes (z +-0.5): posts, top / middle / bottom chords, diagonals
    const yAt = (r: number) => -4.34 + ((Math.max(2.3, r) - 2.3) / (6.6 - 2.3)) * (4.44 - 3.52) + 0.12; // just over the floor
    const top = deck - 0.45;
    const mid = 2.0;
    const posts = [1.3, 2.6, 3.9, 5.2, 6.3];
    for (const z of [-0.5, 0.5]) {
      for (const r of posts) this.rod(v(r, top, z), v(r, yAt(r), z), 0.05, MS, 6, S);
      this.rod(v(posts[0], mid, z), v(posts[posts.length - 1], mid, z), 0.04, MS, 6, S);
      this.rod(v(0.9, yAt(0.9), z), v(6.35, yAt(6.35), z), 0.06, MS, 6, S); // bottom chord
      for (let i = 0; i + 1 < posts.length; i++) {
        const a = posts[i];
        const b = posts[i + 1];
        this.rod(v(a, top, z), v(b, mid, z), 0.03, MS, 6, S);
        this.rod(v(a, mid, z), v(b, yAt(b), z), 0.03, MS, 6, S);
      }
    }
    for (const r of posts) for (const y of [mid, yAt(r)]) this.rod(v(r, y, -0.5), v(r, y, 0.5), 0.03, MS, 6, S);
    // blades: angled plates along the foot (they push the settled sand towards the centre hopper)
    for (let r = 1.1; r < 6.4; r += 0.7) {
      const g = new THREE.BoxGeometry(0.75, 0.32, 0.012);
      g.rotateY(0.5);
      g.translate(r, yAt(r) - 0.16, 0);
      S.mesh(g, SS);
    }
    S.finish(this.scraper);
    this.scraper.position.set(tk.x, 0, tk.z);
    this.scraperYaw = tk.yaw;
    this.scraper.rotation.y = tk.yaw;
  }

  private yawQ(yaw: number): { x: number; y: number; z: number; w: number } {
    return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  }

  // ------------------------------------------------------------------ sludge pit (M-03 section 3-3)
  private buildSludge(sl: IntakeBox): void {
    const tk = this.civil.tank;
    const T = new Frame(tk.x, tk.z, tk.yaw);
    const P = new Frame(sl.x, sl.z, sl.yaw);
    const floor = sl.floor[0][2];
    const inner = sl.L / 2 - sl.wall; // 1.0
    // two DN300 DI sludge pipes from the hopper (deep side) down to the pit
    const dx = Math.sin(tk.deepPhi);
    const dz = Math.cos(tk.deepPhi);
    const [px, pz] = P.local(tk.x, tk.z);
    const pl = Math.hypot(px, pz);
    const wallPt = (y: number, off: number) => P.p((px / pl) * (inner + sl.wall + 0.05) - (pz / pl) * off, y, (pz / pl) * (inner + sl.wall + 0.05) + (px / pl) * off);
    // M-03 section 3-3: the two sludge pipes are DI dia 400, falling to the pit at about -8.0 / -8.6
    this.pipe([T.p(dx * 2.0, -5.6, dz * 2.0), wallPt(-8.0, -0.4), P.p((px / pl) * (inner - 0.2) - (pz / pl) * 0.4, -8.0, (pz / pl) * (inner - 0.2) + (px / pl) * 0.4)], 0.21, DI);
    this.pipe([T.p(dx * 1.4, -6.6, dz * 1.4), wallPt(-8.6, 0.4), P.p((px / pl) * (inner - 0.2) + (pz / pl) * 0.4, -8.6, (pz / pl) * (inner - 0.2) - (px / pl) * 0.4)], 0.21, DI);
    // submersible sand pump on the pit floor, SS DN80 discharge up under the grating and away to the river
    const pump = P.p(-0.35, floor, -0.35);
    this.B.mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.75, 28).translate(pump.x, floor + 0.375, pump.z), PUMP);
    this.B.mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.25, 28).translate(pump.x, floor + 0.875, pump.z), PUMP);
    this.tag('01SP01', 'Submersible sand pump 30 m3/h', 'pump', pump.clone().setY(floor + 1.0));
    const ch = this.civil.boxes.find((b) => b.id === 'channel')!;
    const C = new Frame(ch.x, ch.z, ch.yaw);
    const up = sl.roof!.top - 0.15;
    const out = [
      P.p(-0.35, floor + 0.3, 0.15),
      P.p(-0.35, up, 0.15),
      P.p(-0.35, this.civil.gl + 0.35, inner + sl.wall + 0.4),
    ];
    // to the channel side, then along the channel deck edge to the river end and down the river face
    const [cx, cz] = C.local(out[2].x, out[2].z);
    const side = Math.sign(cz) || 1;
    const edge = (ch.W / 2 + 0.6) * side;
    out.push(C.p(cx, this.civil.gl + 0.35, edge));
    out.push(C.p(ch.L / 2 + 0.4, this.civil.gl + 0.35, edge));
    out.push(C.p(ch.L / 2 + 0.4, this.civil.water - 0.5, edge));
    this.pipe(out, 0.045, SS);
    this.ring(out[0], out[1], 0.6, 0.08, 0.12, VALVE); // non-return valve on the riser
  }

  // ------------------------------------------------------------------ reservoir pumping station (M-04 sections 5-5 / 6-6)
  private buildPumps(res: IntakeBox): void {
    const R = new Frame(res.x, res.z, res.yaw);
    const B = this.B;
    const sump = Math.min(...res.floor.map((f) => f[2]));
    const Y = 8.125; // delivery pipes over the pump-room floor
    const RX = -2.0; // risers
    const HX = 1.0; // common header along Z
    const PZ = [-2.3, -0.77, 0.77, 2.3]; // 1533 c/c (section 6-6)
    const r3 = 0.162; // DN300
    const r45 = 0.234; // DN450
    PZ.forEach((z, i) => {
      const n = i + 1;
      // pump on its duckfoot bend, guide rails to the floor slab
      B.box(R.m, RX, sump, z, 0.6, 0.35, 0.6, MS, false);
      const pc = R.p(RX - 0.65, sump, z);
      this.B.mesh(new THREE.CylinderGeometry(0.34, 0.38, 1.0, 32).translate(pc.x, sump + 0.75, pc.z), PUMP);
      this.B.mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.45, 32).translate(pc.x, sump + 1.47, pc.z), PUMP);
      this.rod(R.p(RX - 0.35, sump + 0.55, z), R.p(RX, sump + 0.55, z), 0.15, PUMP);
      for (const dz of [-0.2, 0.2]) this.rod(R.p(RX - 0.35, sump + 0.35, z + dz), R.p(RX - 0.35, res.roof!.top, z + dz), 0.025, STEEL, 6);
      this.tag(`01RP0${n}`, 'Submersible pump 660 m3/h x 27 m', 'pump', pc.clone().setY(sump + 1.7), false);
      // riser (01RS) up through the floor, bend, along X to the header with its fittings
      const a = R.p(RX, sump + 0.35, z);
      const b = R.p(RX, Y, z);
      const c = R.p(HX, Y, z);
      this.pipe([a, b, c], r3, 0x3f6d9a);
      const along = (f: number) => new THREE.Vector3().lerpVectors(b, c, f);
      this.ring(b, c, 0.14, r3 + 0.07, 0.04, VALVE); // dismantling joint (01DJ)
      this.ring(b, c, 0.22, r3 + 0.05, 0.22, 0x51606e);
      this.ring(b, c, 0.3, r3 + 0.07, 0.04, VALVE);
      // swing check valve (01CV): body, lever and weight
      const cv = along(0.45);
      B.box(R.m, RX + 0.45 * (HX - RX), Y - 0.25, z, 0.55, 0.5, 0.42, VALVE, false);
      this.rod(cv.clone().add(new THREE.Vector3(0, 0.25, 0)), R.p(RX + 0.45 * (HX - RX) + 0.45, Y + 0.45, z + 0.25), 0.02, MS, 6);
      const wt = R.p(RX + 0.45 * (HX - RX) + 0.45, Y + 0.45, z + 0.25);
      this.B.mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.12, 20).rotateX(Math.PI / 2).translate(wt.x, wt.y, wt.z), MS);
      this.tag(`01CV0${n}`, 'Swing check valve DN300', 'valve', cv);
      // motorized butterfly valve (01MV): wafer body, gearbox and actuator on top
      const mv = along(0.68);
      this.ring(b, c, 0.68, r3 + 0.09, 0.14, VALVE);
      B.box(R.m, RX + 0.68 * (HX - RX), Y + r3 + 0.05, z, 0.3, 0.25, 0.3, VALVE, false);
      B.box(R.m, RX + 0.68 * (HX - RX), Y + r3 + 0.3, z, 0.36, 0.34, 0.36, ACTUATOR, false);
      this.tag(`01MV0${n}`, 'Motorized butterfly valve DN300', 'valve', mv);
      // pressure gauge (01PG)
      const pg = along(0.86);
      this.rod(pg, pg.clone().add(new THREE.Vector3(0, r3 + 0.25, 0)), 0.012, STEEL, 6);
      this.B.mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.04, 28).rotateX(Math.PI / 2).rotateY(res.yaw).translate(pg.x, pg.y + r3 + 0.3, pg.z), 0xeeeeee);
      this.tag(`01PG0${n}`, 'Pressure gauge 0-10 bar', 'meter', pg);
    });
    // common header DN450 (01HP01) along Z, out through the +Z wall, down to the raw water main (buried, see pipes.json)
    const gl = this.civil.gl;
    const h0 = R.p(HX, Y, PZ[0] - 0.4);
    const h1 = R.p(HX, Y, res.W / 2 + 1.2);
    const h2 = R.p(HX, gl - 1.2 - 0.315, res.W / 2 + 1.2);
    this.pipe([h0, h1, h2], r45, 0x3f6d9a);
    const hz = (z: number) => R.p(HX, Y, z);
    const hb = (tag: string, z: number) => {
      this.ring(hz(z - 0.1), hz(z + 0.1), 0.5, r45 + 0.1, 0.14, VALVE);
      B.box(R.m, HX, Y + r45 + 0.05, z, 0.3, 0.25, 0.3, VALVE, false);
      this.rod(R.p(HX, Y + r45 + 0.3, z), R.p(HX, Y + r45 + 0.6, z), 0.02, STEEL, 6);
      this.wheel(R.p(HX, Y + r45 + 0.6, z), 0.2);
      this.tag(tag, 'Manual butterfly valve DN450', 'valve', hz(z));
    };
    hb('01BV01', 0);
    hb('01BV02', 3.0);
    // electro-magnetic flow meter (01FM01) with its converter, dismantling joint (01DJ05), then the outlet valve
    this.ring(hz(3.6), hz(4.2), 0.5, r45 + 0.08, 0.5, 0x51606e);
    B.box(R.m, HX, Y + r45 + 0.08, 3.9, 0.22, 0.2, 0.18, 0xdddddd, false);
    this.tag('01FM01', 'Electro-magnetic flow meter DN450', 'meter', hz(3.9));
    hb('01BV03', 4.5);
    // 3 t electric hoist (01EH01) on a monorail over the pumps
    const hy = res.roof!.top + 4.5;
    B.box(R.m, RX - 0.3, hy - 0.02, 0, 0.16, 0.02, res.W - 1.0, MS, false);
    B.box(R.m, RX - 0.3, hy - 0.3, 0, 0.012, 0.28, res.W - 1.0, MS, false);
    B.box(R.m, RX - 0.3, hy - 0.32, 0, 0.16, 0.02, res.W - 1.0, MS, false);
    B.box(R.m, RX - 0.3, hy - 0.75, PZ[1], 0.36, 0.4, 0.5, ACTUATOR, false);
    this.rod(R.p(RX - 0.3, hy - 0.75, PZ[1]), R.p(RX - 0.3, hy - 1.8, PZ[1]), 0.01, MS, 4);
    this.tag('01EH01', 'Electric hoist 3 t', 'pump', R.p(RX - 0.3, hy, PZ[1]));
    this.site.label('Pumps 01RP01-04 (4 x 660 m3/h, 27 m)', R.p(RX, 0, 0).x, gl + 6.6, R.p(RX, 0, 0).z);
  }
}
