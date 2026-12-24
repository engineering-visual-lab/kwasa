/**
 * Player settings of the site game, kept in localStorage (this browser only). Every part of the game reads `Settings.get()`
 * when it needs a value; the settings panel and the keys change them with `Settings.set()`.
 */
export type LabelMode = 'near' | 'all' | 'off';
export type ShadowMode = 'off' | 'low' | 'medium' | 'high';

export interface SiteSettingsData {
  /** name boards over the units: near the camera (160 m), all of them, or none */
  labels: LabelMode;
  /** the key help box (H) */
  help: boolean;
  /** the mini map */
  minimap: boolean;
  /** the position box (UTM, ground, eye) */
  info: boolean;
  /** sound on, master volume 0..1, plant / water sounds, surroundings (birds, crickets) */
  sound: boolean;
  volume: number;
  ambience: boolean;
  /** guided tour narration: voice on, subtitles on, speaking rate */
  voice: boolean;
  subtitles: boolean;
  voiceRate: number;
  /** shadows */
  shadows: ShadowMode;
  /** mouse look sensitivity factor */
  mouse: number;
  /** field of view, degrees */
  fov: number;
}

const DEFAULTS: SiteSettingsData = {
  labels: 'near',
  help: true,
  minimap: true,
  info: true,
  sound: true,
  volume: 0.2,
  ambience: true,
  voice: true,
  subtitles: true,
  voiceRate: 1,
  shadows: 'medium',
  mouse: 1,
  fov: 65,
};

const KEY = 'afilgate.viewer';

class Store {
  private data: SiteSettingsData = { ...DEFAULTS };
  private subs: ((s: SiteSettingsData) => void)[] = [];

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.data = { ...DEFAULTS, ...(JSON.parse(raw) as Partial<SiteSettingsData>) };
    } catch {
      /* ignore */
    }
  }

  get(): Readonly<SiteSettingsData> {
    return this.data;
  }

  set<K extends keyof SiteSettingsData>(k: K, v: SiteSettingsData[K]): void {
    if (this.data[k] === v) return;
    this.data = { ...this.data, [k]: v };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      /* ignore */
    }
    for (const f of this.subs) f(this.data);
  }

  reset(): void {
    this.data = { ...DEFAULTS };
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    for (const f of this.subs) f(this.data);
  }

  /** called now and on every change */
  watch(f: (s: SiteSettingsData) => void): void {
    this.subs.push(f);
    f(this.data);
  }
}

export const Settings = new Store();
export const LABEL_NEXT: Record<LabelMode, LabelMode> = { near: 'all', all: 'off', off: 'near' };
