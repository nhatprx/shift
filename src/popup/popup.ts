// popup.ts — Entry point. Wires DOM events and delegates to focused modules.

import { HUE_PALETTE, getSessionHue } from './popup-types.js';
import type { PopupSession } from './popup-types.js';
import { applyStoredTheme, cycleTheme } from './popup-theme.js';
import { initInlineSettings } from './popup-settings.js';
import { initTimeTravel } from './popup-time.js';
import { getSavedSessions, setSavedSessions } from './popup-session-storage.js';
import { updateHero } from './popup-hero-updater.js';
import { renderSessionList } from './popup-render-profile-list.js';
import { extractOrigin, getSessionsForOrigin, type ProfileViewMode } from './popup-site-utils.js';
import { getExtSettings } from '../lib/settings-store.js';
import { hasTabGroupsPermission } from '../lib/tab-groups-permission.js';
import { createLocalizer, applyDocumentLocale } from '../lib/localization.js';
import type { Localizer } from '../lib/localization.js';

async function getCurrentTab(): Promise<chrome.tabs.Tab> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/** Never throws — English-only fallback localizer. */
function englishFallbackLocalizer(): Localizer {
  return { preference: 'en', languageTag: 'en', direction: 'ltr', getMessage: () => '' };
}

async function resolveLocalizer(): Promise<Localizer> {
  try {
    return await createLocalizer('en');
  } catch {
    return englishFallbackLocalizer();
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const popupRoot = document.querySelector('.v2-popup') as HTMLElement | null;
  const reveal = (): void => {
    popupRoot?.removeAttribute('inert');
    popupRoot?.removeAttribute('aria-busy');
  };

  try {
    const localizer = await resolveLocalizer();
    applyDocumentLocale(document, localizer);

    await applyStoredTheme();
    document.getElementById('themeToggle')?.addEventListener('click', () => cycleTheme());
    const currentTab = await getCurrentTab();
    const currentUrl = currentTab.url ?? '';
    const canIsolate = /^https?:/.test(currentUrl);

    let closeTimePanel = (): void => {};
    const settingsCtrl = await initInlineSettings(() => closeTimePanel());
    const timeCtrl = await initTimeTravel(currentTab.id ?? -1, canIsolate, () => settingsCtrl.close());
    closeTimePanel = () => timeCtrl.close();

    const inputEl       = document.getElementById('newSessionName') as HTMLInputElement;
    const createRow     = document.getElementById('createRow')!;
    const btnNewSession = document.getElementById('btnNewSession') as HTMLButtonElement;
    const savedList     = document.getElementById('savedSessionsList')!;
    const resetArea     = document.getElementById('resetArea')!;
    const btnDefault    = document.getElementById('btnDefault') as HTMLButtonElement;
    const searchInput   = document.getElementById('searchInput') as HTMLInputElement;
    const viewTabs      = document.getElementById('viewTabs')!;
    const tabThisSite   = document.getElementById('tabThisSite') as HTMLButtonElement;
    const tabAllSites   = document.getElementById('tabAllSites') as HTMLButtonElement;

    const currentOrigin = extractOrigin(currentUrl);
    const activeSessionResponse = canIsolate
      ? await chrome.runtime.sendMessage({
          action: 'getSession',
          payload: { tabId: currentTab.id }
        }) as { sessionId?: string } | null
      : null;
    const currentSessionId = activeSessionResponse?.sessionId || 'default';

    let saved = await getSavedSessions();
    const extSettings = await getExtSettings();
    let groupTabsEnabled = extSettings.groupTabsByProfile === true && await hasTabGroupsPermission();

    let searchQuery = '';
    let searchTimer: ReturnType<typeof setTimeout> | null = null;

    const currentSiteProfiles = getSessionsForOrigin(saved, currentOrigin);
    let viewMode: ProfileViewMode = canIsolate
      ? (currentSiteProfiles.length > 0 || saved.length === 0 ? 'site' : 'all')
      : 'all';

    function syncViewTabSelection(): void {
      tabThisSite.setAttribute('aria-selected', String(viewMode === 'site'));
      tabAllSites.setAttribute('aria-selected', String(viewMode === 'all'));
      tabThisSite.classList.toggle('active', viewMode === 'site');
      tabAllSites.classList.toggle('active', viewMode === 'all');
    }

    function renderList(): void {
      renderSessionList(
        savedList,
        saved,
        currentSessionId,
        currentTab.id ?? -1,
        currentUrl,
        localizer,
        searchQuery,
        viewMode,
        (fresh) => { saved = fresh; },
        groupTabsEnabled,
        currentTab.windowId
      );
    }

    document.addEventListener('groupTabsSettingChanged', (e: Event) => {
      const enabled = Boolean((e as CustomEvent<{ enabled?: boolean }>).detail?.enabled);
      groupTabsEnabled = enabled;
      if (canIsolate || saved.length > 0) renderList();
    });

    if (canIsolate) {
      viewTabs.classList.remove('hidden');
      syncViewTabSelection();
      tabThisSite.addEventListener('click', () => {
        if (viewMode === 'site') return;
        viewMode = 'site';
        syncViewTabSelection();
        renderList();
      });
      tabAllSites.addEventListener('click', () => {
        if (viewMode === 'all') return;
        viewMode = 'all';
        syncViewTabSelection();
        renderList();
      });
    }

    searchInput.addEventListener('input', (e) => {
      searchQuery = (e.target as HTMLInputElement).value;
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (canIsolate || saved.length > 0) renderList();
      }, 80);
    });

    if (!canIsolate) {
      createRow.classList.add('hidden');
      btnDefault.disabled = true;
      if (saved.length > 0) {
        // Keep saved profiles reachable on New Tab / chrome:// pages so the
        // user can launch any website+profile with a single click.
        renderList();
      } else {
        const msg = document.createElement('div');
        msg.style.cssText = 'padding:24px 16px;text-align:center;font-size:12px;font-weight:500;color:var(--text-muted);';
        msg.textContent = localizer.getMessage('cannotIsolatePage') || 'Cannot isolate this page.';
        savedList.replaceChildren(msg);
      }
      return;
    }
    let currentSessionObj = saved.find(s => s.id === currentSessionId);
    let currentHue = currentSessionObj ? getSessionHue(currentSessionObj, saved.indexOf(currentSessionObj)) : null;

    updateHero(currentSessionId, currentSessionObj, currentHue, localizer);

    // Hero + cached list sync when a profile color changes
    savedList.addEventListener('sessionColorChanged', (e: Event) => {
      const { sessionId, hue } = (e as CustomEvent<{ sessionId: string; hue: number }>).detail;
      if (sessionId === currentSessionId && currentSessionObj) {
        currentSessionObj = { ...currentSessionObj, hue };
        currentHue = hue;
        updateHero(currentSessionId, currentSessionObj, hue, localizer);
      }
      const cached = saved.find(s => s.id === sessionId);
      if (cached) cached.hue = hue;
    });

    btnDefault.disabled = currentSessionId === 'default';

    function hideResetConfirm(): void {
      resetArea.replaceChildren();
      resetArea.classList.add('hidden');
      btnDefault.classList.remove('active');
    }

    function showConfirm(): void {
      if (!resetArea.classList.contains('hidden')) {
        hideResetConfirm();
        return;
      }
      const confirmWrap = document.createElement('div');
      confirmWrap.className = 'v2-confirm';
      const question = document.createElement('span');
      question.textContent = localizer.getMessage('switchToDefaultConfirm') || 'Switch to default?';
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'v2-confirm-actions';
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'v2-btn-ghost';
      cancelBtn.id = 'btnCancelReset';
      cancelBtn.textContent = localizer.getMessage('cancelButton') || 'Cancel';
      const confirmBtn = document.createElement('button');
      confirmBtn.className = 'v2-btn-danger';
      confirmBtn.id = 'btnConfirmReset';
      confirmBtn.textContent = localizer.getMessage('resetButton') || 'Reset';
      actionsWrap.append(cancelBtn, confirmBtn);
      confirmWrap.append(question, actionsWrap);
      resetArea.replaceChildren(confirmWrap);
      resetArea.classList.remove('hidden');
      btnDefault.classList.add('active');

      cancelBtn.addEventListener('click', hideResetConfirm);
      confirmBtn.addEventListener('click', async () => {
        await chrome.runtime.sendMessage({ action: 'setSession', payload: { tabId: currentTab.id, sessionId: 'default' } });
        // Bypass cache — same reasoning as the profile-switch reload: the
        // disk cache spans every profile, so a cached response could still
        // reflect the profile just left.
        chrome.tabs.reload(currentTab.id!, { bypassCache: true });
        window.close();
      });
    }

    btnDefault.addEventListener('click', showConfirm);

    inputEl.addEventListener('focus', () => createRow.classList.add('focused'));
    inputEl.addEventListener('blur',  () => createRow.classList.remove('focused'));

    btnNewSession.addEventListener('click', async () => {
      const newId = 'session_' + crypto.randomUUID();
      const name  = inputEl.value.trim()
        || localizer.getMessage('generatedSessionName', [String(saved.length + 1)])
        || `Session ${saved.length + 1}`;
      const hue   = HUE_PALETTE[saved.length % HUE_PALETTE.length];
      const newSession: PopupSession = {
        id: newId,
        name,
        hue,
        ...(currentOrigin ? { origin: currentOrigin, url: currentUrl } : {}),
      };
      const sessions = await getSavedSessions();
      sessions.push(newSession);
      await setSavedSessions(sessions);
      await chrome.runtime.sendMessage({ action: 'createSessionTab', payload: { url: currentUrl, sessionId: newId } });
      window.close();
    });

    inputEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter') btnNewSession.click();
    });

    renderList();
  } finally {
    // Always reveal — a thrown error above must not leave the popup
    // permanently inert/blank.
    reveal();
  }
});
