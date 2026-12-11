import { build } from 'esbuild';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
const { metafile } = await build({
  absWorkingDir: cwd, entryPoints: ['src/server.mjs'], outfile: 'dist/server.mjs', bundle: true,
  platform: 'node', target: 'node22', format: 'esm', metafile: true, legalComments: 'inline',
  banner: { js: 'import { createRequire as __vasCreateRequire } from "node:module"; const require = __vasCreateRequire(import.meta.url);' },
});
const dirs = new Set();
for (const path of Object.keys(metafile.inputs)) {
  const matched = /^(.*(?:^|\/)node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path);
  if (matched) dirs.add(matched[1]);
  else if (path.startsWith('node_modules/')) {
    // Match dependencies resolved directly under this standalone package.
    dirs.add(path.match(/^node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0] ?? dirname(path));
  }
}
const notices = [];
for (const dir of Array.from(dirs).sort()) {
  const root = join(cwd, dir);
  const meta = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  const files = (await readdir(root)).filter(name => /^(licen[sc]e|copying|notice)(\.|$)/i.test(basename(name))).sort();
  if (!files.length) throw new Error(`No license notice found for bundled dependency ${meta.name}`);
  notices.push(`${meta.name} ${meta.version}\n${(await Promise.all(files.map(name => readFile(join(root, name), 'utf8')))).join('\n')}`);
}
if (!notices.length) throw new Error('Bundle is missing third-party notices');
await writeFile(join(cwd, 'dist/THIRD_PARTY_NOTICES.txt'), `${notices.join('\n\n---\n\n')}\n`);
