import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function portFile(): string {
  return join(process.env.COZY_TEST_HOME || homedir(), '.cozy-harness', 'port');
}

export function dashboardPort(): number {
  let value = process.env.PORT;
  if (value === undefined) {
    try {
      value = readFileSync(portFile(), 'utf8').trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 4318;
      throw error;
    }
  }
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid dashboard port');
  return port;
}

export function hookUrl(): string {
  return process.env.COZY_HARNESS_URL || `http://127.0.0.1:${dashboardPort()}/api/hook`;
}
