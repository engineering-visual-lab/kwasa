import * as THREE from 'three';
import { Settings } from './SiteSettings';

/**
 * Narrated camera tour of the Afilgate water supply (after the reference city's engineering-site tours): for each stop the
 * camera flies to the unit, circles it slowly, a yellow box marks it, an English voice explains it (browser speech, with
 * subtitles) and the tour moves on. The stops follow the water: river -> intake -> raw water main -> IPR -> IPR pumps ->
 * Parshall flume -> flocculation -> settling -> filters -> clear water reservoir -> distribution -> OHT.
 *
 * Y starts / stops, . next, , back, B pauses. Positions are site coordinates; the camera gets them through `toLocal` (the
 * floating origin).
 */
export interface TourStop {
  title: string;
  text: string;
  /** site position the camera looks at */
  at: THREE.Vector3;
  /** camera distance (m), elevation and azimuth (degrees, 0 = from +z) */
  dist: number;
  el: number;
  az: number;
  /** half size of the yellow box round the unit (none when omitted) */
  box?: [number, number, number];
  /** something to show at this stop (start a backwash, x-ray ...); undone with the returned function */
  enter?: () => (() => void) | void;
}

const TRAVEL = 3.6;
const ORBIT = 3; // degrees a second

const CSS = `
.st-sub{position:absolute;z-index:20;left:50%;bottom:7%;transform:translateX(-50%);max-width:min(860px,86vw);padding:10px 18px;border-radius:12px;
background:rgba(8,16,22,.78);color:#f4f7f8;font:16px/1.45 system-ui,sans-serif;text-align:center;pointer-events:none;backdrop-filter:blur(4px)}
.st-sub b{display:block;color:#ffd75a;font-size:14px;letter-spacing:.02em;margin-bottom:3px}
.st-bar{position:absolute;z-index:20;left:50%;top:60px;transform:translateX(-50%);padding:6px 14px;border-radius:10px;background:rgba(8,16,22,.7);
color:#cfe3ee;font:13px system-ui,sans-serif;pointer-events:none}
.st-bar kbd{display:inline-block;padding:0 5px;margin:0 2px;border-radius:4px;background:#2b3a44;border:1px solid #47606e;font:12px monospace}
`;

export class SiteTour {
  active = false;
  paused = false;
  index = -1;
  private t = 0;
  private az = 0;
  private fromPos = new THREE.Vector3();
  private fromLook = new THREE.Vector3();
  private look = new THREE.Vector3();
  private goal = new THREE.Vector3();
  private undo?: () => void;
  private sub: HTMLDivElement;
  private bar: HTMLDivElement;
  private box: THREE.Box3Helper;
  private voice: SpeechSynthesisVoice | null = null;
  private token = 0;
  private timer = 0;

  constructor(
    private stops: TourStop[],
    private camera: THREE.PerspectiveCamera,
    parent: HTMLElement,
    private scene: THREE.Object3D,
    /** site -> render coordinates (floating origin) */
    private toLocal: (site: THREE.Vector3, out: THREE.Vector3) => THREE.Vector3,
    /** ground height at a site point (keeps the camera over the ground) */
    private ground: (x: number, z: number) => number,
  ) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    this.sub = document.createElement('div');
    this.sub.className = 'st-sub';
    this.sub.style.display = 'none';
    this.bar = document.createElement('div');
    this.bar.className = 'st-bar';
    this.bar.style.display = 'none';
    parent.append(this.sub, this.bar);
    this.box = new THREE.Box3Helper(new THREE.Box3(), 0xffd400);
    this.box.visible = false;
    scene.add(this.box);
    if ('speechSynthesis' in window) {
      const pick = () => {
        const vs = speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith('en'));
        this.voice = vs.find((v) => /natural|neural|google uk|google us|samantha|daniel|aria|jenny/i.test(v.name)) ?? vs.find((v) => /en-gb/i.test(v.lang)) ?? vs[0] ?? null;
      };
      pick();
      speechSynthesis.addEventListener('voiceschanged', pick);
    }
  }

  start(i = 0): void {
    this.active = true;
    this.paused = false;
    this.look.set(0, 0, 0);
    this.goTo(i);
  }

  stop(): void {
    this.token++;
    window.clearTimeout(this.timer);
    this.silence();
    this.undo?.();
    this.undo = undefined;
    this.active = false;
    this.index = -1;
    this.box.visible = false;
    this.sub.style.display = 'none';
    this.bar.style.display = 'none';
  }

  next(): void {
    if (this.index + 1 >= this.stops.length) this.stop();
    else this.goTo(this.index + 1);
  }

  prev(): void {
    this.goTo(Math.max(0, this.index - 1));
  }

  togglePause(): void {
    if (!this.active) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.token++;
      window.clearTimeout(this.timer);
      this.silence();
    } else this.say(this.stops[this.index], this.token);
    this.showBar();
  }

  private goTo(i: number): void {
    const s = this.stops[i];
    if (!s) return;
    this.token++;
    window.clearTimeout(this.timer);
    this.silence();
    this.undo?.();
    this.undo = s.enter?.() ?? undefined;
    this.index = i;
    this.paused = false;
    this.t = 0;
    this.fromPos.copy(this.camera.position);
    this.fromLook.copy(this.look.lengthSq() > 0 ? this.look : this.toLocal(s.at, new THREE.Vector3()));
    this.az = THREE.MathUtils.degToRad(s.az);
    if (s.box) {
      this.box.box.setFromCenterAndSize(this.toLocal(s.at, new THREE.Vector3()), new THREE.Vector3(...s.box).multiplyScalar(2));
      this.box.visible = true;
    } else this.box.visible = false;
    this.showBar();
    this.say(s, this.token);
  }

  private showBar(): void {
    this.bar.style.display = '';
    this.bar.innerHTML = `Guided tour ${this.index + 1} / ${this.stops.length}${this.paused ? ' · paused' : ''} · <kbd>,</kbd> back <kbd>.</kbd> next <kbd>B</kbd> pause <kbd>Y</kbd> end`;
  }

  private silence(): void {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  private say(s: TourStop, token: number): void {
    const set = Settings.get();
    this.sub.style.display = set.subtitles ? '' : 'none';
    this.sub.innerHTML = `<b>${s.title}</b>${s.text}`;
    // a little after the camera has arrived, then on to the next stop when the line is done
    const done = () => {
      if (token !== this.token || this.paused) return;
      this.timer = window.setTimeout(() => token === this.token && !this.paused && this.next(), 1800);
    };
    const est = Math.max(6, 2 + s.text.length * 0.066 / set.voiceRate);
    if (!set.voice || !('speechSynthesis' in window)) {
      this.timer = window.setTimeout(done, est * 1000);
      return;
    }
    const u = new SpeechSynthesisUtterance(s.title.replace(/^\d+\.\s*/, '') + '. ' + s.text);
    u.lang = this.voice?.lang ?? 'en-GB';
    if (this.voice) u.voice = this.voice;
    u.rate = set.voiceRate;
    u.volume = set.sound ? set.volume : 0.8;
    let ended = false;
    u.onend = () => {
      ended = true;
      done();
    };
    // some browsers never fire onend (no voices installed): fall back to the estimate
    this.timer = window.setTimeout(() => !ended && done(), (est + 4) * 1000);
    speechSynthesis.speak(u);
  }

  /** Per frame while active: fly to the stop and circle it. */
  update(dt: number): void {
    if (!this.active || this.index < 0) return;
    const s = this.stops[this.index];
    this.t += dt;
    const k = Math.min(1, this.t / TRAVEL);
    const e = k * k * (3 - 2 * k);
    if (k >= 1 && !this.paused) this.az += THREE.MathUtils.degToRad(ORBIT) * dt;
    const el = THREE.MathUtils.degToRad(s.el);
    const r = s.dist * Math.cos(el);
    const site = new THREE.Vector3(s.at.x + r * Math.sin(this.az), s.at.y + s.dist * Math.sin(el), s.at.z + r * Math.cos(this.az));
    site.y = Math.max(site.y, this.ground(site.x, site.z) + 2.5);
    this.toLocal(site, this.goal);
    const target = this.toLocal(s.at, new THREE.Vector3());
    this.look.copy(this.fromLook).lerp(target, e);
    this.camera.position.copy(this.fromPos).lerp(this.goal, e);
    this.camera.lookAt(this.look);
    if (s.box) this.box.box.setFromCenterAndSize(target, new THREE.Vector3(...s.box).multiplyScalar(2));
  }
}
