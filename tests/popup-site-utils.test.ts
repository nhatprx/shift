import { describe, it, expect } from 'vitest';
import {
  extractOrigin,
  extractHostname,
  getSessionOrigin,
  getSessionLaunchUrl,
  getSessionClickAction,
  filterSessionsByQuery,
  getSessionsForOrigin,
  groupSessionsBySite,
} from '../src/popup/popup-site-utils.js';

describe('popup-site-utils', () => {
  describe('extractOrigin / extractHostname', () => {
    it('extracts origin and hostname for http(s) URLs', () => {
      expect(extractOrigin('https://github.com/org/repo')).toBe('https://github.com');
      expect(extractHostname('https://github.com/org/repo')).toBe('github.com');
      expect(extractOrigin('http://localhost:3000/login')).toBe('http://localhost:3000');
    });

    it('returns null for non-http(s) or invalid URLs', () => {
      expect(extractOrigin('chrome://newtab')).toBeNull();
      expect(extractOrigin('about:blank')).toBeNull();
      expect(extractOrigin('not-a-url')).toBeNull();
      expect(extractHostname('chrome://extensions')).toBeNull();
    });
  });

  describe('getSessionOrigin / getSessionLaunchUrl', () => {
    it('prefers explicit origin/url and falls back cleanly', () => {
      expect(getSessionOrigin({ origin: 'https://a.com', url: 'https://a.com/app' })).toBe('https://a.com');
      expect(getSessionOrigin({ url: 'https://b.com/home' })).toBe('https://b.com');
      expect(getSessionLaunchUrl({ origin: 'https://a.com', url: 'https://a.com/app' })).toBe('https://a.com/app');
      expect(getSessionLaunchUrl({ origin: 'https://a.com' })).toBe('https://a.com/');
      expect(getSessionLaunchUrl({})).toBeNull();
    });
  });

  describe('getSessionClickAction', () => {
    const siteA = { id: 's1', origin: 'https://a.com', url: 'https://a.com/dashboard' };
    const legacy = { id: 's2' };

    it('launches saved site when user is on a different website', () => {
      expect(getSessionClickAction(siteA, 'https://b.com/page', 'default')).toBe('launch');
      expect(getSessionClickAction(siteA, 'https://b.com/page', 's1')).toBe('launch');
    });

    it('launches saved site when user is on New Tab / chrome:// page', () => {
      expect(getSessionClickAction(siteA, 'chrome://newtab/', 'default')).toBe('launch');
    });

    it('switches current tab when user is already on the same website', () => {
      expect(getSessionClickAction(siteA, 'https://a.com/settings', 'default')).toBe('switch');
      expect(getSessionClickAction(siteA, 'https://a.com/settings', 's1')).toBe('none');
    });

    it('keeps legacy site-less profiles switchable on http(s) pages and inactive on chrome:// pages', () => {
      expect(getSessionClickAction(legacy, 'https://b.com/', 'default')).toBe('switch');
      expect(getSessionClickAction(legacy, 'https://b.com/', 's2')).toBe('none');
      expect(getSessionClickAction(legacy, 'chrome://newtab/', 'default')).toBe('none');
    });

    it('uses focusOrCreate when Group tabs by profile is enabled', () => {
      expect(getSessionClickAction(siteA, 'https://a.com/settings', 'default', true)).toBe('focusOrCreate');
      expect(getSessionClickAction(siteA, 'https://b.com/', 'default', true)).toBe('focusOrCreate');
      expect(getSessionClickAction(siteA, 'chrome://newtab/', 'default', true)).toBe('focusOrCreate');
      expect(getSessionClickAction(siteA, 'https://a.com/settings', 's1', true)).toBe('none');
    });
  });

  describe('filterSessionsByQuery', () => {
    const sessions = [
      { id: '1', name: 'Work', origin: 'https://github.com', url: 'https://github.com/org' },
      { id: '2', name: 'Personal', origin: 'https://facebook.com', url: 'https://facebook.com/' },
      { id: '3', name: 'Legacy' },
    ];

    it('matches by profile name or website domain', () => {
      expect(filterSessionsByQuery(sessions, 'work').map(s => s.id)).toEqual(['1']);
      expect(filterSessionsByQuery(sessions, 'facebook').map(s => s.id)).toEqual(['2']);
      expect(filterSessionsByQuery(sessions, 'github.com').map(s => s.id)).toEqual(['1']);
      expect(filterSessionsByQuery(sessions, '').length).toBe(3);
    });
  });

  describe('getSessionsForOrigin / groupSessionsBySite', () => {
    const sessions = [
      { id: '1', name: 'Zed', origin: 'https://z.com', url: 'https://z.com/' },
      { id: '2', name: 'Legacy' },
      { id: '3', name: 'Alpha 1', origin: 'https://a.com', url: 'https://a.com/' },
      { id: '4', name: 'Current 1', origin: 'https://cur.com', url: 'https://cur.com/' },
      { id: '5', name: 'Alpha 2', origin: 'https://a.com', url: 'https://a.com/2' },
    ];

    it('filters sessions belonging to a specific origin', () => {
      expect(getSessionsForOrigin(sessions, 'https://a.com').map(s => s.id)).toEqual(['3', '5']);
      expect(getSessionsForOrigin(sessions, null)).toEqual([]);
    });

    it('groups by site with current site first, others alphabetical, and legacy Other last', () => {
      const groups = groupSessionsBySite(sessions, 'https://cur.com');
      expect(groups.map(g => g.hostname)).toEqual(['cur.com', 'a.com', 'z.com', null]);
      expect(groups[0].isCurrentSite).toBe(true);
      expect(groups[1].sessions.map(s => s.id)).toEqual(['3', '5']);
      expect(groups[3].sessions.map(s => s.id)).toEqual(['2']);
    });
  });
});
