// The standalone CLI keeps its existing defaults. An empty app selection is demo-only.
export function connected(provider: string, selection = process.env.COZY_APP_PROVIDERS): boolean {
  if (selection === undefined) return true;
  const id = ['antigravity', 'gemini'].includes(provider) ? 'agy' : provider;
  return ['codex', 'claude', 'agy'].includes(id) && selection.split(',').includes(id);
}
export const demoOnly = !['codex','claude','agy'].some(id => connected(id));
