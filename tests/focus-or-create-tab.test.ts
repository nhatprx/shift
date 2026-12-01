import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleMessage } from '../src/background/message-handler.js';
import { tabSessions } from '../src/background/session-manager.js';

describe('focusOrCreateSessionTab', () => {
  beforeEach(() => {
    for (const k of Object.keys(tabSessions)) delete tabSessions[k];
  });

  it('switches to an already-open tab for the profile instead of creating a new tab', async () => {
    await chrome.storage.local.set({
      profiles: [{ id: 'session_work', name: 'Work', hue: 212, origin: 'https://a.test', url: 'https://a.test/home' }],
    });
    tabSessions[42] = 'session_work';
    chrome.tabs.get = vi.fn().mockResolvedValue({ id: 42, windowId: 7, url: 'https://a.test/home' });
    chrome.tabs.update = vi.fn().mockResolvedValue({ id: 42 });
    chrome.tabs.create = vi.fn();
    chrome.windows = { update: vi.fn().mockResolvedValue({}) } as unknown as typeof chrome.windows;

    const res = await handleMessage(
      { action: 'focusOrCreateSessionTab', payload: { sessionId: 'session_work', currentWindowId: 7 } },
      {} as chrome.runtime.MessageSender
    ) as { success: boolean; focused: boolean; tabId: number };

    expect(res).toEqual({ success: true, focused: true, tabId: 42 });
    expect(chrome.tabs.update).toHaveBeenCalledWith(42, { active: true });
    expect(chrome.windows.update).toHaveBeenCalledWith(7, { focused: true });
    expect(chrome.tabs.create).not.toHaveBeenCalled();
  });

  it('opens a new tab when no tab is currently open for the profile', async () => {
    await chrome.storage.local.set({
      profiles: [{ id: 'session_work', name: 'Work', hue: 212, origin: 'https://a.test', url: 'https://a.test/home' }],
    });
    chrome.tabs.create = vi.fn().mockResolvedValue({ id: 99, windowId: 7 });
    chrome.tabs.update = vi.fn().mockResolvedValue({ id: 99 });

    const res = await handleMessage(
      { action: 'focusOrCreateSessionTab', payload: { sessionId: 'session_work', currentWindowId: 7 } },
      {} as chrome.runtime.MessageSender
    ) as { success: boolean; focused: boolean; tabId: number };

    expect(res).toEqual({ success: true, focused: false, tabId: 99 });
    expect(chrome.tabs.create).toHaveBeenCalledWith({ url: 'about:blank', active: true });
    expect(chrome.tabs.update).toHaveBeenCalledWith(99, { url: 'https://a.test/home' });
    expect(tabSessions[99]).toBe('session_work');
  });

  it('prefers an open tab in the current window over another window', async () => {
    await chrome.storage.local.set({
      profiles: [{ id: 'session_work', name: 'Work', hue: 212, origin: 'https://a.test', url: 'https://a.test/home' }],
    });
    tabSessions[10] = 'session_work';
    tabSessions[20] = 'session_work';
    chrome.tabs.get = vi.fn().mockImplementation(async (tid: number) => (
      tid === 10 ? { id: 10, windowId: 1 } : { id: 20, windowId: 2 }
    ));
    chrome.tabs.update = vi.fn().mockResolvedValue({});
    chrome.windows = { update: vi.fn().mockResolvedValue({}) } as unknown as typeof chrome.windows;

    const res = await handleMessage(
      { action: 'focusOrCreateSessionTab', payload: { sessionId: 'session_work', currentWindowId: 2 } },
      {} as chrome.runtime.MessageSender
    ) as { success: boolean; focused: boolean; tabId: number };

    expect(res).toEqual({ success: true, focused: true, tabId: 20 });
    expect(chrome.tabs.update).toHaveBeenCalledWith(20, { active: true });
  });
});
