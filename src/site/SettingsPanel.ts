import { Settings, type SiteSettingsData, type LabelMode, type ShadowMode } from './SiteSettings';

/**
 * Settings panel of the site game: Esc (or the gear button at the top right) opens it. Everything is kept in this browser
 * (Settings, localStorage) and applied at once; "Reset" brings back the defaults.
 */
export type TimeChoice = 'day' | 'night' | 'cycle';

export interface SettingsHooks {
  /** current day / night mode and a way to change it (not stored: ?night / ?cycle in the link start in that mode) */
  time(): TimeChoice;
  setTime(m: TimeChoice): void;
  /** start the guided tour */
  tour(): void;
  /** true while another window (SCADA panel) has the Esc key */
  busy(): boolean;
}

const CSS = `
.sp-gear{position:absolute;right:140px;top:calc(10px + env(safe-area-inset-top,0px));z-index:30;width:36px;height:36px;border-radius:10px;border:1px solid #47606e;
background:rgba(8,16,22,.72);color:#dfeaf0;font-size:19px;cursor:pointer;line-height:34px;text-align:center;padding:0}
.sp-gear:hover{background:rgba(30,50,62,.9)}
.sp-wrap{position:absolute;inset:0;z-index:1100;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.35)}
.stp{width:min(560px,94vw);max-height:88vh;overflow:auto;padding:16px 20px 14px;border-radius:14px;background:rgba(12,22,30,.95);
color:#e6eef2;font:14px system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.5)}
.stp h2{margin:0 0 6px;font-size:18px;display:flex;justify-content:space-between;align-items:center}
.stp h3{margin:14px 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#ffd75a}
.stp .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.06)}
.stp .seg{display:flex;gap:3px}
.stp .seg button,.stp .btn{border:1px solid #47606e;background:#1d2c36;color:#dfeaf0;border-radius:7px;padding:4px 10px;cursor:pointer;font:13px system-ui}
.stp .seg button.on{background:#2f8f6a;border-color:#3fb487;color:#fff}
.stp input[type=range]{width:170px}
.stp .val{display:inline-block;width:42px;text-align:right;color:#9fb6c2;font:12px monospace}
.stp .foot{display:flex;justify-content:space-between;margin-top:14px}
.stp .x{background:none;border:none;color:#9fb6c2;font-size:20px;cursor:pointer}
`;

type Opt<T extends string> = [T, string][];

export class SettingsPanel {
  private wrap: HTMLDivElement;
  private body: HTMLDivElement;
  private open_ = false;

  constructor(parent: HTMLElement, private hooks: SettingsHooks) {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const gear = document.createElement('button');
    gear.className = 'sp-gear';
    gear.title = 'Settings (Esc)';
    gear.textContent = '⚙';
    gear.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });
    this.wrap = document.createElement('div');
    this.wrap.className = 'sp-wrap';
    this.wrap.style.display = 'none';
    this.wrap.addEventListener('pointerdown', (e) => {
      if (e.target === this.wrap) this.toggle(false);
      e.stopPropagation();
    });
    this.wrap.addEventListener('keydown', (e) => e.stopPropagation());
    this.body = document.createElement('div');
    this.body.className = 'stp';
    this.wrap.appendChild(this.body);
    parent.append(gear, this.wrap);
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (!this.open_ && this.hooks.busy()) return;
      this.toggle();
    });
    Settings.watch(() => this.open_ && this.render());
  }

  get isOpen(): boolean {
    return this.open_;
  }

  toggle(open = !this.open_): void {
    this.open_ = open;
    this.wrap.style.display = open ? '' : 'none';
    if (open) {
      if (document.pointerLockElement) document.exitPointerLock();
      this.render();
    }
  }

  private render(): void {
    const s = Settings.get();
    const b = this.body;
    b.innerHTML = '';
    const head = document.createElement('h2');
    head.innerHTML = '<span>⚙ Settings</span>';
    const x = document.createElement('button');
    x.className = 'x';
    x.textContent = '✕';
    x.onclick = () => this.toggle(false);
    head.appendChild(x);
    b.appendChild(head);

    this.h('Display');
    this.seg<LabelMode>('Name labels (I)', [['near', 'Near'], ['all', 'All'], ['off', 'Off']], s.labels, (v) => Settings.set('labels', v));
    this.onOff('Key help (H)', 'help');
    this.onOff('Mini map (M)', 'minimap');
    this.onOff('Position box', 'info');
    this.seg<TimeChoice>('Time of day (\\)', [['day', 'Day'], ['night', 'Night'], ['cycle', 'Cycle']], this.hooks.time(), (v) => {
      this.hooks.setTime(v);
      this.render();
    });
    this.seg<ShadowMode>('Shadows', [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], s.shadows, (v) => Settings.set('shadows', v));
    this.slider('Field of view', 'fov', 50, 95, 1, (v) => `${v}°`);

    this.h('Sound');
    this.onOff('Sound (K)', 'sound');
    this.slider('Volume', 'volume', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`);
    this.onOff('Birds, wind, crickets', 'ambience');

    this.h('Guided tour (Y)');
    this.onOff('English voice', 'voice');
    this.onOff('Subtitles', 'subtitles');
    this.slider('Voice speed', 'voiceRate', 0.7, 1.4, 0.05, (v) => `${v.toFixed(2)}×`);

    this.h('Controls');
    this.slider('Mouse sensitivity', 'mouse', 0.3, 2.5, 0.05, (v) => `${v.toFixed(2)}×`);

    const foot = document.createElement('div');
    foot.className = 'foot';
    const reset = document.createElement('button');
    reset.className = 'btn';
    reset.textContent = 'Reset to defaults';
    reset.onclick = () => Settings.reset();
    const tour = document.createElement('button');
    tour.className = 'btn';
    tour.textContent = '▶ Start guided tour';
    tour.onclick = () => {
      this.toggle(false);
      this.hooks.tour();
    };
    foot.append(reset, tour);
    b.appendChild(foot);
  }

  private h(t: string): void {
    const e = document.createElement('h3');
    e.textContent = t;
    this.body.appendChild(e);
  }

  private row(label: string): HTMLDivElement {
    const r = document.createElement('div');
    r.className = 'row';
    const l = document.createElement('span');
    l.textContent = label;
    r.appendChild(l);
    this.body.appendChild(r);
    return r;
  }

  private seg<T extends string>(label: string, opts: Opt<T>, cur: T, set: (v: T) => void): void {
    const r = this.row(label);
    const g = document.createElement('div');
    g.className = 'seg';
    for (const [v, t] of opts) {
      const bt = document.createElement('button');
      bt.textContent = t;
      if (v === cur) bt.className = 'on';
      bt.onclick = () => set(v);
      g.appendChild(bt);
    }
    r.appendChild(g);
  }

  private onOff(label: string, key: { [K in keyof SiteSettingsData]: SiteSettingsData[K] extends boolean ? K : never }[keyof SiteSettingsData]): void {
    const cur = Settings.get()[key] ? 'on' : 'off';
    this.seg(label, [['on', 'On'], ['off', 'Off']], cur, (v) => Settings.set(key, v === 'on'));
  }

  private slider(
    label: string,
    key: { [K in keyof SiteSettingsData]: SiteSettingsData[K] extends number ? K : never }[keyof SiteSettingsData],
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string,
  ): void {
    const r = this.row(label);
    const box = document.createElement('span');
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(step);
    inp.value = String(Settings.get()[key]);
    const val = document.createElement('span');
    val.className = 'val';
    val.textContent = fmt(Settings.get()[key]);
    // live value while dragging; stored on release (no rebuild of the panel under the mouse)
    inp.oninput = () => (val.textContent = fmt(Number(inp.value)));
    inp.onchange = () => Settings.set(key, Number(inp.value));
    box.append(inp, val);
    r.appendChild(box);
  }
}
