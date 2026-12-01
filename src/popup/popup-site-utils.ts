// popup-site-utils.ts — Pure helpers for binding profiles to websites,
// grouping profiles by site, searching by name/domain, and deciding whether
// clicking a profile switches the current tab or launches its saved site.

import type { PopupSession } from './popup-types.js';

export type ProfileClickAction = 'none' | 'switch' | 'launch' | 'focusOrCreate';
export type ProfileViewMode = 'site' | 'all';

export interface SiteGroup {
  /** Normalized origin (`https://example.com`) or `'__other__'` for legacy profiles without a site. */
  key: string;
  origin: string | null;
  hostname: string | null;
  isCurrentSite: boolean;
  sessions: PopupSession[];
}

export function extractOrigin(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function extractHostname(urlOrOrigin?: string): string | null {
  if (!urlOrOrigin) return null;
  try {
    const parsed = new URL(urlOrOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.hostname;
  } catch {
    return null;
  }
}

export function getSessionOrigin(session: Pick<PopupSession, 'origin' | 'url'>): string | null {
  return extractOrigin(session.origin) ?? extractOrigin(session.url);
}

export function getSessionLaunchUrl(session: Pick<PopupSession, 'origin' | 'url'>): string | null {
  if (session.url && extractOrigin(session.url)) return session.url;
  const origin = extractOrigin(session.origin);
  return origin ? `${origin}/` : null;
}

/**
 * Determine what clicking a profile card should do:
 * - `'launch'`: profile has a saved site URL and the current tab is on a
 *   different site (or a non-http(s) page like New Tab) → open that site in a
 *   new tab bound to this profile.
 * - `'switch'`: current tab is on the same site (or profile is a legacy
 *   site-less profile on an http(s) page) and profile isn't already active →
 *   switch the current tab to this profile and reload.
 * - `'none'`: already active on the same site, or a site-less profile on a
 *   non-http(s) page.
 */
export function getSessionClickAction(
  session: Pick<PopupSession, 'id' | 'origin' | 'url'>,
  currentUrl: string,
  currentSessionId: string,
  groupTabsEnabled = false
): ProfileClickAction {
  const currentOrigin = extractOrigin(currentUrl);
  const sessionOrigin = getSessionOrigin(session);
  const launchUrl = getSessionLaunchUrl(session);

  if (groupTabsEnabled) {
    if (session.id === currentSessionId && currentOrigin && sessionOrigin === currentOrigin) {
      return 'none';
    }
    return 'focusOrCreate';
  }

  if (currentOrigin && sessionOrigin === currentOrigin) {
    return session.id === currentSessionId ? 'none' : 'switch';
  }

  if (launchUrl) {
    return 'launch';
  }

  if (currentOrigin) {
    return session.id === currentSessionId ? 'none' : 'switch';
  }

  return 'none';
}

export function filterSessionsByQuery(sessions: PopupSession[], query: string): PopupSession[] {
  const q = query.toLowerCase().trim();
  if (!q) return sessions;
  return sessions.filter(s => {
    const name = (s.name || '').toLowerCase();
    const host = (extractHostname(s.origin) || extractHostname(s.url) || '').toLowerCase();
    const url = (s.url || '').toLowerCase();
    return name.includes(q) || host.includes(q) || url.includes(q);
  });
}

export function getSessionsForOrigin(sessions: PopupSession[], origin: string | null): PopupSession[] {
  if (!origin) return [];
  return sessions.filter(s => getSessionOrigin(s) === origin);
}

export function groupSessionsBySite(
  sessions: PopupSession[],
  currentOrigin: string | null
): SiteGroup[] {
  const map = new Map<string, SiteGroup>();

  for (const session of sessions) {
    const origin = getSessionOrigin(session);
    const key = origin ?? '__other__';
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        origin,
        hostname: origin ? extractHostname(origin) : null,
        isCurrentSite: Boolean(currentOrigin && origin === currentOrigin),
        sessions: [],
      };
      map.set(key, group);
    }
    group.sessions.push(session);
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.isCurrentSite !== b.isCurrentSite) return a.isCurrentSite ? -1 : 1;
    if (a.origin === null && b.origin !== null) return 1;
    if (a.origin !== null && b.origin === null) return -1;
    return (a.hostname || '').localeCompare(b.hostname || '');
  });
}
