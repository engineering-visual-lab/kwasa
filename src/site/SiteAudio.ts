import * as THREE from 'three';
import type { Device } from './PlantControl';

/**
 * Site sound, all procedural (Web Audio, no sound files), in site coordinates:
 *
 *  - machines: the nearest running pumps / motors hum (100 Hz mains hum with its harmonics, bearing and flow noise), the
 *    scraper and the trash rake grind slowly, the diesel generator rumbles at its firing rate, motorized valves and gates whine
 *    while they move; louder and brighter close by, muffled further off, panned left / right with the camera;
 *  - water: the hydraulic jump in the Parshall flume roars with the plant flow, the flocculators trickle, a filter in its backwash
 *    gurgles (air scour) and rushes (water wash), the river and the intake channel murmur;
 *  - surroundings: by day wind and birds (short chirps and calls), at night crickets, frogs and a far dog now and then;
 *  - footsteps on foot.
 *
 * The AudioContext starts on the first key / click (the browser needs a gesture). K mutes.
 */
export interface Source {
  /** site position */
  p: THREE.Vector3;
  kind: 'jump' | 'trickle' | 'scour' | 'wash' | 'river' | 'channel';
  /** 0..1 how loud now */
  level: () => number;
}

type MKind = 'pump' | 'motor' | 'diesel' | 'actuator';

class Voice {
  readonly out: GainNode;
  readonly pan: StereoPannerNode;
  readonly lp: BiquadFilterNode;
  constructor(protected ctx: AudioContext, dest: AudioNode) {
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 8000;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.pan = ctx.createStereoPanner();
    this.lp.connect(this.out).connect(this.pan).connect(dest);
  }
  set(param: AudioParam, v: number, tc = 0.12): void {
    param.setTargetAtTime(v, this.ctx.currentTime, tc);
  }
  place(vol: number, pan: number, cutoff: number): void {
    this.set(this.out.gain, vol);
    this.set(this.pan.pan, pan, 0.08);
    this.set(this.lp.frequency, cutoff, 0.15);
  }
}

/** A machine: hum partials + band noise + an amplitude wobble (firing rate for the diesel). */
class MachineVoice extends Voice {
  private osc: OscillatorNode[] = [];
  private og: GainNode[] = [];
  private nf: BiquadFilterNode;
  private ng: GainNode;
  private am: OscillatorNode;
  private amg: GainNode;
  kind: MKind | null = null;
  constructor(ctx: AudioContext, dest: AudioNode, noise: AudioBuffer) {
    super(ctx, dest);
    const body = ctx.createGain();
    body.gain.value = 1;
    const wob = ctx.createGain();
    wob.gain.value = 1;
    body.connect(wob).connect(this.lp);
    for (let i = 0; i < 4; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      g.gain.value = 0;
      o.connect(g).connect(body);
      o.start();
      this.osc.push(o);
      this.og.push(g);
    }
    const n = ctx.createBufferSource();
    n.buffer = noise;
    n.loop = true;
    this.nf = ctx.createBiquadFilter();
    this.nf.type = 'bandpass';
    this.ng = ctx.createGain();
    this.ng.gain.value = 0;
    n.connect(this.nf).connect(this.ng).connect(body);
    n.start();
    this.am = ctx.createOscillator();
    this.amg = ctx.createGain();
    this.amg.gain.value = 0;
    this.am.connect(this.amg).connect(wob.gain);
    this.am.start();
  }
  setKind(k: MKind): void {
    if (this.kind === k) return;
    this.kind = k;
    const P: Record<MKind, { f: number[]; g: number[]; nf: number; q: number; ng: number; am: number; amg: number; wave: OscillatorType }> = {
      // induction motor + pump: 100 Hz magnetic hum, slot harmonics, flow / bearing noise
      pump: { f: [100, 200, 300, 1180], g: [0.32, 0.14, 0.1, 0.03], nf: 900, q: 0.7, ng: 0.22, am: 0.4, amg: 0.05, wave: 'sine' },
      // slow geared drive (scraper, rake, mixer): lower hum, gear whine, grinding noise
      motor: { f: [100, 150, 620, 1240], g: [0.18, 0.1, 0.05, 0.02], nf: 380, q: 1.2, ng: 0.25, am: 3.1, amg: 0.25, wave: 'sine' },
      // diesel generator 1500 rpm, 6 cylinders: firing 75 Hz, rough, exhaust roar
      diesel: { f: [37.5, 75, 150, 225], g: [0.35, 0.4, 0.18, 0.08], nf: 260, q: 0.6, ng: 0.55, am: 75, amg: 0.5, wave: 'sawtooth' },
      // valve actuator: small motor whine through a gearbox
      actuator: { f: [380, 760, 1140, 95], g: [0.12, 0.06, 0.03, 0.05], nf: 1600, q: 1.5, ng: 0.1, am: 7, amg: 0.2, wave: 'sawtooth' },
    };
    const p = P[k];
    this.osc.forEach((o, i) => {
      o.type = i === 0 || k === 'diesel' ? p.wave : 'sine';
      o.frequency.value = p.f[i];
      this.og[i].gain.value = p.g[i];
    });
    this.nf.frequency.value = p.nf;
    this.nf.Q.value = p.q;
    this.ng.gain.value = p.ng;
    this.am.frequency.value = p.am;
    this.amg.gain.value = p.amg;
  }
}

/** Water: filtered noise with a slow random swell (gurgle for the air scour). */
class WaterVoice extends Voice {
  private bp: BiquadFilterNode;
  private hp: BiquadFilterNode;
  private sw: GainNode;
  private lfo: OscillatorNode;
  private lfoG: GainNode;
  kind: Source['kind'] | null = null;
  constructor(ctx: AudioContext, dest: AudioNode, noise: AudioBuffer) {
    super(ctx, dest);
    const n = ctx.createBufferSource();
    n.buffer = noise;
    n.loop = true;
    n.playbackRate.value = 0.93;
    this.hp = ctx.createBiquadFilter();
    this.hp.type = 'highpass';
    this.bp = ctx.createBiquadFilter();
    this.bp.type = 'bandpass';
    this.sw = ctx.createGain();
    this.sw.gain.value = 1;
    this.lfo = ctx.createOscillator();
    this.lfoG = ctx.createGain();
    this.lfo.connect(this.lfoG).connect(this.sw.gain);
    this.lfo.start();
    n.connect(this.hp).connect(this.bp).connect(this.sw).connect(this.lp);
    n.start();
  }
  setKind(k: Source['kind']): void {
    if (this.kind === k) return;
    this.kind = k;
    const P: Record<Source['kind'], [number, number, number, number, number]> = {
      // highpass, band centre, Q, swell rate, swell depth
      jump: [150, 900, 0.35, 0.7, 0.25],
      trickle: [900, 3200, 0.8, 5.3, 0.45],
      scour: [120, 520, 1.1, 9.0, 0.85],
      wash: [200, 1300, 0.4, 0.9, 0.3],
      river: [80, 420, 0.5, 0.13, 0.35],
      channel: [300, 1500, 0.6, 1.7, 0.3],
    };
    const [hp, bp, q, r, d] = P[k];
    this.hp.frequency.value = hp;
    this.bp.frequency.value = bp;
    this.bp.Q.value = q;
    this.lfo.frequency.value = r;
    this.lfoG.gain.value = d;
  }
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export class SiteAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private amb: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private machines: MachineVoice[] = [];
  private waters: WaterVoice[] = [];
  private wind?: { g: GainNode; f: BiquadFilterNode };
  private muted = false;
  private nextBird = 2;
  private nextCricket = 0;
  private nextFrog = 1;
  private nextDog = 40;
  private stepD = 0;
  private lastP = new THREE.Vector3();
  private right = new THREE.Vector3();
  private v = new THREE.Vector3();
  private moving = new Map<Device, number>();

  constructor(readonly sources: Source[]) {
    const start = () => this.ensure();
    window.addEventListener('keydown', start);
    window.addEventListener('pointerdown', start);
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : this.vol, this.ctx.currentTime, 0.1);
  }

  private vol = 0.85;
  private ambOn = true;
  /** Settings: master volume 0..1 and the surroundings (wind, birds, crickets, frogs, dog) on / off. */
  setLevels(volume: number, ambience: boolean): void {
    this.vol = volume;
    this.ambOn = ambience;
    if (this.master && this.ctx && !this.muted) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.1);
    if (this.amb && this.ctx) this.amb.gain.setTargetAtTime(ambience ? 1 : 0, this.ctx.currentTime, 0.1);
  }

  private ensure(): void {
    if (typeof AudioContext === 'undefined') return;
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18;
      comp.ratio.value = 4;
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.vol;
      this.master.connect(comp);
      this.amb = ctx.createGain();
      this.amb.gain.value = this.ambOn ? 1 : 0;
      this.amb.connect(this.master);
      const len = ctx.sampleRate * 3;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      for (let i = 0; i < 4; i++) this.machines.push(new MachineVoice(ctx, this.master, buf));
      for (let i = 0; i < 3; i++) this.waters.push(new WaterVoice(ctx, this.master, buf));
      // wind: low noise, slowly breathing
      const n = ctx.createBufferSource();
      n.buffer = buf;
      n.loop = true;
      n.playbackRate.value = 0.5;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 380;
      const g = ctx.createGain();
      g.gain.value = 0;
      n.connect(f).connect(g).connect(this.amb);
      n.start();
      this.wind = { g, f };
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** where a sound at site position `p` sits for the listener: volume factor (ref = distance of full volume), pan, cut-off */
  private where(p: THREE.Vector3, at: THREE.Vector3, ref: number, range: number): [number, number, number, number] {
    const d = Math.hypot(p.x - at.x, p.y - at.y, p.z - at.z);
    if (d > range) return [0, 0, 1000, d];
    this.v.set(p.x - at.x, 0, p.z - at.z);
    const pan = this.v.lengthSq() > 0.01 ? clamp(this.v.normalize().dot(this.right), -1, 1) * 0.8 : 0;
    const fade = clamp((range - d) / (range * 0.25), 0, 1);
    const vol = fade / (1 + Math.pow(d / ref, 1.6));
    const cutoff = clamp(14000 / (1 + d / (ref * 2.5)), 700, 14000);
    return [vol, pan, cutoff, d];
  }

  /**
   * Per frame. `at` = the listener (site), `cam` = the camera (for left / right), `devices` = the plant devices, `night` 0..1,
   * `walking` = on foot (footsteps), `enclosed` = in the Jeep cab (the outside is muffled).
   */
  update(dt: number, at: THREE.Vector3, cam: THREE.Camera, devices: readonly Device[], night: number, walking: boolean, enclosed: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise || ctx.state !== 'running') {
      this.lastP.copy(at);
      return;
    }
    this.right.set(1, 0, 0).applyQuaternion(cam.quaternion).setY(0).normalize();
    const muffle = enclosed ? 0.35 : 1;
    // ---- machines: the nearest running ones (and valves on the move)
    const cand: { d: Device; k: MKind; lvl: number; w: [number, number, number, number] }[] = [];
    for (const d of devices) {
      if (!d.pos) continue;
      const last = this.moving.get(d) ?? d.f;
      const mov = Math.abs(d.f - last) > 1e-5;
      this.moving.set(d, d.f);
      let k: MKind | null = null;
      let lvl = 0;
      if (d.kind === 'genset') (k = 'diesel'), (lvl = d.f * 1.6);
      else if (d.kind === 'pump') (k = 'pump'), (lvl = d.f * (d.tag.startsWith('01RP') || d.tag.startsWith('01SP') ? 0.35 : 1));
      else if (d.kind === 'scraper' || d.kind === 'rake' || d.kind === 'mixer') (k = 'motor'), (lvl = d.f * 0.8);
      else if ((d.kind === 'valve' || d.kind === 'gate') && mov) (k = 'actuator'), (lvl = 0.6);
      if (!k || lvl < 0.02) continue;
      const w = this.where(d.pos, at, k === 'diesel' ? 6 : 3, k === 'diesel' ? 120 : 45);
      if (w[0] * lvl < 0.002) continue;
      cand.push({ d, k, lvl, w });
    }
    cand.sort((a, b) => b.lvl * b.w[0] - a.lvl * a.w[0]);
    this.machines.forEach((mv, i) => {
      const c = cand[i];
      if (!c) return mv.place(0, 0, 2000);
      mv.setKind(c.k);
      mv.place(c.lvl * c.w[0] * 0.5 * muffle, c.w[1], c.w[2] * (enclosed ? 0.3 : 1));
    });
    // ---- water
    const ws = this.sources
      .map((s) => {
        const lvl = s.level();
        const ref = s.kind === 'river' ? 25 : s.kind === 'jump' ? 6 : 4;
        const w = this.where(s.p, at, ref, s.kind === 'river' ? 260 : 70);
        return { s, lvl, w };
      })
      .filter((x) => x.lvl * x.w[0] > 0.002)
      .sort((a, b) => b.lvl * b.w[0] - a.lvl * a.w[0]);
    this.waters.forEach((wv, i) => {
      const c = ws[i];
      if (!c) return wv.place(0, 0, 2000);
      wv.setKind(c.s.kind);
      wv.place(c.lvl * c.w[0] * 0.55 * muffle, c.w[1], c.w[2] * (enclosed ? 0.3 : 1));
    });
    // ---- surroundings
    const t = ctx.currentTime;
    if (this.wind) {
      const gust = 0.5 + 0.5 * Math.sin(t * 0.13) * Math.sin(t * 0.071 + 1.3);
      this.wind.g.gain.setTargetAtTime((0.025 + 0.05 * gust) * (1 - night * 0.5) * muffle, t, 0.5);
      this.wind.f.frequency.setTargetAtTime(260 + 300 * gust, t, 0.5);
    }
    const amb = this.amb!;
    if (night < 0.5) {
      this.nextBird -= dt;
      if (this.nextBird <= 0) {
        this.nextBird = 0.6 + Math.random() * 3.5;
        this.bird(amb, (1 - night * 2) * muffle);
      }
    }
    if (night > 0.3) {
      this.nextCricket -= dt;
      if (this.nextCricket <= 0) {
        this.nextCricket = 0.35 + Math.random() * 0.5;
        this.cricket(amb, night * muffle);
      }
      this.nextFrog -= dt;
      if (this.nextFrog <= 0) {
        this.nextFrog = 0.5 + Math.random() * 2.2;
        this.frog(amb, night * muffle);
      }
      this.nextDog -= dt;
      if (this.nextDog <= 0) {
        this.nextDog = 35 + Math.random() * 60;
        this.dog(amb, night * muffle * 0.6);
      }
    }
    // ---- footsteps
    const moved = Math.hypot(at.x - this.lastP.x, at.z - this.lastP.z);
    this.lastP.copy(at);
    if (walking && moved < 1.5) {
      this.stepD += moved;
      const stride = moved / Math.max(dt, 1e-3) > 3.5 ? 1.35 : 0.75;
      if (this.stepD > stride) {
        this.stepD = 0;
        this.step();
      }
    }
  }

  // ------------------------------------------------------------------ one-shot sounds
  private tone(dest: AudioNode, f0: number, f1: number, dur: number, gain: number, type: OscillatorType = 'sine', delay = 0, pan = 0): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private bird(dest: AudioNode, k: number): void {
    if (k <= 0.01) return;
    const pan = Math.random() * 1.6 - 0.8;
    const base = 2200 + Math.random() * 2600;
    const kind = Math.random();
    if (kind < 0.45) {
      // a quick run of chirps
      const n = 2 + Math.floor(Math.random() * 5);
      for (let i = 0; i < n; i++) this.tone(dest, base * (1 + Math.random() * 0.2), base * 1.5, 0.06 + Math.random() * 0.04, 0.035 * k, 'sine', i * 0.11, pan);
    } else if (kind < 0.75) {
      // a two-note call (koel / doel-like whistle)
      this.tone(dest, base * 0.45, base * 0.62, 0.28, 0.04 * k, 'sine', 0, pan);
      this.tone(dest, base * 0.62, base * 0.5, 0.3, 0.035 * k, 'sine', 0.34, pan);
    } else {
      // a trill
      for (let i = 0; i < 8; i++) this.tone(dest, base * 1.2, base * 1.05, 0.035, 0.025 * k, 'triangle', i * 0.045, pan);
    }
  }

  private cricket(dest: AudioNode, k: number): void {
    const pan = Math.random() * 1.8 - 0.9;
    const f = 4300 + Math.random() * 900;
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) this.tone(dest, f, f * 0.98, 0.028, 0.012 * k, 'sine', i * 0.05, pan);
  }

  private frog(dest: AudioNode, k: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const pan = Math.random() * 1.6 - 0.8;
    const f = 120 + Math.random() * 140;
    const reps = 1 + Math.floor(Math.random() * 3);
    for (let r = 0; r < reps; r++) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.setValueAtTime(f, t + r * 0.22);
      o.frequency.linearRampToValueAtTime(f * 0.8, t + r * 0.22 + 0.14);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * 4;
      bp.Q.value = 3;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t + r * 0.22);
      g.gain.linearRampToValueAtTime(0.05 * k, t + r * 0.22 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + r * 0.22 + 0.16);
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      o.connect(bp).connect(g).connect(p).connect(dest);
      o.start(t + r * 0.22);
      o.stop(t + r * 0.22 + 0.2);
    }
  }

  private dog(dest: AudioNode, k: number): void {
    const pan = Math.random() * 1.6 - 0.8;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      this.tone(dest, 520, 300, 0.16, 0.05 * k, 'sawtooth', i * 0.38, pan);
      this.tone(dest, 900, 450, 0.12, 0.02 * k, 'square', i * 0.38, pan);
    }
  }

  private step(): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 700 + Math.random() * 500;
    bp.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.09, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    s.connect(bp).connect(g).connect(this.master!);
    s.start(t, Math.random() * 2, 0.15);
  }
}
