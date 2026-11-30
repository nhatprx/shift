// session-manager.ts — Tab→session map, badge updates, session icon generation.

import { getProfiles, isInternalSession } from '../lib/session-store.js';
import { DEFAULT_HUE } from '../lib/profile-color.js';
import { getIconSetForHue } from './profile-icon-renderer.js';

// ---------------------------------------------------------------------------
// Tab→session in-memory map (persisted to chrome.storage.session)
// ---------------------------------------------------------------------------
export let tabSessions: Record<string, string> = {};

export async function restoreTabSessions(): Promise<void> {
  try {
    const result = await chrome.storage.session.get(['tabSessions']);
    if (result.tabSessions) {
      tabSessions = result.tabSessions as Record<string, string>;
    }
  } catch (e) {
    console.warn('[bg] restoreTabSessions failed:', e);
  }
}

export async function persistTabSessions(): Promise<void> {
  try {
    await chrome.storage.session.set({ tabSessions });
  } catch (e) {
    console.warn('[bg] persistTabSessions failed:', e);
  }
}

// ---------------------------------------------------------------------------
// Badge + per-tab colored icon
// ---------------------------------------------------------------------------
export async function updateBadge(tabId: number, sessionId: string): Promise<void> {
  // Always keep the badge text clear so Chrome never draws a pill overlapping
  // and slicing the Shift toolbar icon. Active profiles are indicated cleanly
  // by the hue-tinted Shift icon + tooltip title.
  chrome.action.setBadgeText({ text: '', tabId });

  if (isInternalSession(sessionId)) {
    if (typeof chrome.action.setTitle === 'function') {
      chrome.action.setTitle({ title: 'Shift', tabId }).catch(() => {});
    }
    chrome.action.setIcon({ path: {
      '16':  'icons/icon-16.png',
      '32':  'icons/icon-32.png',
      '48':  'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    }, tabId }).catch(() => {});
    return;
  }

  let profileName = sessionId.replace(/^session_/, '');
  let hue = DEFAULT_HUE;
  try {
    const list = await getProfiles();
    const session = list.find((s) => s.id === sessionId);
    if (session?.name) profileName = session.name;
    if (session?.hue !== undefined) hue = session.hue;
  } catch (_) {}

  if (typeof chrome.action.setTitle === 'function') {
    chrome.action.setTitle({ title: `Shift — ${profileName}`, tabId }).catch(() => {});
  }

  try {
    const imageData = await getIconSetForHue(hue);
    await chrome.action.setIcon({ imageData, tabId });
  } catch (_) {
    // Stock path icons stay in place if rasterization is unavailable.
  }
}
