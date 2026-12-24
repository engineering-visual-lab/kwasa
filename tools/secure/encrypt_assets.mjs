// secret/site/* (plain, not in git) -> public/site/<name>.enc + public/site/lock.json.  AFIL_PASS=... node tools/secure/encrypt_assets.mjs
import fs from 'node:fs';
import { encrypt, lock, password } from './crypto.mjs';

const SRC = 'secret/site';
const DST = 'public/site';
fs.mkdirSync(DST, { recursive: true });
const key = await lock(DST, password());
for (const f of fs.readdirSync(DST)) if (f.endsWith('.enc')) fs.unlinkSync(`${DST}/${f}`);
let n = 0;
for (const name of fs.readdirSync(SRC)) {
  const data = fs.readFileSync(`${SRC}/${name}`);
  fs.writeFileSync(`${DST}/${name}.enc`, await encrypt(key, data));
  n++;
}
if (fs.existsSync('secret/net')) for (const name of fs.readdirSync('secret/net')) { fs.writeFileSync(`${DST}/${name}.enc`, await encrypt(key, fs.readFileSync(`secret/net/${name}`))); n++; }
console.log(`encrypted ${n} files into ${DST}`);
