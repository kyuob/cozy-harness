import { mkdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const outDir = join(root, 'public');
mkdirSync(outDir, { recursive: true });

const result = await Bun.build({
  entrypoints: [join(root, 'src/client/main.ts')],
  outdir: outDir,
  target: 'browser',
  splitting: true,
  minify: true,
  sourcemap: 'linked',
  naming: '[name].[ext]',
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

copyFileSync(join(root, 'index.html'), join(outDir, 'index.html'));
copyFileSync(join(root, 'style.css'), join(outDir, 'style.css'));

const totalBytes = result.outputs.reduce((sum, o) => sum + o.size, 0);
console.log(`Built cozy-harness -> public/ (${totalBytes} bytes in ${result.outputs.length} files)`);
