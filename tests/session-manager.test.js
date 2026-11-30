import { describe, it, expect, vi } from 'vitest'
import { updateBadge } from '../background/session-manager.js'

describe('updateBadge', () => {
  it('clears badge + restores default icon for internal sessions', async () => {
    chrome.action.setTitle = vi.fn().mockResolvedValue(undefined)
    await updateBadge(1, 'default')
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '', tabId: 1 })
    expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'Shift', tabId: 1 })
    expect(chrome.action.setIcon).toHaveBeenCalled()
  })

  it('keeps badge text clear and updates tooltip title for active profiles', async () => {
    chrome.action.setTitle = vi.fn().mockResolvedValue(undefined)
    await chrome.storage.local.set({
      profiles: [{ id: 'session_work', name: 'Work', hue: 158 }],
    })
    await updateBadge(7, 'session_work')
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '', tabId: 7 })
    expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'Shift — Work', tabId: 7 })
  })

  it('falls back to id-derived title when the profile is not found', async () => {
    chrome.action.setTitle = vi.fn().mockResolvedValue(undefined)
    await chrome.storage.local.set({ profiles: [] })
    await updateBadge(9, 'session_abc123')
    expect(chrome.action.setBadgeText).toHaveBeenCalledWith({ text: '', tabId: 9 })
    expect(chrome.action.setTitle).toHaveBeenCalledWith({ title: 'Shift — abc123', tabId: 9 })
  })
})
