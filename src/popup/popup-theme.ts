// popup-theme.ts — Dark / Light solid theme toggle and persistence for the popup.

import type { Theme } from '../lib/types.js';
import { mutateExtSettingsField } from '../lib/settings-store.js';

export const THEME_CYCLE: Theme[] = ['dark', 'light'];

export const THEME_ICONS: Record<Theme, string> = {
  light: '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="3" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8h1.5M13 8h1.5M3.05 3.05l1.06 1.06M11.89 11.89l1.06 1.06M3.05 12.95l1.06-1.06M11.89 4.11l1.06-1.06" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  dark:  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M13 9.5A5.5 5.5 0 1 1 6.5 3a4.5 4.5 0 0 0 6.5 6.5z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
};

export function normalizeTheme(value: unknown): Theme {
  return value === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme: Theme): void {
  const resolved = normalizeTheme(theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
}

export function updateThemeToggle(theme: Theme): void {
  const resolved = normalizeTheme(theme);
  const btn = document.getElementById('themeToggle');
  if (btn) {
    btn.innerHTML = THEME_ICONS[resolved];
    const label = resolved === 'dark' ? 'Theme: Dark (click to switch to Light)' : 'Theme: Light (click to switch to Dark)';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }
  document.querySelectorAll<HTMLButtonElement>('[data-theme-val]').forEach(el => {
    const isSelected = el.dataset.themeVal === resolved;
    el.classList.toggle('active', isSelected);
    el.setAttribute('aria-pressed', String(isSelected));
  });
}

async function readSettings(): Promise<Record<string, unknown>> {
  const result = await chrome.storage.local.get(['ext_settings']);
  return (result.ext_settings as Record<string, unknown>) || {};
}

export async function applyStoredTheme(): Promise<Theme> {
  const settings = await readSettings();
  const theme = normalizeTheme(settings.theme);
  applyTheme(theme);
  updateThemeToggle(theme);
  return theme;
}

export async function setTheme(theme: Theme): Promise<void> {
  const resolved = normalizeTheme(theme);
  await mutateExtSettingsField('theme', resolved);
  applyTheme(resolved);
  updateThemeToggle(resolved);
}

let cyclingTheme = false;

export async function cycleTheme(): Promise<void> {
  if (cyclingTheme) return;
  cyclingTheme = true;
  try {
    const settings = await readSettings();
    const current = normalizeTheme(settings.theme);
    const next: Theme = current === 'dark' ? 'light' : 'dark';
    await setTheme(next);
  } finally {
    cyclingTheme = false;
  }
}
