import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from './evidence.ts';
import { notFound, pages } from './views.ts';

const web = dirname(fileURLToPath(import.meta.url));
const assets = ['style.css', 'mark.svg', 'app.js', 'timing.js'];

export function build(root: string) {
  const archive = load(root);
  const files = new Map<string, string>();
  for (const asset of assets) files.set(asset, readFileSync(join(web, asset), 'utf8'));
  files.set('copy.js', readFileSync(join(web, 'content', 'copy.ts'), 'utf8'));
  for (const { path, html } of pages(archive)) files.set(join(path.slice(1), 'index.html'), html);
  files.set('404.html', notFound());
  for (const [path, raw] of archive.files) files.set(join('runs', path), raw);

  // Validate and render before replacing the previous site. No incremental copies of stale runs.
  const out = join(root, 'web', 'out');
  rmSync(out, { recursive: true, force: true });
  for (const [path, contents] of files) {
    const target = join(out, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents, 'utf8');
  }
  return files.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Built ${build(dirname(web))} files in web/out`);
}
