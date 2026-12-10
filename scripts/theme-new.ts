/**
 * Scaffold a new theme pack by copying an existing one.
 *
 *   bun run theme:new <id> [--from <theme-id>]
 *
 * The copy keeps zones, anchors, hub slots and sprite sheets so the new theme runs right away,
 * and drops everything tied to the old stage picture (walkable floor, colliders, occluders, walk graph).
 */
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const THEMES_DIR = resolve(join(import.meta.dir, '..', 'themes'));
const ID_RE = /^[a-z0-9-]{1,32}$/; // no "_" so <theme>_<species>_2x2.png inbox names stay unambiguous

function die(msg: string): never {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const id = args[0];
if (!id || id.startsWith('-')) die('usage: bun run theme:new <id> [--from <theme-id>]');
if (!ID_RE.test(id)) die(`theme id "${id}" must match ${ID_RE} (lowercase letters, digits, "-")`);
const fromIdx = args.indexOf('--from');
const from = fromIdx >= 0 ? args[fromIdx + 1] : 'library';
if (!from) die('--from needs a theme id');

const src = join(THEMES_DIR, from);
const dst = join(THEMES_DIR, id);
if (!existsSync(join(src, 'theme.json'))) die(`source theme "${from}" not found in themes/`);
if (existsSync(dst)) die(`themes/${id} already exists`);

cpSync(src, dst, { recursive: true });

const manifestPath = join(dst, 'theme.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
const dropped: string[] = [];
for (const key of ['walkable', 'colliders', 'occluders', 'walkGraph']) {
  if (key in manifest) {
    dropped.push(key);
    delete manifest[key];
  }
}
for (const dir of ['occluders', 'foreground']) {
  if (existsSync(join(dst, dir))) rmSync(join(dst, dir), { recursive: true, force: true });
}
manifest.id = id;
manifest.name = { ko: `새 테마 (${id})`, en: `New theme (${id})` };
manifest.occluders = [];
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

writeFileSync(
  join(dst, 'CREDITS.md'),
  `# Theme Pack Credits — New theme (\`${id}\`)

- **License:** MIT (same as \`cozy-harness\`)
- **Stage (\`stage/bg.webp\`):** TODO — describe how the 2720×1530 stage was made (tool, prompt source, edits).
- **Sprite sheets (\`sheets/*_2x2.webp\`):** TODO — list species and how they were made. Copied from \`${from}\` until replaced.
- **Shared sheets:** TODO — species without their own sheet and which sheet they reuse.
- **No third-party trademarks:** TODO — confirm all characters, props and architecture are original.
`,
);

console.log(`✅ Created themes/${id} from "${from}"${dropped.length ? ` (dropped ${dropped.join(', ')} — they belong to the old stage)` : ''}

Next steps:
  1. Put the new art in _inbox/:  ${id}_bg.png  and  ${id}_<species>_2x2.png  (optional: ${id}_<species>_<state>_2x2.png)
  2. bun run theme:ingest                 # stage -> 2720x1530 webp, sheets -> 512x512 webp, theme.json wired
  3. Edit themes/${id}/theme.json: name, icon, zones labels/anchors, hubSlots (anchors = feet on open floor)
  4. bun run theme:preview ${id} --grid   # look at _preview/${id}.png; optionally add walkable/colliders
  5. bun run theme:validate
  6. Fill in themes/${id}/CREDITS.md`);
