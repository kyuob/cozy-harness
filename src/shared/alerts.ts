/** How the app tells you a live agent is waiting for approval. */
export type AlertMode = 'sound' | 'sound+notify' | 'off';

export const ALERT_MODES: readonly AlertMode[] = ['sound', 'sound+notify', 'off'];

export function parseAlertMode(raw: string | null | undefined): AlertMode {
  return ALERT_MODES.includes(raw as AlertMode) ? (raw as AlertMode) : 'sound';
}

export function nextAlertMode(mode: AlertMode): AlertMode {
  return ALERT_MODES[(ALERT_MODES.indexOf(mode) + 1) % ALERT_MODES.length]!;
}

/**
 * What to do when the number of live approval requests changes.
 * Only an increase alerts; a desktop notification needs permission and is skipped while the tab is visible.
 */
export function alertActions(
  mode: AlertMode,
  prevWaiting: number,
  waiting: number,
  tabHidden: boolean,
  permission: 'granted' | 'denied' | 'default' | 'unsupported',
): { chime: boolean; notify: boolean } {
  if (mode === 'off' || waiting <= prevWaiting) return { chime: false, notify: false };
  return { chime: true, notify: mode === 'sound+notify' && tabHidden && permission === 'granted' };
}
