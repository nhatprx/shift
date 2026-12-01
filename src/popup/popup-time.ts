// popup-time.ts — Inline Time Travel (virtual clock) panel inside the popup.
// Allows setting any exact date/time, quick-jumping (+/- hours/days), freezing,
// and resetting back to real time for the active tab.

import type { TimeOverride } from '../lib/types.js';
import {
  computeVirtualNow,
  createTimeOverrideForTarget,
  shiftTimeOverride,
  toggleFreezeTimeOverride,
  formatDateTimeLocal,
  parseDateTimeLocal,
} from '../lib/time-override.js';

const PAUSE_ICON = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
const PLAY_ICON = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M5 3.5l7.5 4.5L5 12.5V3.5Z" fill="currentColor"/></svg>';

function formatClockDisplay(ms: number): { dateStr: string; timeStr: string } {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    dateStr: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    timeStr: `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`,
  };
}

function formatOffsetLabel(override: TimeOverride | null, realNowMs: number): string {
  if (!override || !override.enabled) return 'System time';
  const diffSec = Math.round((computeVirtualNow(override, realNowMs) - realNowMs) / 1000);
  if (Math.abs(diffSec) < 2) return override.frozen ? 'Frozen at current time' : 'System time';
  const sign = diffSec > 0 ? '+' : '-';
  const abs = Math.abs(diffSec);
  const days = Math.floor(abs / 86400);
  const hours = Math.floor((abs % 86400) / 3600);
  const mins = Math.floor((abs % 3600) / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (mins || parts.length === 0) parts.push(`${mins}m`);
  const prefix = override.frozen ? 'Frozen · ' : '';
  return `${prefix}${sign}${parts.join(' ')}`;
}

export interface TimeTravelController {
  close: () => void;
}

export async function initTimeTravel(
  tabId: number,
  canIsolate: boolean,
  onOpen?: () => void
): Promise<TimeTravelController> {
  const openBtn = document.getElementById('openTimeTravel') as HTMLButtonElement | null;
  const backBtn = document.getElementById('btnTimeBack') as HTMLButtonElement | null;
  const mainView = document.getElementById('popupMainView');
  const timeView = document.getElementById('popupTimeView');
  const heroActive = document.getElementById('heroActiveWrap');

  const clockDateEl = document.getElementById('timeClockDate');
  const clockTimeEl = document.getElementById('timeClockTime');
  const statusPillEl = document.getElementById('timeStatusPill');
  const offsetEl = document.getElementById('timeOffsetMeta');
  const inputEl = document.getElementById('timeInput') as HTMLInputElement | null;
  const applyBtn = document.getElementById('btnTimeApply') as HTMLButtonElement | null;
  const applyReloadBtn = document.getElementById('btnTimeApplyReload') as HTMLButtonElement | null;
  const freezeBtn = document.getElementById('btnTimeFreeze') as HTMLButtonElement | null;
  const resetBtn = document.getElementById('btnTimeReset') as HTMLButtonElement | null;

  if (!openBtn || !mainView || !timeView) return { close: () => {} };

  if (!canIsolate || tabId < 0) {
    openBtn.disabled = true;
    openBtn.title = 'Time travel unavailable on this page';
    return { close: () => {} };
  }

  let currentOverride: TimeOverride | null = null;
  let isOpen = false;
  let tickTimer: ReturnType<typeof setInterval> | null = null;

  try {
    const res = await chrome.runtime.sendMessage({
      action: 'getTimeOverride',
      payload: { tabId },
    }) as { timeOverride?: TimeOverride | null } | null;
    currentOverride = res?.timeOverride ?? null;
  } catch {
    currentOverride = null;
  }

  function renderClock(syncInput = false): void {
    const now = Date.now();
    const virtualNow = computeVirtualNow(currentOverride, now);
    const { dateStr, timeStr } = formatClockDisplay(virtualNow);
    if (clockDateEl) clockDateEl.textContent = dateStr;
    if (clockTimeEl) clockTimeEl.textContent = timeStr;
    if (offsetEl) offsetEl.textContent = formatOffsetLabel(currentOverride, now);

    const active = Boolean(currentOverride?.enabled);
    const frozen = Boolean(active && currentOverride?.frozen);

    openBtn?.classList.toggle('has-override', active);
    if (statusPillEl) {
      statusPillEl.textContent = frozen ? 'FROZEN' : (active ? 'SHIFTED' : 'REAL TIME');
      statusPillEl.classList.toggle('is-active', active);
      statusPillEl.classList.toggle('is-frozen', frozen);
    }
    if (freezeBtn) {
      freezeBtn.innerHTML = (frozen ? PLAY_ICON : PAUSE_ICON) + `<span>${frozen ? 'Resume' : 'Freeze'}</span>`;
      freezeBtn.classList.toggle('is-frozen', frozen);
    }
    if (resetBtn) {
      resetBtn.disabled = !active;
    }
    if (syncInput && inputEl) {
      inputEl.value = formatDateTimeLocal(virtualNow);
    }
  }

  async function commitOverride(next: TimeOverride | null, reload = false): Promise<void> {
    const res = await chrome.runtime.sendMessage({
      action: 'setTimeOverride',
      payload: { tabId, timeOverride: next },
    }) as { timeOverride?: TimeOverride | null } | null;
    currentOverride = res?.timeOverride ?? null;
    renderClock(true);
    if (reload) {
      chrome.tabs.reload(tabId);
      window.close();
    }
  }

  const stopTicking = (): void => {
    if (tickTimer !== null) {
      clearInterval(tickTimer);
      tickTimer = null;
    }
  };

  const setOpen = (open: boolean): void => {
    if (open) onOpen?.();
    isOpen = open;
    mainView.classList.toggle('hidden', open);
    timeView.classList.toggle('hidden', !open);
    heroActive?.classList.toggle('hidden', open);
    openBtn.classList.toggle('active', open);
    openBtn.setAttribute('aria-pressed', String(open));
    if (open) {
      renderClock(true);
      stopTicking();
      tickTimer = setInterval(() => renderClock(false), 1000);
    } else {
      stopTicking();
    }
  };

  openBtn.addEventListener('click', () => setOpen(!isOpen));
  backBtn?.addEventListener('click', () => setOpen(false));

  const applyFromInput = async (reload: boolean): Promise<void> => {
    if (!inputEl) return;
    const targetMs = parseDateTimeLocal(inputEl.value);
    if (targetMs === null) return;
    const frozen = Boolean(currentOverride?.enabled && currentOverride.frozen);
    await commitOverride(createTimeOverrideForTarget(targetMs, Date.now(), frozen), reload);
  };

  applyBtn?.addEventListener('click', () => void applyFromInput(false));
  applyReloadBtn?.addEventListener('click', () => void applyFromInput(true));
  inputEl?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') void applyFromInput(false);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-time-delta]').forEach(btn => {
    btn.addEventListener('click', () => {
      const deltaMs = Number(btn.dataset.timeDelta);
      if (!Number.isFinite(deltaMs)) return;
      void commitOverride(shiftTimeOverride(currentOverride, deltaMs, Date.now()), false);
    });
  });

  freezeBtn?.addEventListener('click', () => {
    void commitOverride(toggleFreezeTimeOverride(currentOverride, Date.now()), false);
  });

  resetBtn?.addEventListener('click', () => {
    void commitOverride(null, false);
  });

  // Reflect initial active state on the toolbar clock icon immediately.
  renderClock(false);

  return {
    close: () => {
      if (isOpen) setOpen(false);
    },
  };
}
