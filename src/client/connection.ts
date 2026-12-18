// Native handoff stays in memory. Remove it before the dashboard initializes.
const fragment = new URLSearchParams(location.hash.slice(1));
const access = fragment.get('cozy');
if (access) history.replaceState(null, '', location.pathname + location.search);

export function serverFetch(path: string, init: RequestInit = {}) {
  const url = new URL(path,location.href);
  if (url.origin !== location.origin) throw new Error('Unexpected origin');
  const headers = new Headers(init.headers);
  if (access) headers.set('X-Cozy-Session', access);
  return fetch(url, { ...init, headers, redirect: 'error', cache: 'no-store' });
}
export const streamQuery = access ? '?access=' + encodeURIComponent(access) : '';
