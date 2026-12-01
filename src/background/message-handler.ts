// message-handler.ts — Handles all chrome.runtime.onMessage dispatches.

import { getCookieStore, setCookieStore, getProfiles, isInternalSession, duplicateSession, updateSessionHue } from '../lib/session-store.js';
import { withCookieLock } from '../lib/cookie-write-lock.js';
import { parseCookieString, parseDocumentCookie, cookieKey, cookieMatchesRequest, defaultCookiePath, normalizeCookiePath, isValidCookieName, isValidCookieValue } from '../lib/cookie-parser.js';
import type { BackgroundMessage } from '../lib/types.js';
import { tabSessions, persistTabSessions, updateBadge } from './session-manager.js';
import { updateDNRRulesForTab, updateDNRRulesForProfileTabs } from './dnr-tab-rule-publisher.js';
import { forceFreshLoadOnce } from './tab-fresh-load.js';
import { getLanguagePreference, createLocalizer } from '../lib/localization.js';
import { syncTabToGroup, syncProfileGroupAppearance } from './tab-group-sync.js';
import { documentCookieUrl, serializeDocumentCookie } from './document-cookie-sync.js';
import { resolveHeldRedirect } from './held-redirects.js';
import { getTabTimeOverride, setTabTimeOverride } from './time-override-manager.js';
import { isValidTimeOverride } from '../lib/time-override.js';

async function openNewSessionTab(url: string, sessionId: string): Promise<{ success: true; tabId: number } | { error: string }> {
  const newTab = await chrome.tabs.create({ url: 'about:blank', active: true });
  if (newTab.id === undefined) return { error: 'tab creation failed' };
  const tabId = newTab.id;
  tabSessions[tabId] = sessionId;
  await persistTabSessions();
  // Rules are live while the tab is still on about:blank, so the very first
  // request already carries only this profile's cookies.
  await updateDNRRulesForTab(tabId, sessionId, url);
  updateBadge(tabId, sessionId);
  if (newTab.windowId !== undefined) void syncTabToGroup(tabId, newTab.windowId, sessionId).catch(() => {});
  forceFreshLoadOnce(tabId);
  await chrome.tabs.update(tabId, { url });
  return { success: true, tabId };
}

export async function handleMessage(
  request: BackgroundMessage,
  sender: chrome.runtime.MessageSender
): Promise<unknown> {
  switch (request.action) {
    case 'setSession': {
      const { tabId, sessionId } = request.payload;
      if (typeof tabId !== 'number' || typeof sessionId !== 'string') {
        return { error: 'invalid payload' };
      }
      if (sessionId !== 'default') {
        // Profiles are global — validate the id against the single profile list,
        // not a per-origin one. A profile created on any site is selectable here.
        const list = await getProfiles();
        if (!list.find(s => s.id === sessionId)) return { error: 'unknown session' };
      }
      tabSessions[tabId] = sessionId;
      await persistTabSessions();
      await updateDNRRulesForTab(tabId, sessionId);
      updateBadge(tabId, sessionId);
      if (sessionId !== 'default') {
        await chrome.tabs.sendMessage(tabId, { action: 'sessionBootstrapChanged' }).catch(() => null);
        // Phase 4: no-ops when tab grouping is off or the tabGroups permission
        // isn't currently granted. `.catch()` here (not just the outer
        // try/catch) because `void` doesn't await the call — an async
        // rejection from inside it would otherwise surface as an unhandled
        // rejection, not something the surrounding try/catch sees.
        try {
          const tab = await chrome.tabs.get(tabId);
          if (tab.windowId !== undefined) void syncTabToGroup(tabId, tab.windowId, sessionId).catch(() => {});
        } catch (_) {
          // Tab closed between the assignment above and this lookup — nothing to group.
        }
      }
      return { success: true, sessionId };
    }

    case 'getSession': {
      const tabId = request.payload?.tabId ?? sender.tab?.id;
      if (tabId === undefined) return { sessionId: 'default' };
      return { sessionId: tabSessions[tabId] || 'default' };
    }

    case 'resolveHeldRedirect': {
      const tabId = sender.tab?.id;
      if (tabId === undefined) return { url: null };
      return { url: await resolveHeldRedirect(tabId, sender.frameId ?? 0) };
    }

    case 'getSessionForBootstrap': {
      const tabId = request.payload?.tabId ?? sender.tab?.id;
      if (tabId === undefined) return { sessionId: 'default', cookieStr: '', timeOverride: null };
      const timeOverride = getTabTimeOverride(tabId);
      const sessionId = tabSessions[tabId] || 'default';
      if (isInternalSession(sessionId)) return { sessionId: 'default', cookieStr: '', timeOverride };
      const store = await getCookieStore(sessionId);
      const cookieStr = serializeDocumentCookie(store, documentCookieUrl(sender));
      return { sessionId, cookieStr, timeOverride };
    }

    case 'getTimeOverride': {
      const tabId = request.payload?.tabId ?? sender.tab?.id;
      if (tabId === undefined) return { timeOverride: null };
      return { timeOverride: getTabTimeOverride(tabId) };
    }

    case 'setTimeOverride': {
      const { tabId, timeOverride } = request.payload;
      if (typeof tabId !== 'number') return { error: 'invalid payload' };
      if (timeOverride !== null && !isValidTimeOverride(timeOverride)) {
        return { error: 'invalid time override' };
      }
      const next = await setTabTimeOverride(tabId, timeOverride);
      return { success: true, timeOverride: next };
    }

    // Trust model: sessionId is derived from tabSessions[sender.tab.id] (server-side
    // authority). The cross-world nonce in page-api-proxy is defense-in-depth only;
    // do not add new trust on it.
    case 'updateCookie': {
      const { cookieStr, setCookieStr, deletedNames, deleteTargets } = request.payload;
      const hasSet = typeof setCookieStr === 'string' || typeof cookieStr === 'string';
      const hasDelete = Array.isArray(deletedNames) || Array.isArray(deleteTargets);
      if (!hasSet && !hasDelete) return { error: 'invalid payload' };
      const tabId = sender.tab?.id;
      if (tabId === undefined) return { error: 'no tab context' };
      const sessionId = tabSessions[tabId];
      if (!sessionId || isInternalSession(sessionId)) {
        return { success: false, reason: 'no isolated session' };
      }
      await withCookieLock(sessionId, async () => {
        const existing = await getCookieStore(sessionId);
        let currentUrl: URL | null = null;
        try {
          currentUrl = new URL(request.payload.url ?? sender.tab?.url ?? '');
        } catch {
          currentUrl = null;
        }
        if (!currentUrl || (currentUrl.protocol !== 'https:' && currentUrl.protocol !== 'http:')) return;
        // Domain is ALWAYS host-pinned to the document host — never page-supplied.
        // A page setting Domain=.victim.com must not widen the stored cookie's
        // domain (would emit a domain-wide DNR set-rule = cookie injection).
        const cookieDomain = currentUrl.hostname;
        const requestUrl = currentUrl.href;

        const hasHttpOnlyCookie = (name: string) =>
          Object.entries(existing).some(([key, entry]) =>
            (entry?.name ?? key) === name &&
            entry?.httpOnly &&
            cookieMatchesRequest(entry, requestUrl)
          );

        const deleteByName = (name: string) => {
          for (const [key, entry] of Object.entries(existing)) {
            if ((entry?.name ?? key) === name && !entry?.httpOnly && cookieMatchesRequest(entry, requestUrl)) {
              delete existing[key];
            }
          }
        };

        const setCookie = (name: string, value: string, path: string, expires: number | null) => {
          if (hasHttpOnlyCookie(name)) return;
          const key = cookieKey(name, cookieDomain, path);
          existing[key] = existing[key]
            ? { ...existing[key], name, domain: cookieDomain, path, value, expires }
            : { name, domain: cookieDomain, path, value, expires };
          if (key !== name && name in existing) delete existing[name];
        };

        // Preferred set path: full cookie string with Path/Max-Age/Expires.
        if (typeof setCookieStr === 'string') {
          const parsed = parseDocumentCookie(setCookieStr, requestUrl);
          // Authoritative validation — the nonce is defense-in-depth only.
          if (parsed && isValidCookieName(parsed.name) && isValidCookieValue(parsed.value)) {
            if (parsed.expires !== null && parsed.expires <= Date.now()) {
              if (!hasHttpOnlyCookie(parsed.name)) deleteByName(parsed.name);
            } else {
              setCookie(parsed.name, parsed.value, parsed.path, parsed.expires);
            }
          }
        } else if (typeof cookieStr === 'string') {
          // Legacy attribute-less path (no setCookieStr); host-pinned, session expiry.
          for (const [name, value] of parseCookieString(cookieStr)) {
            if (!isValidCookieName(name) || !isValidCookieValue(value)) continue;
            setCookie(name, value, defaultCookiePath(currentUrl.pathname), null);
          }
        }

        if (Array.isArray(deletedNames)) {
          for (const name of deletedNames) {
            if (typeof name !== 'string') continue;
            if (hasHttpOnlyCookie(name)) continue;
            deleteByName(name);
          }
        }

        // Structured deletes (cookieStore.delete) — match by name + optional
        // domain/path, NOT the document URL, so delete({name, path:'/admin'})
        // from /app targets the right entry.
        if (Array.isArray(deleteTargets)) {
          for (const target of deleteTargets) {
            if (typeof target?.name !== 'string') continue;
            const targetPath = typeof target.path === 'string' ? normalizeCookiePath(target.path) : null;
            const targetDomain = typeof target.domain === 'string'
              ? target.domain.replace(/^\./, '').toLowerCase() : null;
            for (const [key, entry] of Object.entries(existing)) {
              if ((entry?.name ?? key) !== target.name || entry?.httpOnly) continue;
              if (targetPath && normalizeCookiePath(entry.path) !== targetPath) continue;
              if (targetDomain && (entry.domain ?? '').replace(/^\./, '').toLowerCase() !== targetDomain) continue;
              delete existing[key];
            }
          }
        }

        await setCookieStore(sessionId, existing);
      });
      await updateDNRRulesForProfileTabs(sessionId, tabId);
      return { success: true };
    }

    case 'refreshBadge': {
      const { tabId } = request.payload;
      if (typeof tabId !== 'number') return { error: 'invalid payload' };
      const sessionId = tabSessions[tabId] || 'default';
      await updateBadge(tabId, sessionId);
      return { success: true };
    }

    case 'deleteSession': {
      const { sessionId } = request.payload;
      if (typeof sessionId !== 'string') return { error: 'invalid payload' };
      const affectedTabIds: number[] = [];
      for (const [tid, sid] of Object.entries(tabSessions)) {
        if (sid === sessionId) {
          affectedTabIds.push(Number(tid));
          delete tabSessions[tid];
        }
      }
      await persistTabSessions();
      for (const tid of affectedTabIds) {
        await updateDNRRulesForTab(tid, 'default');
        updateBadge(tid, 'default');
      }
      return { success: true, affectedTabIds };
    }

    case 'createSessionTab': {
      const { url, sessionId } = request.payload;
      if (typeof url !== 'string' || typeof sessionId !== 'string') {
        return { error: 'invalid payload' };
      }
      if (!/^https?:/.test(url)) return { error: 'invalid url scheme' };
      const list = await getProfiles();
      if (!list.find(s => s.id === sessionId)) return { error: 'unknown session' };
      return openNewSessionTab(url, sessionId);
    }

    case 'focusOrCreateSessionTab': {
      const { sessionId, url, currentWindowId } = request.payload;
      if (typeof sessionId !== 'string') {
        return { error: 'invalid payload' };
      }
      const list = await getProfiles();
      const profile = list.find(s => s.id === sessionId);
      if (!profile) return { error: 'unknown session' };

      // Look for an already-open live tab assigned to this profile, preferring
      // one in the current window before falling back to another window.
      const candidateIds = Object.entries(tabSessions)
        .filter(([, sid]) => sid === sessionId)
        .map(([tid]) => Number(tid))
        .filter((tid) => Number.isFinite(tid));

      let fallbackTab: chrome.tabs.Tab | null = null;
      let currentWindowTab: chrome.tabs.Tab | null = null;
      for (const tid of candidateIds) {
        try {
          const tab = await chrome.tabs.get(tid);
          if (!tab || tab.id === undefined) continue;
          if (currentWindowId !== undefined && tab.windowId === currentWindowId) {
            currentWindowTab = tab;
            break;
          }
          if (!fallbackTab) fallbackTab = tab;
        } catch {
          // Stale tabId no longer exists — skip.
        }
      }

      const existing = currentWindowTab ?? fallbackTab;
      if (existing && existing.id !== undefined) {
        if (existing.windowId !== undefined && typeof chrome.windows?.update === 'function') {
          await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
        }
        await chrome.tabs.update(existing.id, { active: true });
        return { success: true, focused: true, tabId: existing.id };
      }

      // No tab is currently open for this profile — open a new tab.
      const fallbackUrl = profile.url || (profile.origin ? `${profile.origin}/` : '');
      const targetUrl = (typeof url === 'string' && /^https?:/.test(url))
        ? url
        : (/^https?:/.test(fallbackUrl) ? fallbackUrl : '');
      if (!targetUrl) return { error: 'invalid url scheme' };
      const created = await openNewSessionTab(targetUrl, sessionId);
      if ('error' in created) return created;
      return { success: true, focused: false, tabId: created.tabId };
    }

    case 'duplicateSession': {
      const { sessionId } = request.payload ?? {};
      if (typeof sessionId !== 'string') {
        return { error: 'invalid payload' };
      }
      const newSession = await duplicateSession(sessionId, (name) => `${name} (copy)`);
      return { success: true, session: newSession };
    }

    case 'colorSession': {
      const { sessionId, hue } = request.payload;
      if (typeof sessionId !== 'string' || typeof hue !== 'number' || hue < 0 || hue > 360) {
        return { error: 'invalid payload' };
      }
      await updateSessionHue(sessionId, hue);
      for (const [tid, sid] of Object.entries(tabSessions)) {
        if (sid === sessionId) updateBadge(Number(tid), sessionId);
      }
      void syncProfileGroupAppearance(sessionId).catch(() => {}); // Phase 4: no-op when tab grouping is off/unpermitted
      return { success: true };
    }

    case 'renameProfileGroups': {
      const { sessionId } = request.payload;
      if (typeof sessionId !== 'string') return { error: 'invalid payload' };
      // Popup writes the new name straight to chrome.storage.local and never
      // calls into the background otherwise — this is the only path that
      // retitles a group that's already open for this profile.
      void syncProfileGroupAppearance(sessionId).catch(() => {}); // Phase 4: no-op when tab grouping is off/unpermitted
      return { success: true };
    }

    default:
      return { error: `unknown action: ${(request as { action: string }).action}` };
  }
}
