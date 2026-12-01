// popup-render-profile-list.ts — Renders profiles either scoped to the current
// website ("This site") or grouped by website ("All sites"), with search by
// name/domain, collapsible site groups, inline rename/recolor/duplicate/delete,
// and 1-click auto-launch when clicking a profile from another site or New Tab.

import type { PopupSession } from './popup-types.js';
import { getSessionHue } from './popup-types.js';
import { getSavedSessions, setSavedSessions } from './popup-session-storage.js';
import { buildColorDot } from './popup-color-picker.js';
import { startRename, RENAME_ICON } from './popup-rename-handler.js';
import { startDeleteConfirm, cancelActiveConfirm } from './popup-delete-handler.js';
import { attachOpenInTabMenu } from './popup-open-in-tab-menu.js';
import {
  extractOrigin,
  extractHostname,
  getSessionLaunchUrl,
  getSessionClickAction,
  filterSessionsByQuery,
  getSessionsForOrigin,
  groupSessionsBySite,
  type ProfileViewMode,
  type SiteGroup,
} from './popup-site-utils.js';
import type { Localizer } from '../lib/localization.js';

const FOLDER_ICON = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const CHEVRON_ICON = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const LAUNCH_ICON = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6 3.5h6.5V10M12.2 3.8L4.5 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function siteMonogram(hostname: string): string {
  const cleaned = hostname.replace(/^www\./i, '');
  const ch = cleaned.charAt(0).toUpperCase();
  return /[A-Z0-9]/.test(ch) ? ch : '#';
}

// In "All sites" view, website tags start collapsed so the user sees clean
// website tags instead of a wall of account cards; clicking a website expands
// its accounts. Search auto-expands matching groups.
const expandedGroups = new Set<string>();

function updateTabCounters(sessions: PopupSession[], currentOrigin: string | null): void {
  const siteCountEl = document.getElementById('tabThisSiteCount');
  const allCountEl = document.getElementById('tabAllSitesCount');
  if (siteCountEl) siteCountEl.textContent = String(getSessionsForOrigin(sessions, currentOrigin).length);
  if (allCountEl) allCountEl.textContent = String(groupSessionsBySite(sessions, currentOrigin).length);
}

function buildProfileCard(
  session: PopupSession,
  paletteIndex: number,
  options: {
    container: HTMLElement;
    currentSessionId: string;
    tabId: number;
    currentUrl: string;
    localizer: Localizer;
    query: string;
    viewMode: ProfileViewMode;
    showSiteBadge: boolean;
    groupTabsEnabled: boolean;
    windowId?: number;
    onSessionsMutated?: (fresh: PopupSession[]) => void;
  }
): HTMLElement {
  const {
    container,
    currentSessionId,
    tabId,
    currentUrl,
    localizer,
    query,
    viewMode,
    showSiteBadge,
    groupTabsEnabled,
    windowId,
    onSessionsMutated,
  } = options;

  const isActive = session.id === currentSessionId;
  const hue = getSessionHue(session, paletteIndex);
  const displayName = session.name || session.id;
  const clickAction = getSessionClickAction(session, currentUrl, currentSessionId, groupTabsEnabled);
  const launchUrl = getSessionLaunchUrl(session);
  const host = extractHostname(session.origin) || extractHostname(session.url);

  const card = document.createElement('div');
  card.className = 'v2-card'
    + (isActive ? ' active' : '')
    + (clickAction === 'launch' ? ' is-launch' : '')
    + (clickAction === 'none' && !isActive ? ' is-unavailable' : '');
  card.style.setProperty('--hue', String(hue));
  card.style.setProperty('--i', String(paletteIndex));

  if (clickAction === 'launch' && host) {
    card.title = localizer.getMessage('openSiteProfileTitle', [host, displayName])
      || `Open ${host} in ${displayName}`;
  }

  // Color dot — dispatches sessionColorChanged so popup.ts can update the hero
  const colorDot = buildColorDot(session, card, (newHue) => {
    card.dispatchEvent(new CustomEvent('sessionColorChanged', {
      bubbles: true,
      detail: { sessionId: session.id, hue: newHue }
    }));
  }, localizer);

  const bar = document.createElement('div');
  bar.className = 'v2-card-bar';

  const mark = document.createElement('div');
  mark.className = 'v2-card-mark';
  const dot = document.createElement('span');
  dot.className = 'v2-card-mark-dot';
  mark.appendChild(dot);

  const body = document.createElement('div');
  body.className = 'v2-card-body';

  const nameRow = document.createElement('div');
  nameRow.className = 'v2-card-name-row';

  const nameEl = document.createElement('div');
  nameEl.className = 'v2-card-name';
  nameEl.dir = 'auto'; // user-supplied name: isolate its own direction from the surrounding UI
  nameEl.textContent = displayName;
  nameEl.title = displayName;
  nameRow.appendChild(nameEl);

  if (clickAction === 'launch') {
    const launchBadge = document.createElement('span');
    launchBadge.className = 'v2-card-launch-icon';
    launchBadge.innerHTML = LAUNCH_ICON;
    nameRow.appendChild(launchBadge);
  }

  body.appendChild(nameRow);

  if (isActive || (showSiteBadge && host) || (clickAction === 'none' && !isActive)) {
    const meta = document.createElement('div');
    meta.className = 'v2-card-meta';

    if (isActive) {
      const pill = document.createElement('span');
      pill.className = 'v2-card-active-pill';
      const liveDot = document.createElement('span');
      liveDot.className = 'v2-live-dot';
      pill.appendChild(liveDot);
      pill.appendChild(document.createTextNode(localizer.getMessage('activeStatusPill') || 'active'));
      meta.appendChild(pill);
    }

    if (showSiteBadge && host) {
      const hostEl = document.createElement('span');
      hostEl.className = 'v2-card-host';
      hostEl.dir = 'ltr';
      hostEl.textContent = host;
      meta.appendChild(hostEl);
    } else if (clickAction === 'none' && !isActive) {
      const hint = document.createElement('span');
      hint.className = 'v2-card-hint';
      hint.textContent = localizer.getMessage('profileNoUrlHint') || 'No saved website';
      meta.appendChild(hint);
    }

    body.appendChild(meta);
  }

  const actions = document.createElement('div');
  actions.className = 'v2-card-actions';

  const renameBtn = document.createElement('button');
  renameBtn.className = 'v2-card-rename';
  renameBtn.title = localizer.getMessage('renameTitle') || 'Rename';
  renameBtn.setAttribute('data-action', 'rename-profile');
  renameBtn.setAttribute('aria-label', localizer.getMessage('renameAriaLabel', [displayName]) || `Rename profile ${displayName}`);
  renameBtn.innerHTML = RENAME_ICON;
  renameBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    startRename(card, renameBtn, session, tabId, currentSessionId);
  });

  actions.appendChild(renameBtn);

  // The active profile is marked by its ACTIVE pill and tinted border; it
  // gets no delete button (deleting the profile this tab is using is not
  // offered from the popup).
  if (!isActive) {
    const delBtn = document.createElement('button');
    delBtn.className = 'v2-card-del';
    delBtn.title = localizer.getMessage('deleteTitle') || 'Delete';
    delBtn.setAttribute('data-action', 'delete-profile');
    delBtn.setAttribute('aria-label', localizer.getMessage('deleteAriaLabel', [displayName]) || `Delete profile ${displayName}`);
    delBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startDeleteConfirm(actions, [renameBtn, delBtn], async () => {
        await chrome.runtime.sendMessage({ action: 'deleteSession', payload: { sessionId: session.id } });
        const current = await getSavedSessions();
        const remaining = current.filter(s => s.id !== session.id);
        await setSavedSessions(remaining);
        await new Promise<void>(resolve => chrome.storage.local.remove([`cookies_${session.id}`], resolve));
        onSessionsMutated?.(remaining);
        renderSessionList(container, remaining, currentSessionId, tabId, currentUrl, localizer, query, viewMode, onSessionsMutated, groupTabsEnabled, windowId);
      }, localizer);
    });
    actions.appendChild(delBtn);
  }

  card.appendChild(colorDot);
  card.appendChild(bar);
  card.appendChild(mark);
  card.appendChild(body);
  card.appendChild(actions);

  const openInTabUrl = (): string => {
    if (clickAction === 'launch' && launchUrl) return launchUrl;
    return /^https?:/.test(currentUrl) ? currentUrl : (launchUrl || '');
  };
  if (openInTabUrl()) {
    attachOpenInTabMenu(card, session, openInTabUrl, localizer);
  }

  if (clickAction === 'focusOrCreate') {
    card.addEventListener('click', async () => {
      if (card.querySelector('.v2-rename-input') || card.querySelector('.v2-card-del-confirm')) return;
      const targetUrl = launchUrl || (/^https?:/.test(currentUrl) ? currentUrl : undefined);
      await chrome.runtime.sendMessage({
        action: 'focusOrCreateSessionTab',
        payload: { sessionId: session.id, url: targetUrl, currentWindowId: windowId },
      });
      window.close();
    });
  } else if (clickAction === 'launch' && launchUrl) {
    card.addEventListener('click', async () => {
      if (card.querySelector('.v2-rename-input') || card.querySelector('.v2-card-del-confirm')) return;
      await chrome.runtime.sendMessage({
        action: 'createSessionTab',
        payload: { url: launchUrl, sessionId: session.id },
      });
      window.close();
    });
  } else if (clickAction === 'switch') {
    card.addEventListener('click', () => {
      if (card.querySelector('.v2-rename-input') || card.querySelector('.v2-card-del-confirm')) return;
      chrome.runtime.sendMessage({ action: 'setSession', payload: { tabId, sessionId: session.id } })
        // Bypass cache on switch: the disk cache is shared across every
        // profile (they're cookie jars within one real Chrome profile, not
        // separate browser profiles), so a cached response fetched under
        // the previous profile's cookies could otherwise render here on a
        // plain reload if the server never sent `Vary: Cookie`.
        .then(() => { chrome.tabs.reload(tabId, { bypassCache: true }); window.close(); });
    });
  }

  return card;
}

function buildSiteGroupElement(
  group: SiteGroup,
  allSessions: PopupSession[],
  isSearching: boolean,
  cardOptions: Omit<Parameters<typeof buildProfileCard>[2], 'showSiteBadge'>
): HTMLElement {
  const section = document.createElement('div');
  section.className = 'v2-site-group' + (group.isCurrentSite ? ' is-current' : '');

  const isCollapsed = !isSearching && !expandedGroups.has(group.key);
  if (isCollapsed) section.classList.add('collapsed');

  const headerBtn = document.createElement('button');
  headerBtn.type = 'button';
  headerBtn.className = 'v2-site-group-head';
  headerBtn.setAttribute('aria-expanded', String(!isCollapsed));

  const icon = document.createElement('span');
  icon.className = 'v2-site-group-badge';
  if (group.hostname) {
    icon.textContent = siteMonogram(group.hostname);
  } else {
    icon.innerHTML = FOLDER_ICON;
  }

  const title = document.createElement('span');
  title.className = 'v2-site-group-host';
  if (group.hostname) {
    title.dir = 'ltr';
    title.textContent = group.hostname;
    title.title = group.origin || group.hostname;
  } else {
    title.textContent = cardOptions.localizer.getMessage('siteGroupOther') || 'Other';
  }

  const count = document.createElement('span');
  count.className = 'v2-site-group-count';
  count.textContent = String(group.sessions.length);

  const chevron = document.createElement('span');
  chevron.className = 'v2-site-group-chevron';
  chevron.innerHTML = CHEVRON_ICON;

  headerBtn.append(icon, title, count, chevron);

  const list = document.createElement('div');
  list.className = 'v2-list v2-site-group-list';

  for (const session of group.sessions) {
    const paletteIndex = Math.max(0, allSessions.findIndex(s => s.id === session.id));
    list.appendChild(buildProfileCard(session, paletteIndex, {
      ...cardOptions,
      showSiteBadge: false,
    }));
  }

  headerBtn.addEventListener('click', () => {
    const nowCollapsed = section.classList.toggle('collapsed');
    headerBtn.setAttribute('aria-expanded', String(!nowCollapsed));
    if (nowCollapsed) expandedGroups.delete(group.key);
    else expandedGroups.add(group.key);
  });

  section.append(headerBtn, list);
  return section;
}

export function renderSessionList(
  container: HTMLElement,
  sessions: PopupSession[],
  currentSessionId: string,
  tabId: number,
  currentUrl: string,
  localizer: Localizer,
  query = '',
  viewMode: ProfileViewMode = 'all',
  onSessionsMutated?: (fresh: PopupSession[]) => void,
  groupTabsEnabled = false,
  windowId?: number
): void {
  cancelActiveConfirm();

  const header = container.querySelector('.v2-list-head');
  while (container.lastChild && container.lastChild !== header) {
    container.removeChild(container.lastChild);
  }

  const currentOrigin = extractOrigin(currentUrl);
  updateTabCounters(sessions, currentOrigin);

  const isSearching = query.trim().length > 0;
  // Searching always spans all sites so users can find any account immediately.
  const baseList = isSearching
    ? filterSessionsByQuery(sessions, query)
    : (viewMode === 'site' && currentOrigin
        ? getSessionsForOrigin(sessions, currentOrigin)
        : sessions);

  const isAllSitesView = !isSearching && (viewMode === 'all' || !currentOrigin);
  const headLabelEl = document.getElementById('listHeadLabel');
  const countEl = document.getElementById('sessionCount');
  if (headLabelEl) {
    headLabelEl.textContent = isAllSitesView
      ? (localizer.getMessage('tabAllSites') || 'All sites')
      : (localizer.getMessage('listHeadProfiles') || 'Profiles');
  }
  if (countEl) {
    countEl.textContent = isAllSitesView
      ? String(groupSessionsBySite(baseList, currentOrigin).length)
      : String(baseList.length);
  }

  if (baseList.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'v2-empty';

    if (sessions.length === 0) {
      const iconWrap = document.createElement('div');
      iconWrap.className = 'v2-empty-icon';
      iconWrap.innerHTML = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none"><path d="M8 2l1.2 3.8L13 7l-3.8 1.2L8 12 6.8 8.2 3 7l3.8-1.2L8 2Z" fill="currentColor"/></svg>';
      const title = document.createElement('div');
      title.className = 'v2-empty-title';
      title.textContent = localizer.getMessage('emptyNoProfilesTitle') || 'No profiles yet';
      const sub = document.createElement('div');
      sub.className = 'v2-empty-sub';
      sub.textContent = localizer.getMessage('emptyNoProfilesSub') || 'Create one above to start isolating accounts.';
      empty.append(iconWrap, title, sub);
    } else if (!isSearching && viewMode === 'site') {
      const title = document.createElement('div');
      title.className = 'v2-empty-title';
      title.textContent = localizer.getMessage('emptyThisSiteTitle') || 'No profiles for this site';
      const sub = document.createElement('div');
      sub.className = 'v2-empty-sub';
      sub.textContent = localizer.getMessage('emptyThisSiteSub') || 'Create one above or switch to All sites.';
      empty.append(title, sub);
    } else {
      const title = document.createElement('div');
      title.className = 'v2-empty-title';
      title.textContent = localizer.getMessage('emptyNoMatchesTitle') || 'No matches';
      const sub = document.createElement('div');
      sub.className = 'v2-empty-sub';
      sub.textContent = localizer.getMessage('emptyNoMatchesSub') || 'Try a different search.';
      empty.append(title, sub);
    }

    container.appendChild(empty);
    return;
  }

  const cardOptions = {
    container,
    currentSessionId,
    tabId,
    currentUrl,
    localizer,
    query,
    viewMode,
    groupTabsEnabled,
    windowId,
    onSessionsMutated,
  };

  // Flat list in "This site" view (all profiles belong to the current website).
  if (!isSearching && viewMode === 'site' && currentOrigin) {
    const list = document.createElement('div');
    list.className = 'v2-list';
    for (const session of baseList) {
      const paletteIndex = Math.max(0, sessions.findIndex(s => s.id === session.id));
      list.appendChild(buildProfileCard(session, paletteIndex, {
        ...cardOptions,
        showSiteBadge: false,
      }));
    }
    container.appendChild(list);
    return;
  }

  // Grouped by website in "All sites" view or search results.
  const groups = groupSessionsBySite(baseList, currentOrigin);
  // If every profile is a legacy profile with no site, skip the redundant "Other" header.
  if (groups.length === 1 && groups[0].origin === null) {
    const list = document.createElement('div');
    list.className = 'v2-list';
    for (const session of groups[0].sessions) {
      const paletteIndex = Math.max(0, sessions.findIndex(s => s.id === session.id));
      list.appendChild(buildProfileCard(session, paletteIndex, {
        ...cardOptions,
        showSiteBadge: false,
      }));
    }
    container.appendChild(list);
    return;
  }

  const groupsWrap = document.createElement('div');
  groupsWrap.className = 'v2-site-groups';
  for (const group of groups) {
    groupsWrap.appendChild(buildSiteGroupElement(group, sessions, isSearching, cardOptions));
  }
  container.appendChild(groupsWrap);
}
