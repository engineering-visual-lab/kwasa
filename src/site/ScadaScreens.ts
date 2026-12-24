import * as THREE from 'three';

/**
 * SCADA screens of the admin building (1st floor SCADA room): canvas textures drawn once a second.
 *  - overview: plant mimic, river -> intake -> raw water main -> IPR (4 pumps) -> Parshall flume -> flocculators ->
 *    clarifiers -> 8 rapid sand filters -> CWR, with pump and valve states, flows and levels
 *  - trend: flow / turbidity / chlorine trends
 *  - alarms: alarm and event list
 *  - wall: the video wall (3 x 2 panels), overview plus filter page and trends
 *  - rack: server / network rack front (LEDs)
 *  - hmiSmall: the panel HMI, clock: wall clock
 * The plant state comes from `source` (set by the engine; until the plant is wired to SCADA a small simulation runs).
 */

export type ScadaFilterState = string; // 'filtering' | 'draining' | 'air scour' | 'water wash' | 'refill'

export interface ScadaSource {
  /** Running state of the IPR pumps (P-1 .. P-4). */
  pumps?: () => boolean[];
  /** Flow into the Parshall flume, m3/h (the plant control's water balance). */
  flow?: () => number;
  /** Filter bed states (F-1 .. F-8). */
  filters?: () => ScadaFilterState[];
}

const BG = '#0b1620';
const LINE = '#3a7bd5';
const WATER = '#2f9be0';
const RUN = '#26c75a';
const STOP = '#d43b3b';
const TXT = '#cfe3f2';
const DIM = '#6f8798';
const AMBER = '#f0b429';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D, THREE.CanvasTexture] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return [c, g, t];
}

export class ScadaScreens {
  readonly overview: THREE.CanvasTexture;
  readonly trend: THREE.CanvasTexture;
  readonly alarms: THREE.CanvasTexture;
  readonly wall: THREE.CanvasTexture;
  readonly rack: THREE.CanvasTexture;
  readonly hmiSmall: THREE.CanvasTexture;
  readonly clock: THREE.CanvasTexture;
  source: ScadaSource = {};

  private g: Record<string, CanvasRenderingContext2D> = {};
  private last = -1;
  private hist: { q: number; ntu: number; cl: number }[] = [];
  private events: [string, string, string][] = [];
  private prevPumps: boolean[] = [];
  private prevFilters: string[] = [];

  constructor() {
    const mk = (k: string, w: number, h: number) => {
      const [, g, t] = canvas(w, h);
      this.g[k] = g;
      return t;
    };
    this.overview = mk('overview', 1024, 600);
    this.trend = mk('trend', 1024, 600);
    this.alarms = mk('alarms', 1024, 600);
    this.wall = mk('wall', 2048, 768);
    this.rack = mk('rack', 256, 768);
    this.hmiSmall = mk('hmiSmall', 512, 320);
    this.clock = mk('clock', 256, 256);
    this.events = [
      ['06:00:00', 'EVT', 'Shift A logged in (operator)'],
      ['06:02:14', 'EVT', 'IPR P-1 started (auto)'],
      ['06:02:40', 'EVT', 'IPR P-2 started (auto)'],
      ['06:05:10', 'ALM', 'Alum dosing pump DP-2 standby fault - ACK'],
    ];
    this.update(0);
  }

  // ------------------------------------------------------------------ plant state
  private pumps(time: number): boolean[] {
    if (this.source.pumps) return this.source.pumps();
    // 3 duty + 1 standby, duty rotates every 10 min
    const r = Math.floor(time / 600) % 4;
    return [0, 1, 2, 3].map((i) => i !== r);
  }

  private filters(time: number): ScadaFilterState[] {
    if (this.source.filters) return this.source.filters();
    const cyc = time % 240;
    const i = Math.floor(time / 240) % 8;
    return [...Array(8)].map((_, k) => (k !== i ? 'filtering' : cyc < 35 ? 'draining' : cyc < 85 ? 'air scour' : cyc < 165 ? 'water wash' : cyc < 210 ? 'refill' : 'filtering'));
  }

  private stamp(time: number): string {
    const s = Math.floor(6 * 3600 + 600 + time);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${p(Math.floor(s / 3600) % 24)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
  }

  /** Redraws (once a second). */
  update(time: number): void {
    const sec = Math.floor(time);
    if (sec === this.last) return;
    this.last = sec;
    const pumps = this.pumps(time);
    const filters = this.filters(time);
    // events from state changes
    pumps.forEach((on, i) => {
      if (this.prevPumps.length && this.prevPumps[i] !== on) this.event(time, 'EVT', `IPR P-${i + 1} ${on ? 'started' : 'stopped'}`);
    });
    filters.forEach((st, i) => {
      if (this.prevFilters.length && this.prevFilters[i] !== st) this.event(time, st === 'filtering' ? 'EVT' : 'ALM', `Filter F-${i + 1}: ${label(st)}`);
    });
    this.prevPumps = pumps;
    this.prevFilters = filters;
    const n = pumps.filter(Boolean).length;
    const q = this.source.flow ? this.source.flow() : n * 290 + Math.sin(time * 0.05) * 6; // m3/h, 20 MLD ~ 833 m3/h + plant water
    const ntu = 0.35 + 0.08 * Math.sin(time * 0.031) + (filters.some((f) => f === 'refill') ? 0.25 : 0);
    const cl = 0.6 + 0.05 * Math.sin(time * 0.02);
    this.hist.push({ q, ntu, cl });
    if (this.hist.length > 240) this.hist.shift();

    this.drawMimic(this.g.overview, 1024, 600, pumps, filters, q, ntu, cl, time);
    this.drawTrend(this.g.trend, 1024, 600);
    this.drawAlarms(this.g.alarms, 1024, 600);
    this.drawWall(pumps, filters, q, ntu, cl, time);
    this.drawRack(time);
    this.drawSmall(pumps, q, time);
    this.drawClock(time);
    for (const t of [this.overview, this.trend, this.alarms, this.wall, this.rack, this.hmiSmall, this.clock]) t.needsUpdate = true;
  }

  private event(time: number, kind: string, text: string): void {
    this.events.push([this.stamp(time), kind, text]);
    if (this.events.length > 30) this.events.shift();
  }

  // ------------------------------------------------------------------ pages
  private header(g: CanvasRenderingContext2D, w: number, title: string, time: number): void {
    g.fillStyle = '#132636';
    g.fillRect(0, 0, w, 40);
    g.fillStyle = TXT;
    g.font = 'bold 20px sans-serif';
    g.textBaseline = 'middle';
    g.fillText('AFILGATE 20 MLD SWTP  -  ' + title, 14, 20);
    g.textAlign = 'right';
    g.fillText(this.stamp(time), w - 14, 20);
    g.textAlign = 'left';
  }

  private drawMimic(g: CanvasRenderingContext2D, w: number, h: number, pumps: boolean[], filters: ScadaFilterState[], q: number, ntu: number, cl: number, time: number): void {
    g.save();
    g.scale(w / 1024, h / 600);
    g.fillStyle = BG;
    g.fillRect(0, 0, 1024, 600);
    this.header(g, 1024, 'PLANT OVERVIEW', time);
    const anyOn = pumps.some(Boolean);
    const flowDash = (time * 4) % 16;
    const pipe = (pts: [number, number][], flowing: boolean) => {
      g.strokeStyle = LINE;
      g.lineWidth = 7;
      g.setLineDash([]);
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
      if (flowing) {
        g.strokeStyle = '#9fd3ff';
        g.lineWidth = 2;
        g.setLineDash([6, 10]);
        g.lineDashOffset = -flowDash;
        g.stroke();
        g.setLineDash([]);
      }
    };
    const tank = (x: number, y: number, tw: number, th: number, lvl: number, name: string) => {
      g.strokeStyle = '#8aa4b8';
      g.lineWidth = 2;
      g.strokeRect(x, y, tw, th);
      g.fillStyle = WATER;
      g.fillRect(x + 2, y + th * (1 - lvl), tw - 4, th * lvl - 2);
      g.fillStyle = TXT;
      g.font = '14px sans-serif';
      g.fillText(name, x, y + th + 16);
    };
    const valve = (x: number, y: number, open: boolean) => {
      g.fillStyle = open ? RUN : STOP;
      g.beginPath();
      g.moveTo(x - 9, y - 7);
      g.lineTo(x + 9, y + 7);
      g.lineTo(x + 9, y - 7);
      g.lineTo(x - 9, y + 7);
      g.closePath();
      g.fill();
    };
    // river and intake
    g.fillStyle = '#1d4f78';
    g.fillRect(20, 90, 60, 140);
    g.fillStyle = TXT;
    g.font = '14px sans-serif';
    g.fillText('RIVER', 26, 248);
    tank(110, 120, 70, 100, 0.7, 'INTAKE');
    pipe([[180, 190], [300, 190]], anyOn);
    g.fillText('RWTM', 220, 180);
    // IPR with 4 pumps
    tank(300, 110, 150, 120, 0.62, 'IPR SUMP');
    pumps.forEach((on, i) => {
      const x = 322 + i * 36;
      g.fillStyle = on ? RUN : STOP;
      g.beginPath();
      g.arc(x, 150, 13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#000';
      g.font = 'bold 11px sans-serif';
      g.textAlign = 'center';
      g.fillText('P' + (i + 1), x, 151);
      g.textAlign = 'left';
      valve(x, 95, on);
    });
    pipe([[322, 80], [520, 80], [520, 140]], anyOn);
    // Parshall flume, flocculators, clarifiers
    g.fillStyle = TXT;
    g.font = '14px sans-serif';
    tank(490, 140, 60, 40, 0.5, 'PARSHALL');
    pipe([[550, 160], [590, 160]], anyOn);
    tank(590, 120, 90, 80, 0.85, 'FLOCCULATOR');
    pipe([[680, 160], [710, 160]], anyOn);
    tank(710, 110, 120, 100, 0.88, 'CLARIFIER');
    // scraper bridge indicator
    g.fillStyle = anyOn ? RUN : STOP;
    g.fillRect(710 + ((time * 6) % 110), 104, 8, 8);
    pipe([[830, 160], [870, 160], [870, 290]], anyOn);
    // 8 filters
    filters.forEach((st, i) => {
      const x = 470 + (i % 4) * 100;
      const y = 300 + Math.floor(i / 4) * 120;
      const lvl = st === 'draining' ? 0.25 : st === 'air scour' || st === 'water wash' ? 0.45 : st === 'refill' ? 0.6 : 0.8;
      tank(x, y, 80, 80, lvl, `F-${i + 1}`);
      g.fillStyle = st === 'filtering' ? RUN : AMBER;
      g.font = '12px sans-serif';
      g.fillText(label(st), x + 30, y + 96);
      if (st === 'air scour') {
        g.fillStyle = '#e8f6ff';
        for (let k = 0; k < 8; k++) g.fillRect(x + 8 + ((k * 23 + time * 13) % 64), y + 40 + ((k * 17 + time * 31) % 34), 3, 3);
      }
      valve(x + 40, y - 10, st === 'filtering');
    });
    pipe([[870, 290], [470, 290]], anyOn);
    // CWR
    pipe([[380, 340], [300, 340], [300, 460]], anyOn);
    tank(150, 400, 140, 110, 0.74, 'CWR');
    pipe([[150, 470], [60, 470]], anyOn);
    g.fillStyle = TXT;
    g.fillText('TO CITY', 30, 494);
    // readings
    g.fillStyle = '#132636';
    g.fillRect(20, 280, 260, 100);
    g.fillStyle = TXT;
    g.font = '16px monospace';
    g.fillText(`FLOW   ${q.toFixed(0).padStart(5)} m3/h`, 30, 305);
    g.fillText(`TURB   ${ntu.toFixed(2).padStart(5)} NTU`, 30, 330);
    g.fillText(`Cl2    ${cl.toFixed(2).padStart(5)} mg/l`, 30, 355);
    g.restore();
  }

  private drawTrend(g: CanvasRenderingContext2D, w: number, h: number): void {
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);
    this.header(g, w, 'TRENDS', this.last);
    const series: [string, string, (v: { q: number; ntu: number; cl: number }) => number, number, number][] = [
      ['Raw water flow m3/h', '#4fc3f7', (v) => v.q, 0, 1300],
      ['Filtered turbidity NTU', AMBER, (v) => v.ntu, 0, 1.2],
      ['Residual chlorine mg/l', RUN, (v) => v.cl, 0, 1.2],
    ];
    const top = 60;
    const bh = (h - top - 20) / 3;
    series.forEach(([name, col, f, lo, hi], k) => {
      const y0 = top + k * bh;
      g.strokeStyle = '#22394c';
      g.lineWidth = 1;
      for (let i = 0; i <= 4; i++) {
        g.beginPath();
        g.moveTo(60, y0 + 20 + ((bh - 30) * i) / 4);
        g.lineTo(w - 20, y0 + 20 + ((bh - 30) * i) / 4);
        g.stroke();
      }
      g.fillStyle = col;
      g.font = '16px sans-serif';
      g.fillText(name, 60, y0 + 12);
      g.strokeStyle = col;
      g.lineWidth = 3;
      g.beginPath();
      this.hist.forEach((v, i) => {
        const x = 60 + ((w - 80) * i) / 239;
        const y = y0 + bh - 10 - ((f(v) - lo) / (hi - lo)) * (bh - 30);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      g.stroke();
    });
  }

  private drawAlarms(g: CanvasRenderingContext2D, w: number, h: number): void {
    g.fillStyle = BG;
    g.fillRect(0, 0, w, h);
    this.header(g, w, 'ALARMS & EVENTS', this.last);
    g.font = '18px monospace';
    const rows = this.events.slice(-20).reverse();
    rows.forEach(([t, k, s], i) => {
      const y = 70 + i * 26;
      if (k === 'ALM') {
        g.fillStyle = '#3a1414';
        g.fillRect(10, y - 18, w - 20, 24);
      }
      g.fillStyle = k === 'ALM' ? '#ff7b7b' : TXT;
      g.fillText(`${t}  ${k}  ${s}`, 20, y);
    });
  }

  private drawWall(pumps: boolean[], filters: ScadaFilterState[], q: number, ntu: number, cl: number, time: number): void {
    const g = this.g.wall;
    // left 2/3: overview over 4 panels, right column: trends (top) and alarms (bottom)
    g.save();
    this.drawMimic(g, 1365, 768, pumps, filters, q, ntu, cl, time);
    g.restore();
    const sub = (src: CanvasRenderingContext2D, y: number) => g.drawImage(src.canvas, 1366, y, 682, 384);
    sub(this.g.trend, 0);
    sub(this.g.alarms, 384);
    // bezel lines between the panels
    g.fillStyle = '#000';
    for (const x of [682, 1365]) g.fillRect(x - 2, 0, 4, 768);
    g.fillRect(0, 382, 2048, 4);
  }

  private drawRack(time: number): void {
    const g = this.g.rack;
    g.fillStyle = '#15171a';
    g.fillRect(0, 0, 256, 768);
    for (let u = 0; u < 14; u++) {
      const y = 20 + u * 52;
      g.fillStyle = u % 5 === 2 ? '#2b2f35' : '#202328';
      g.fillRect(16, y, 224, 44);
      for (let l = 0; l < 6; l++) {
        const on = Math.sin(time * (3 + l) + u * 7 + l * 3) > -0.2;
        g.fillStyle = on ? (l % 3 === 2 ? AMBER : RUN) : '#123016';
        g.fillRect(28 + l * 14, y + 16, 8, 8);
      }
      g.fillStyle = '#3a3f46';
      for (let p = 0; p < 8; p++) g.fillRect(130 + p * 12, y + 14, 8, 14);
    }
  }

  private drawSmall(pumps: boolean[], q: number, time: number): void {
    const g = this.g.hmiSmall;
    g.fillStyle = BG;
    g.fillRect(0, 0, 512, 320);
    g.fillStyle = TXT;
    g.font = 'bold 26px sans-serif';
    g.fillText('PLC PANEL', 20, 40);
    g.font = '22px monospace';
    pumps.forEach((on, i) => {
      g.fillStyle = on ? RUN : STOP;
      g.fillRect(20 + i * 120, 70, 100, 60);
      g.fillStyle = '#000';
      g.fillText(`P${i + 1} ${on ? 'ON' : 'OFF'}`, 28 + i * 120, 108);
    });
    g.fillStyle = TXT;
    g.fillText(`Q ${q.toFixed(0)} m3/h`, 20, 190);
    g.fillText(this.stamp(time), 20, 240);
    g.fillStyle = Math.floor(time) % 2 ? RUN : '#0d3a1a';
    g.beginPath();
    g.arc(470, 40, 12, 0, Math.PI * 2);
    g.fill();
  }

  private drawClock(time: number): void {
    const g = this.g.clock;
    g.fillStyle = '#f4f4f0';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#222';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 118, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      g.lineWidth = 6;
      g.beginPath();
      g.moveTo(128 + Math.sin(a) * 96, 128 - Math.cos(a) * 96);
      g.lineTo(128 + Math.sin(a) * 110, 128 - Math.cos(a) * 110);
      g.stroke();
    }
    const s = 6 * 3600 + 600 + time;
    const hand = (a: number, len: number, wdt: number, col: string) => {
      g.strokeStyle = col;
      g.lineWidth = wdt;
      g.beginPath();
      g.moveTo(128, 128);
      g.lineTo(128 + Math.sin(a) * len, 128 - Math.cos(a) * len);
      g.stroke();
    };
    hand((((s / 3600) % 12) * Math.PI) / 6, 60, 10, '#111');
    hand((((s / 60) % 60) * Math.PI) / 30, 90, 6, '#111');
    hand(((Math.floor(s) % 60) * Math.PI) / 30, 100, 2, '#c22');
  }
}

function label(st: string): string {
  return st === 'filtering' ? 'FILTERING' : st === 'draining' ? 'DRAIN' : st === 'air scour' ? 'AIR SCOUR' : st === 'water wash' ? 'BACKWASH' : st === 'refill' ? 'REFILL' : st.toUpperCase();
}
