// time-override-manager.ts — Per-tab virtual clock state persisted in chrome.storage.session.

import type { TimeOverride } from '../lib/types.js';
import { isValidTimeOverride } from '../lib/time-override.js';

const STORAGE_KEY = 'tabTimeOverrides';

export let tabTimeOverrides: Record<string, TimeOverride> = {};

export async function restoreTabTimeOverrides(): Promise<void> {
  try {
    const result = await chrome.storage.session.get([STORAGE_KEY]);
    const raw = result[STORAGE_KEY];
    if (raw && typeof raw === 'object') {
      const clean: Record<string, TimeOverride> = {};
      for (const [tabId, val] of Object.entries(raw as Record<string, unknown>)) {
        if (isValidTimeOverride(val)) clean[tabId] = val;
      }
      tabTimeOverrides = clean;
    }
  } catch (e) {
    console.warn('[bg] restoreTabTimeOverrides failed:', e);
  }
}

export async function persistTabTimeOverrides(): Promise<void> {
  try {
    await chrome.storage.session.set({ [STORAGE_KEY]: tabTimeOverrides });
  } catch (e) {
    console.warn('[bg] persistTabTimeOverrides failed:', e);
  }
}

export function getTabTimeOverride(tabId: number): TimeOverride | null {
  return tabTimeOverrides[tabId] ?? null;
}

export async function setTabTimeOverride(
  tabId: number,
  override: TimeOverride | null
): Promise<TimeOverride | null> {
  if (!override || !override.enabled) {
    delete tabTimeOverrides[tabId];
  } else {
    tabTimeOverrides[tabId] = override;
  }
  await persistTabTimeOverrides();
  const next = tabTimeOverrides[tabId] ?? null;
  await chrome.tabs.sendMessage(tabId, {
    action: 'timeOverrideChanged',
    timeOverride: next,
  }).catch(() => null);
  return next;
}

export async function clearTabTimeOverride(tabId: number): Promise<void> {
  if (!(tabId in tabTimeOverrides)) return;
  delete tabTimeOverrides[tabId];
  await persistTabTimeOverrides();
}
