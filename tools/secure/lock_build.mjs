// After `vite build`: the game code (dist/assets/index-*.js) is encrypted to dist/assets/game.enc and index.html gets the
// password page (tools/secure/loader.html). Without the password the deployed site holds no readable game code or data.
//   AFIL_PASS=... node tools/secure/lock_build.mjs
import fs from 'node:fs';
import { encrypt, lock, password } from './crypto.mjs';

const D = 'dist';
if (!fs.existsSync(`${D}/site/lock.json`)) {
  console.error('dist/site/lock.json missing: run tools/secure/encrypt_assets.mjs first');
  process.exit(1);
}
const pass = password();
fs.copyFileSync(`${D}/site/lock.json`, `${D}/lock.json`);
const key = await lock(D, pass); // same salt as the data files, a fresh check text
fs.unlinkSync(`${D}/lock.json`);
const lockJson = fs.readFileSync(`${D}/site/lock.json`, 'utf8');
// the check must decrypt with this password: re-write the data lock with the new check (same salt)
const js = fs.readdirSync(`${D}/assets`).filter((f) => /^index-.*\.js$/.test(f));
if (js.length !== 1) throw new Error('expected one game chunk, found ' + js.join(', '));
const code = fs.readFileSync(`${D}/assets/${js[0]}`);
fs.writeFileSync(`${D}/assets/game.enc`, await encrypt(key, code));
fs.unlinkSync(`${D}/assets/${js[0]}`);
for (const f of fs.readdirSync(`${D}/assets`)) if (f.endsWith('.js.map')) fs.unlinkSync(`${D}/assets/${f}`);
let html = fs.readFileSync(`${D}/index.html`, 'utf8');
html = html.replace(/<script type="module"[^>]*src="[^"]*index-[^"]*\.js"[^>]*><\/script>/, '');
const loader = fs.readFileSync('tools/secure/loader.html', 'utf8');
html = html.replace('</body>', loader + '\n</body>');
fs.writeFileSync(`${D}/index.html`, html);
console.log('locked:', js[0], '-> assets/game.enc', JSON.parse(lockJson).iter, 'iterations');
