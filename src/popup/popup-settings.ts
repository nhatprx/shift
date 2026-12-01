// popup-settings.ts — Inline Settings view inside the popup (no separate options tab).
// Appearance (Dark / Light only) + Behavior toggles (linked-tab inheritance, tab groups).

import { getExtSettings, mutateExtSettingsField } from '../lib/settings-store.js';
import { reconcileTabGroupsSetting } from '../lib/tab-groups-permission.js';
import { setTheme } from './popup-theme.js';

export interface InlineSettingsController {
  close: () => void;
}

export async function initInlineSettings(onOpen?: () => void): Promise<InlineSettingsController> {
  const openBtn = document.getElementById('openOptions') as HTMLButtonElement | null;
  const backBtn = document.getElementById('btnSettingsBack') as HTMLButtonElement | null;
  const mainView = document.getElementById('popupMainView');
  const settingsView = document.getElementById('popupSettingsView');
  const heroActive = document.getElementById('heroActiveWrap');

  if (!openBtn || !mainView || !settingsView) return { close: () => {} };

  let isSettingsOpen = false;

  const setOpen = (open: boolean): void => {
    if (open) onOpen?.();
    isSettingsOpen = open;
    mainView.classList.toggle('hidden', open);
    settingsView.classList.toggle('hidden', !open);
    heroActive?.classList.toggle('hidden', open);
    openBtn.classList.toggle('active', open);
    openBtn.setAttribute('aria-pressed', String(open));
  };

  openBtn.addEventListener('click', () => setOpen(!isSettingsOpen));
  backBtn?.addEventListener('click', () => setOpen(false));

  // Appearance (Dark / Light only)
  document.querySelectorAll<HTMLButtonElement>('#popupSettingsView [data-theme-val]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const val = btn.dataset.themeVal === 'light' ? 'light' : 'dark';
      await setTheme(val);
    });
  });

  // Behavior toggles
  const settings = await getExtSettings();

  const autoInheritToggle = document.getElementById('autoInheritToggle') as HTMLInputElement | null;
  if (autoInheritToggle) {
    autoInheritToggle.checked = settings.autoInheritProfileForLinkedTabs !== false;
    autoInheritToggle.addEventListener('change', async () => {
      await mutateExtSettingsField('autoInheritProfileForLinkedTabs', autoInheritToggle.checked);
    });
  }

  const groupTabsToggle = document.getElementById('groupTabsByProfileToggle') as HTMLInputElement | null;
  const groupTabsDeniedNotice = document.getElementById('groupTabsDeniedNotice');
  if (groupTabsToggle) {
    if (settings.groupTabsByProfile === true && !(await reconcileTabGroupsSetting())) {
      groupTabsToggle.checked = true;
    } else {
      groupTabsToggle.checked = false;
    }

    groupTabsToggle.addEventListener('change', async () => {
      groupTabsDeniedNotice?.classList.add('hidden');
      if (!groupTabsToggle.checked) {
        await mutateExtSettingsField('groupTabsByProfile', false);
        document.dispatchEvent(new CustomEvent('groupTabsSettingChanged', { detail: { enabled: false } }));
        return;
      }
      // Must be the first await to preserve Chrome's user-gesture requirement.
      const granted = await chrome.permissions.request({ permissions: ['tabGroups'] });
      if (!granted) {
        groupTabsToggle.checked = false;
        groupTabsDeniedNotice?.classList.remove('hidden');
        return;
      }
      await mutateExtSettingsField('groupTabsByProfile', true);
      document.dispatchEvent(new CustomEvent('groupTabsSettingChanged', { detail: { enabled: true } }));
    });
  }

  return {
    close: () => {
      if (isSettingsOpen) setOpen(false);
    },
  };
}
