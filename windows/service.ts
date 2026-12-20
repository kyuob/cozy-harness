// Bundled GUI sidecar only. No command dispatcher and no unauthenticated desktop mode.
if (!/^[A-F0-9]{64}$/.test(process.env.COZY_APP_ACCESS ?? '') ||
    !process.env.COZY_APP_PROVIDERS || process.env.HOST !== '127.0.0.1') process.exit(2);
// Wait for the parent to attach its kill-on-close job before any imports start workers.
if ((await Bun.stdin.text()).trim() !== 'start') process.exit(2);
process.env.COZY_WINDOWS_DESKTOP = '1';
await import('../src/server/index.ts');
export {};
