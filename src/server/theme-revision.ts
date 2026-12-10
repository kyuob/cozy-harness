import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';

/**
 * Content hash of theme.json + stage background (12 hex chars).
 * Saved drag positions carry it, so refreshing a theme's art or anchors invalidates stale overrides.
 */
export function themeRevision(themeDir: string, manifestBytes: Uint8Array, bgRel: string): string {
  const h = createHash('sha1').update(manifestBytes);
  const bgPath = resolve(themeDir, bgRel);
  if (bgPath.startsWith(themeDir + sep) && existsSync(bgPath)) h.update(readFileSync(bgPath));
  return h.digest('hex').slice(0, 12);
}
