import { copyFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

// Cached index.html files keep requesting previous hashed entries after a deploy.
// Copy current entries under known legacy names so a stale page still boots.
const LEGACY_ENTRIES = [
  'index-D5dYZMEV.js',
  'index-WIpi96I6.js',
  'index-CVIHrH1-.js',
  'index-DxjmBvsg.js',
  'index-3SDH2ZT3.css',
];

const assetsDir = resolve(process.cwd(), 'dist/assets');
const files = readdirSync(assetsDir);

for (const extension of ['js', 'css']) {
  const pattern = new RegExp(`^index-[\\w-]+\\.${extension}$`);
  const aliases = LEGACY_ENTRIES.filter((name) => name.endsWith(`.${extension}`));
  const current = files.filter((name) => pattern.test(name) && !aliases.includes(name));

  if (current.length !== 1) {
    console.warn(
      `Expected one current ${extension} entry, found ${current.length}; skipping aliases.`,
    );
    continue;
  }

  const source = resolve(assetsDir, current[0]);
  for (const alias of aliases) copyFileSync(source, resolve(assetsDir, alias));
}
