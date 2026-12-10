#!/usr/bin/env bun
/**
 * cozy-harness [start]            start the dashboard server (default)
 * cozy-harness setup [--claude] [--codex] [--antigravity] [--dry-run]
 * cozy-harness doctor [--probe]
 * cozy-harness hook --provider <claude|codex|antigravity> ...   (called by agent hooks)
 * cozy-harness --version
 */
import pkg from '../package.json' with { type: 'json' };

const [cmd, ...rest] = process.argv.slice(2);

switch (cmd) {
  case undefined:
  case 'start':
    await import('../src/server/index.ts');
    break;
  case 'setup':
    (await import('../scripts/cli-tools.ts')).runSetup(rest);
    break;
  case 'doctor':
    await (await import('../scripts/cli-tools.ts')).runDoctor(rest);
    break;
  case 'hook':
    await (await import('../scripts/cozy-hook.ts')).runHook(rest);
    break;
  case '-v':
  case '--version':
    console.log(pkg.version);
    break;
  default:
    console.log(`cozy-harness ${pkg.version}

Usage:
  cozy-harness                 start the dashboard on http://127.0.0.1:4318
  cozy-harness setup [--claude] [--codex] [--antigravity] [--dry-run]
  cozy-harness doctor [--probe]
  cozy-harness --version`);
    process.exit(cmd === 'help' || cmd === '--help' || cmd === '-h' ? 0 : 1);
}
