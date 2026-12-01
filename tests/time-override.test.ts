import { describe, it, expect } from 'vitest';
import {
  isValidTimeOverride,
  computeVirtualNow,
  createTimeOverrideForTarget,
  shiftTimeOverride,
  toggleFreezeTimeOverride,
  formatDateTimeLocal,
  parseDateTimeLocal,
} from '../src/lib/time-override.js';
import { handleMessage } from '../src/background/message-handler.js';

describe('time-override helpers', () => {
  const baseReal = Date.UTC(2026, 11, 2, 10, 0, 0); // 2026-12-02T10:00:00Z

  it('returns real time when override is null or disabled', () => {
    expect(computeVirtualNow(null, baseReal)).toBe(baseReal);
    expect(computeVirtualNow({ enabled: false, offsetMs: 9999, frozen: false, frozenAtMs: 0 }, baseReal)).toBe(baseReal);
  });

  it('shifts time forward/backward and continues ticking when unfrozen', () => {
    const target = baseReal + 3_600_000; // +1h
    const override = createTimeOverrideForTarget(target, baseReal, false);
    expect(isValidTimeOverride(override)).toBe(true);
    expect(computeVirtualNow(override, baseReal)).toBe(target);
    // 5 seconds later in real time → 5 seconds later in virtual time
    expect(computeVirtualNow(override, baseReal + 5_000)).toBe(target + 5_000);
  });

  it('holds exact timestamp when frozen', () => {
    const target = baseReal + 86_400_000; // +1d
    const override = createTimeOverrideForTarget(target, baseReal, true);
    expect(computeVirtualNow(override, baseReal + 60_000)).toBe(target);
  });

  it('shifts cumulatively and toggles freeze cleanly', () => {
    const plus1h = shiftTimeOverride(null, 3_600_000, baseReal);
    const plus2h = shiftTimeOverride(plus1h, 3_600_000, baseReal);
    expect(computeVirtualNow(plus2h, baseReal)).toBe(baseReal + 7_200_000);

    const frozen = toggleFreezeTimeOverride(plus2h, baseReal + 10_000);
    expect(frozen.frozen).toBe(true);
    expect(computeVirtualNow(frozen, baseReal + 99_000)).toBe(baseReal + 7_210_000);

    const resumed = toggleFreezeTimeOverride(frozen, baseReal + 99_000);
    expect(resumed.frozen).toBe(false);
    expect(computeVirtualNow(resumed, baseReal + 100_000)).toBe(baseReal + 7_211_000);
  });

  it('round-trips local datetime formatting and parsing', () => {
    const formatted = formatDateTimeLocal(baseReal);
    expect(formatted).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
    expect(parseDateTimeLocal(formatted)).toBe(baseReal);
    expect(parseDateTimeLocal('invalid')).toBeNull();
  });
});

describe('background timeOverride message handlers', () => {
  it('stores, reads, includes in bootstrap, and clears per-tab timeOverride', async () => {
    const target = Date.UTC(2027, 0, 1, 9, 0, 0);
    const override = createTimeOverrideForTarget(target, Date.UTC(2026, 11, 2, 0, 0, 0), false);

    const setRes = await handleMessage(
      { action: 'setTimeOverride', payload: { tabId: 55, timeOverride: override } },
      {} as chrome.runtime.MessageSender
    ) as { success: boolean; timeOverride: unknown };
    expect(setRes.success).toBe(true);
    expect(setRes.timeOverride).toEqual(override);

    const getRes = await handleMessage(
      { action: 'getTimeOverride', payload: { tabId: 55 } },
      {} as chrome.runtime.MessageSender
    ) as { timeOverride: unknown };
    expect(getRes.timeOverride).toEqual(override);

    const bootRes = await handleMessage(
      { action: 'getSessionForBootstrap', payload: { tabId: 55 } },
      {} as chrome.runtime.MessageSender
    ) as { sessionId: string; timeOverride: unknown };
    expect(bootRes.sessionId).toBe('default');
    expect(bootRes.timeOverride).toEqual(override);

    const clearRes = await handleMessage(
      { action: 'setTimeOverride', payload: { tabId: 55, timeOverride: null } },
      {} as chrome.runtime.MessageSender
    ) as { success: boolean; timeOverride: unknown };
    expect(clearRes.success).toBe(true);
    expect(clearRes.timeOverride).toBeNull();
  });
});
