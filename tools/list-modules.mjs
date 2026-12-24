import { build } from 'vite';
const mods = new Set();
await build({ logLevel: 'silent', build: { write: false }, plugins: [{ name: 'list', moduleParsed(info) { mods.add(info.id); }, load(id) { mods.add(id); return null; } }] });
const fs = await import('fs');
fs.writeFileSync('/tmp/mods.txt', [...mods].filter((m) => m.includes('/src/')).sort().join('\n'));
