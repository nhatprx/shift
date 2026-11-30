# Shift — Multi-Account Session Manager
> A lightweight, offline Chrome extension to isolate browser sessions per tab and switch between accounts instantly.
> **Stay logged into multiple accounts on the same site simultaneously.**

![Chrome](https://img.shields.io/badge/Chrome-128+-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-000000?style=for-the-badge&logo=googlechrome&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vitest](https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white)
![GitHub](https://img.shields.io/badge/GitHub-nhatprx%2Fshift-121011?style=for-the-badge&logo=github&logoColor=white)

## Features

- **Per-Tab Session Isolation:** Isolates cookies, `localStorage`, `sessionStorage`, `IndexedDB`, and `Cache Storage` per profile using Declarative Net Request (`DNR`) and `MAIN`/`ISOLATED` content-script proxies.
- **One-Click Website Launch:** Profiles remember the website they were created on — click any profile from another site or a New Tab page to automatically open that website in a new tab with that profile's session.
- **Site-Grouped Profile Control:** Switch cleanly between **This site** (only profiles for the current website) and **All sites** (collapsible website groups with monogram badges and instant search by profile name or domain).
- **Color-Coded Toolbar Icon:** Dynamically renders the Shift toolbar icon in the active profile's color with hover tooltip (`Shift — <profile>`), keeping multiple accounts visually distinct at a glance.
- **Linked-Tab Inheritance:** Tabs opened via links (`target="_blank"`, `Ctrl/Cmd+Click`, middle-click) automatically inherit the opener tab's profile.
- **Optional Native Tab Grouping:** Opt-in Chrome Tab Groups per profile (`tabGroups` permission requested only when enabled in Settings).
- **Context Menu Integration:** Right-click any link → **Open in Session** to launch it directly in a chosen profile.
- **Inline Settings & Dark/Light Solid UI:** Borderless Dark & Light solid theme with inline Settings inside the popup — no separate options tab.
- **100% Local & Private:** Zero external services, zero analytics, zero runtime dependencies.

## Quick Start

Clone the repository and build the extension:
```bash
git clone https://github.com/nhatprx/shift.git
cd shift
npm install
npm run build
```

Load into Chrome:
1. Open `chrome://extensions`
2. Enable **Developer mode** (top-right)
3. Click **Load unpacked** and select the `dist/` folder

## How It Works

Shift isolates sessions across three layers:

1. **Network Layer (`declarativeNetRequest` + `webRequest`):** Strips Chrome's default `Cookie` / `Set-Cookie` headers on isolated tabs, injects only the active profile's cookies per tab, and captures `Set-Cookie` responses back into that profile's store.
2. **Storage Layer (`chrome.storage`):** Persists per-profile cookie jars and profile metadata in `chrome.storage.local`, and volatile tab-to-profile mappings in `chrome.storage.session`.
3. **DOM Layer (`content.ts` ↔ `page-api-proxy.ts`):** Proxies `document.cookie`, `localStorage`, `sessionStorage`, `indexedDB`, and `window.caches` at `document_start` using nonce-authenticated cross-world messaging.

## Development

```bash
npm run dev               # watch mode (esbuild + static assets)
npm run build             # production build to dist/
npm run test:unit         # run Vitest unit tests
npm run validate:locales  # validate Chrome _locales catalogs
npm run package           # build release zip
```

## License

MIT © [nhatprx](https://github.com/nhatprx)
