import * as THREE from 'three';

/**
 * Plant control: every pump, valve, gate, screen rake and scraper of the intake and the WTP that can be worked, its automation
 * (duty / standby rotation, level control, interlocks and trips) and a simple water balance of the whole line:
 *   river -> intake channel (01SG01, screens) -> pre-settling tank -> reservoir -> pumps 01RP01-04 (01MV, 01BV) -> raw water
 *   main (BFV-4, BFV-3) -> BFV-1 to the IPR / BFV-2 straight to the WTP -> IPR pumps P-1..P-4 -> Parshall flume -> WTP.
 * A device is worked on site (walk up to it, O) or from the SCADA room (the panel, O at an operator desk). A device the operator
 * works goes to manual; "Auto" gives it back to the automation.
 */
export type DevKind = 'pump' | 'valve' | 'gate' | 'scraper' | 'rake' | 'mixer' | 'breaker' | 'genset';

/** valves and gates open / close; a breaker closes (on) / opens; the rest start / stop */
export const isValve = (k: DevKind): boolean => k === 'valve' || k === 'gate';
export type Area = 'Intake' | 'Raw water main' | 'IPR pumping station' | 'Chemical / chlorine' | 'Filters' | 'Distribution' | 'Power';

export interface Device {
  tag: string;
  name: string;
  area: Area;
  kind: DevKind;
  /** world position (for working it on site and its status lamp); null = SCADA only */
  pos: THREE.Vector3 | null;
  /** command: run / open */
  on: boolean;
  auto: boolean;
  /** actual position 0 (stopped / shut) .. 1 (running / open), follows `on` at `rate` per second */
  f: number;
  rate: number;
  tripped: string;
  /** visual hook, every frame */
  set?: (f: number, dt: number) => void;
}

export interface PlantState {
  /** m3/h */
  qIntake: number;
  qMain: number;
  qIprIn: number;
  qIpr: number;
  qWtp: number;
  /** levels, m RL */
  sump: number;
  ipr: number;
  /** clear water reservoir level (floor +1.00, HWL +7.20) and the distribution pumps' draw, m3/h */
  cwr: number;
  qOut: number;
  /** overhead tank level over the ground (LWL 29.30, HWL 34.30) and the town demand from the network */
  oht: number;
  qTown: number;
  /** 11 kV grid at the CWR (load shedding now and then), the supply of the CWR site: grid, generator or none */
  grid: boolean;
  power: 'Grid' | 'Generator' | 'None';
}

const OPEN_WORD: Record<DevKind, [string, string]> = {
  pump: ['RUNNING', 'STOPPED'],
  mixer: ['RUNNING', 'STOPPED'],
  scraper: ['RUNNING', 'STOPPED'],
  rake: ['RUNNING', 'STOPPED'],
  valve: ['OPEN', 'CLOSED'],
  gate: ['OPEN', 'CLOSED'],
  breaker: ['CLOSED', 'OPEN'],
  genset: ['RUNNING', 'STOPPED'],
};
const MOVING: Record<DevKind, [string, string]> = {
  pump: ['STARTING', 'STOPPING'],
  mixer: ['STARTING', 'STOPPING'],
  scraper: ['STARTING', 'STOPPING'],
  rake: ['STARTING', 'STOPPING'],
  valve: ['OPENING', 'CLOSING'],
  gate: ['OPENING', 'CLOSING'],
  breaker: ['CLOSING', 'OPENING'],
  genset: ['STARTING', 'STOPPING'],
};
/** the operator's verb for switching on / off */
export const VERB: Record<DevKind, [string, string]> = {
  pump: ['start', 'stop'],
  mixer: ['start', 'stop'],
  scraper: ['start', 'stop'],
  rake: ['start', 'stop'],
  valve: ['open', 'close'],
  gate: ['open', 'close'],
  breaker: ['close', 'open'],
  genset: ['start', 'stop'],
};

export class PlantControl {
  readonly root = new THREE.Group();
  readonly devices: Device[] = [];
  readonly events: { t: number; text: string; alarm: boolean }[] = [];
  readonly state: PlantState = { qIntake: 0, qMain: 0, qIprIn: 0, qIpr: 0, qWtp: 0, sump: 4.5, ipr: 3.0, cwr: 5.5, qOut: 0, oht: 32.0, qTown: 0, grid: true, power: 'Grid' };
  private lamps?: THREE.InstancedMesh;
  private near = -1;
  private time = 0;
  private noMainsT = 0;
  private mainsT = 0;
  private wasMains = true;
  private rotT = 0;
  private col = new THREE.Color();
  private m = new THREE.Matrix4();
  /** filter backwash request (set by the engine) */
  washFilter?: (i: number) => boolean;
  filterStates?: () => string[];
  /** filter run data for the SCADA panel */
  filterInfo?: () => { name: string; state: string; hl: number; run: number; q: number; ntu: number; due: string; left: number }[];
  /** automatic backwash on / off */
  washAuto?: (on?: boolean) => boolean;
  filtrate?: () => number;

  add(d: Omit<Device, 'f' | 'tripped' | 'auto' | 'rate'> & { rate?: number; auto?: boolean }): Device {
    const dev: Device = { ...d, auto: d.auto ?? true, rate: d.rate ?? (d.kind === 'valve' || d.kind === 'gate' ? 0.12 : 0.5), f: d.on ? 1 : 0, tripped: '' };
    this.devices.push(dev);
    return dev;
  }

  get(tag: string): Device | undefined {
    return this.devices.find((d) => d.tag === tag);
  }

  /** an event from outside (filters) into the log */
  note(text: string, alarm = false): void {
    this.log(text, alarm);
  }

  private log(text: string, alarm = false): void {
    this.events.unshift({ t: this.time, text, alarm });
    if (this.events.length > 60) this.events.pop();
  }

  word(d: Device): string {
    if (d.tripped) return 'TRIPPED';
    const [a, b] = OPEN_WORD[d.kind];
    if (d.on && !this.powered(d) && !isValve(d.kind)) return 'NO POWER';
    if (d.f > 0.02 && d.f < 0.98) return MOVING[d.kind][d.on ? 0 : 1];
    return d.f >= 0.5 ? a : b;
  }

  /** Operator command (site or SCADA): goes to manual. */
  command(d: Device, on: boolean): void {
    d.auto = false;
    if (d.tripped && on) d.tripped = '';
    if (d.on !== on) this.log(`${d.tag} ${VERB[d.kind][on ? 0 : 1]} (operator)`);
    d.on = on;
  }

  setAuto(d: Device, auto: boolean): void {
    d.auto = auto;
    if (auto) d.tripped = '';
    this.log(`${d.tag} ${auto ? 'auto' : 'manual'}`);
  }

  private trip(d: Device, why: string): void {
    if (d.tripped || !d.on) return;
    d.on = false;
    d.tripped = why;
    this.log(`${d.tag} TRIPPED: ${why}`, true);
  }

  /** Status lamps over the devices (one instanced mesh). Call after all devices are added. */
  finish(): void {
    const on = this.devices.filter((d) => d.pos);
    if (!on.length) return;
    this.lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.08, 10, 8), new THREE.MeshBasicMaterial({ toneMapped: false }), on.length);
    on.forEach((d, i) => {
      this.lamps!.setMatrixAt(i, this.m.makeTranslation(d.pos!.x, d.pos!.y + 0.5, d.pos!.z));
      this.lamps!.setColorAt(i, this.col.set(0x888888));
    });
    this.lamps.frustumCulled = false;
    this.root.add(this.lamps);
  }

  // ------------------------------------------------------------------ automation and the water balance
  private run(tags: string[], n: number): void {
    // duty / standby: keep n healthy auto units running, starting the ones that ran least recently
    const auto = tags.map((t) => this.get(t)!).filter((d) => d && d.auto);
    const manualOn = tags.map((t) => this.get(t)!).filter((d) => d && !d.auto && d.on).length;
    const want = Math.max(0, n - manualOn);
    const healthy = auto.filter((d) => !d.tripped);
    const running = healthy.filter((d) => d.on);
    if (running.length > want) for (const d of running.slice(want)) d.on = false;
    else if (running.length < want)
      for (const d of healthy.filter((x) => !x.on).slice(0, want - running.length)) {
        d.on = true;
        this.log(`${d.tag} started (auto)`);
      }
  }

  private runningOf(tags: string[]): number {
    return Math.max(2, tags.filter((t) => this.get(t)?.on).length);
  }

  /** a device of the CWR site (distribution) needs the site's power; the breaker and the generator themselves do not */
  powered(d: Device): boolean {
    return d.area !== 'Distribution' || this.state.power !== 'None';
  }

  private rotate(tags: string[]): void {
    // move the duty one along: stop the first running auto unit, the standby takes over
    const ds = tags.map((t) => this.get(t)!).filter((d) => d && d.auto && !d.tripped);
    const r = ds.findIndex((d) => d.on);
    const s = ds.findIndex((d, i) => !d.on && i > r);
    if (r >= 0 && s >= 0) {
      ds[r].on = false;
      ds[s].on = true;
      this.log(`duty change: ${ds[r].tag} -> ${ds[s].tag}`);
    }
  }

  private auto(dt: number): void {
    const st = this.state;
    const g = (t: string) => this.get(t);
    const open = (t: string) => (g(t)?.f ?? 1);
    // intake: two of four pumps, duty change every 20 min; the motorized valve follows its pump
    const RP = ['01RP01', '01RP02', '01RP03', '01RP04'];
    this.rotT += dt;
    if (this.rotT > 1200) {
      this.rotT = 0;
      this.rotate(RP);
      this.rotate(['P-1', 'P-2', 'P-3', 'P-4']);
      this.rotate(['DPU-1', 'DPU-2', 'DPU-3']);
    }
    this.run(RP, st.sump > 0.5 ? 2 : 0);
    RP.forEach((t, i) => {
      const mv = g(`01MV0${i + 1}`);
      if (mv?.auto) mv.on = !!g(t)?.on;
    });
    // IPR: three of four pumps while the IPR holds water
    this.run(['P-1', 'P-2', 'P-3', 'P-4'], st.ipr > -4.0 ? 3 : 0);
    // trash rake: a 60 s cleaning run every 5 min; sand pump: 2 min every 15 min; scraper always
    const rake = g('01TR01');
    if (rake?.auto) rake.on = this.time % 300 < 60;
    const sp = g('01SP01');
    if (sp?.auto) sp.on = this.time % 900 < 120;
    const bs = g('01BS01');
    if (bs?.auto) bs.on = true;
    // chemical: dosing pumps and mixers run while raw water comes in; one booster pump
    for (const d of this.devices) if (d.area === 'Chemical / chlorine' && d.auto && !d.tag.startsWith('BP')) d.on = st.qWtp > 1;
    this.run(['BP-1', 'BP-2'], st.qWtp > 1 ? 1 : 0);
    // CWR distribution: two of three pumps, the third joins near the top water level; the delivery MV follows its pump
    const DPU = ['DPU-1', 'DPU-2', 'DPU-3'];
    this.run(DPU, st.cwr < 2.0 ? 0 : st.cwr > 6.6 ? 3 : st.cwr < 5.8 && this.get('DPU-3') ? 2 : this.runningOf(DPU));
    DPU.forEach((t, i) => {
      const mv = g(`MV-${i + 1}`);
      if (mv?.auto) mv.on = !!g(t)?.on;
    });
    // power at the CWR site: load shedding (3 min in every 25 min) on the 11 kV grid; the generator starts on its own 8 s after
    // the grid goes (the ATS changes over once it runs), stops 60 s after the grid is back
    st.grid = this.time % 1500 < 1320 || this.time < 600;
    const vcb = g('VCB-1');
    const mains = st.grid && (vcb ? vcb.f > 0.5 : true);
    const gen = g('GEN-1');
    if (mains) {
      this.noMainsT = 0;
      this.mainsT += dt;
    } else {
      this.noMainsT += dt;
      this.mainsT = 0;
    }
    if (mains !== this.wasMains) {
      this.log(mains ? 'grid power back at the CWR' : st.grid ? 'VCB-1 open: no grid power at the CWR' : 'grid failure (load shedding) at the CWR', !mains);
      this.wasMains = mains;
    }
    if (gen?.auto) {
      if (!mains && this.noMainsT > 8 && !gen.on) {
        gen.on = true;
        this.log('GEN-1 started (auto, grid failure)');
      }
      if (mains && this.mainsT > 60 && gen.on) {
        gen.on = false;
        this.log('GEN-1 stopped (auto, grid back)');
      }
    }
    st.power = mains ? 'Grid' : gen && gen.f > 0.95 && gen.on ? 'Generator' : 'None';
    // post-chlorination at the distribution main: doses while the distribution pumps deliver
    const cl = g('CL-1');
    if (cl?.auto) cl.on = st.qOut > 1;
    // OHT inlet valve: shuts near the HWL (34.30), opens again 0.6 m lower
    const iv = g('OHT-IV');
    if (iv?.auto) {
      if (st.oht >= 34.2) iv.on = false;
      else if (st.oht <= 33.6) iv.on = true;
    }
    // the hand valves and gates hold where the operator left them (auto keeps them as they are)
    void open;
  }

  private balance(dt: number): void {
    const st = this.state;
    const g = (t: string) => this.get(t);
    const f = (t: string) => g(t)?.f ?? 1;
    const h = dt / 3600;
    // intake pumps: 660 m3/h each against an open line; a shut line (motorized valve, header valve, raw water main) dead-heads
    const line = Math.min(f('01BV03'), Math.max(f('01BV01'), f('01BV02')), f('BFV-4'), f('BFV-3'), Math.max(f('BFV-1'), f('BFV-2')));
    let q = 0;
    ['01RP01', '01RP02', '01RP03', '01RP04'].forEach((t, i) => {
      const p = g(t);
      if (!p) return;
      const qi = 660 * p.f * f(`01MV0${i + 1}`) * line;
      q += qi;
      if (p.f > 0.95 && f(`01MV0${i + 1}`) < 0.05 && p.on) this.trip(p, 'discharge valve shut (no flow)');
      if (p.f > 0.95 && line < 0.05 && p.on) this.trip(p, 'raw water main shut (high pressure)');
      if (p.on && st.sump < -1.5) this.trip(p, 'low level in the sump');
    });
    st.qIntake = q;
    // reservoir: fed through the channel gate 01SG01 (screens, pre-settling tank) or the branch 01SG02, up to 3000 m3/h
    const inflow = Math.min(3000, 3000 * Math.max(f('01SG01'), f('01SG02'))) * (st.sump < 4.5 ? 1 : q / 3000);
    st.sump = Math.min(4.5, st.sump + ((inflow - q) * h) / 72);
    st.qMain = q;
    const a = f('BFV-1');
    const b = f('BFV-2');
    st.qIprIn = a + b > 0 ? (q * a) / (a + b) : 0;
    // IPR: 140.5 x 150.5 m, bottom -7.00, max +5.50; pumps P-1..P-4 300 m3/h each with their gate valves
    let qp = 0;
    ['P-1', 'P-2', 'P-3', 'P-4'].forEach((t, i) => {
      const p = g(t);
      if (!p) return;
      qp += 300 * p.f * f(`GV-${i + 1}`);
      if (p.f > 0.95 && f(`GV-${i + 1}`) < 0.05 && p.on) this.trip(p, 'gate valve shut (no flow)');
      if (p.on && st.ipr < -5.5) this.trip(p, 'low level in the IPR');
    });
    st.qIpr = qp;
    st.ipr = Math.max(-7, Math.min(5.5, st.ipr + ((st.qIprIn - qp) * h) / (140.5 * 150.5)));
    st.qWtp = qp + q - st.qIprIn;
    // filtered water (about 97 %, the rest goes to backwash / sludge) down the DN850 main into the CWR (about 1025 m2 of water);
    // the distribution pumps draw from it; over the HWL it overflows
    let qd = 0;
    for (const d of this.devices) {
      if (!d.tag.startsWith('DPU-')) continue;
      const n = d.tag.split('-')[1];
      const sv = this.get(`SV-${n}`) ? f(`SV-${n}`) : 1;
      const mv = this.get(`MV-${n}`) ? f(`MV-${n}`) : 1;
      qd += (d.on ? 1 : 0) * 450 * d.f * Math.min(sv, mv);
      if (d.on && d.f > 0.95 && sv < 0.05) this.trip(d, 'suction valve shut (dry running)');
      if (d.on && d.f > 0.95 && mv < 0.05) this.trip(d, 'delivery valve shut (no flow)');
      if (d.on && st.cwr < 1.6) this.trip(d, 'low level in the CWR');
    }
    st.qOut = qd;
    // the network: the town draws a varying demand (a day pressed into 30 min); the OHT floats on the main through its inlet
    // valve, takes the surplus and gives back when the pumps fall short; 78.5 m2 of water (10.0 m inside); overflow at the HWL
    st.qTown = 700 + 250 * Math.sin((this.time / 1800) * Math.PI * 2);
    const qo = (qd - st.qTown) * f('OHT-IV') - 300 * f('OHT-DV');
    st.oht = Math.max(27.3, Math.min(34.3, st.oht + (qo * h) / 78.5));
    st.cwr = Math.max(1.0, Math.min(7.2, st.cwr + ((st.qWtp * 0.97 - qd) * h) / 1025));
  }

  /**
   * Per frame. `p` = the player (world), `press` = O. Returns a line for the HUD when the player comes to a device or works it.
   */
  update(dt: number, p: THREE.Vector3, press: boolean): string | undefined {
    this.time += dt;
    this.auto(dt);
    this.balance(dt);
    for (const d of this.devices) {
      // with no power at the CWR site the motors there run down and the motorized valves stay where they are
      const handValve = d.tag.startsWith('SV-') || d.tag === 'OHT-DV';
      const want = this.powered(d) || handValve ? (d.on ? 1 : 0) : isValve(d.kind) ? d.f : 0;
      if (want > d.f) d.f = Math.min(1, d.f + d.rate * dt);
      else if (want < d.f) d.f = Math.max(0, d.f - d.rate * dt);
      d.set?.(d.f, dt);
    }
    // the device in reach
    let best = -1;
    let bd = 2.6;
    this.devices.forEach((d, i) => {
      if (!d.pos || Math.abs(p.y - d.pos.y) > 3) return;
      const dd = Math.hypot(p.x - d.pos.x, p.z - d.pos.z);
      if (dd < bd) {
        bd = dd;
        best = i;
      }
    });
    let msg: string | undefined;
    if (best >= 0) {
      const d = this.devices[best];
      if (press) {
        this.command(d, !d.on);
        msg = `⚙ ${d.tag} ${d.name}: ${MOVING[d.kind][d.on ? 0 : 1].toLowerCase()} (manual — Auto from the SCADA room)`;
      } else if (best !== this.near) msg = `⚙ ${d.tag} ${d.name}: ${this.word(d)}${d.auto ? ' (auto)' : ' (manual)'} — press O to ${d.on ? (d.kind === 'valve' || d.kind === 'gate' ? 'close' : 'stop') : d.kind === 'valve' || d.kind === 'gate' ? 'open' : 'start'}`;
    }
    this.near = best;
    if (this.lamps) {
      let i = 0;
      const blink = Math.floor(this.time * 3) % 2 === 0;
      for (const d of this.devices) {
        if (!d.pos) continue;
        this.lamps.setColorAt(i++, this.col.set(d.tripped ? (blink ? 0xffa020 : 0x302010) : d.f > 0.5 ? 0x20e050 : 0xe03030));
      }
      this.lamps.instanceColor!.needsUpdate = true;
    }
    return msg;
  }
}
