import { initQuality } from './core/Quality';
import { SiteEngine } from './site/SiteEngine';
import { unlockDev } from './site/siteFetch';

const container = document.getElementById('app');
if (!container) throw new Error('#app element not found');
// graphics preset (phone / tablet / PC): before the game modules read LOD, shadow and fog numbers
initQuality();

const bar = document.getElementById('load-bar') as HTMLDivElement;
const msg = document.getElementById('load-msg') as HTMLDivElement;
const progress = (f: number, text: string): void => {
  bar.style.width = `${Math.round(f * 100)}%`;
  msg.textContent = text;
};

unlockDev()
  .then(() => SiteEngine.create(container, progress))
  .then((engine) => {
    progress(1, 'Ready');
    engine.start();
    document.getElementById('loader')?.remove();
    if (import.meta.env.DEV) (window as unknown as { __site: SiteEngine }).__site = engine;
  })
  .catch((err) => {
    console.error(err);
    msg.textContent = 'Could not start: ' + String(err);
  });
