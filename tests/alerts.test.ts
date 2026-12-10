import { describe, expect, test } from 'bun:test';
import { alertActions, nextAlertMode, parseAlertMode } from '../src/shared/alerts.ts';

describe('alert mode', () => {
  test('cycles sound -> sound+notify -> off -> sound', () => {
    expect(nextAlertMode('sound')).toBe('sound+notify');
    expect(nextAlertMode('sound+notify')).toBe('off');
    expect(nextAlertMode('off')).toBe('sound');
  });

  test('unknown stored values fall back to sound', () => {
    expect(parseAlertMode(null)).toBe('sound');
    expect(parseAlertMode('loud')).toBe('sound');
    expect(parseAlertMode('off')).toBe('off');
  });
});

describe('alertActions', () => {
  test('only a rise in waiting requests alerts', () => {
    expect(alertActions('sound', 1, 1, true, 'granted')).toEqual({ chime: false, notify: false });
    expect(alertActions('sound', 2, 1, true, 'granted')).toEqual({ chime: false, notify: false });
    expect(alertActions('sound', 0, 1, false, 'default')).toEqual({ chime: true, notify: false });
  });

  test('off is silent', () => {
    expect(alertActions('off', 0, 3, true, 'granted')).toEqual({ chime: false, notify: false });
  });

  test('desktop notification needs the mode, a hidden tab and permission', () => {
    expect(alertActions('sound+notify', 0, 1, true, 'granted')).toEqual({ chime: true, notify: true });
    expect(alertActions('sound+notify', 0, 1, false, 'granted')).toEqual({ chime: true, notify: false });
    expect(alertActions('sound+notify', 0, 1, true, 'denied')).toEqual({ chime: true, notify: false });
    expect(alertActions('sound', 0, 1, true, 'granted')).toEqual({ chime: true, notify: false });
  });
});
