import { dirname, join, resolve } from 'node:path';

/** True when running inside a `bun build --compile` executable (sources live in Bun's virtual /$bunfs). */
export const IS_COMPILED = import.meta.dir.startsWith('/$bunfs') || import.meta.dir.includes('~BUN');

/**
 * Folder that holds `public/` and `themes/`.
 * Source checkout or npm install: the package root. Compiled binary: the folder next to the executable.
 * `COZY_HARNESS_ROOT` overrides both (the macOS app points it at its Resources folder).
 */
export const ROOT_DIR = process.env.COZY_HARNESS_ROOT
  ? resolve(process.env.COZY_HARNESS_ROOT)
  : IS_COMPILED
    ? dirname(process.execPath)
    : resolve(join(import.meta.dir, '..', '..'));
