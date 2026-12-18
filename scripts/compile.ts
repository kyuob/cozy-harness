/**
 * Build a self-contained folder: dist/cozy-harness-<os>-<arch>/{cozy-harness, public/, themes/}.
 * The executable embeds the Bun runtime and server code; web assets and themes sit next to it.
 *
 *   bun run compile [--target bun-darwin-arm64]
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = join(import.meta.dir, '..');
const targetIdx = process.argv.indexOf('--target');
const target = targetIdx > 0 ? process.argv[targetIdx + 1]! : `bun-${process.platform}-${process.arch}`;
const outDir = join(root, 'dist', target.replace(/^bun-/, 'cozy-harness-'));
const exe = join(outDir, process.platform === 'win32' && !target.includes('darwin') && !target.includes('linux') ? 'cozy-harness.exe' : 'cozy-harness');

const build = Bun.spawnSync([process.execPath, 'run', 'build'], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (build.exitCode !== 0) process.exit(build.exitCode ?? 1);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const compile = Bun.spawnSync(
  [process.execPath, 'build', '--compile', '--minify', `--target=${target}`, join(root, 'bin', 'cozy-harness.ts'), '--outfile', exe],
  { cwd: root, stdout: 'inherit', stderr: 'inherit' },
);
if (compile.exitCode !== 0) process.exit(compile.exitCode ?? 1);

for (const dir of ['public', 'themes']) {
  if (!existsSync(join(root, dir))) throw new Error(`missing ${dir}/`);
  cpSync(join(root, dir), join(outDir, dir), { recursive: true, filter: (src) => !basename(src).startsWith('.') && !src.endsWith('.map') });
}
console.log(`✅ ${outDir}`);
