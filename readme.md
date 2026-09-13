<p align="center">
  <img src="images/Sideline%20Cast%20Icon.png" alt="Sideline Cast" />
  <br />
  <strong>Current Version: 1.0.1</strong>
</p>

Sideline Cast is an independent Chrome side panel extension that keeps your ESPN Fantasy Football matchup visible while helping you switch to supported live-game broadcasts with a click or through optional dynamic switching.

## Features
- Uses your existing ESPN sign-in in Chrome to load your active fantasy teams
- Displays matchup scores, starters, bench players, projections/current scores, game status, possession, and red-zone context
- Supports click-to-switch and optional dynamic broadcast switching for supported providers, including immediate evaluation when enabled and automatic routing to the only remaining live NFL game
- Remembers your selected fantasy team and preferences using Chrome storage
- Includes a feedback/ bug-report shortcut that opens a pre-addressed email draft
- Uses adaptive live refreshes so game state can update more frequently without repeatedly reloading all fantasy data

## Privacy
Sideline Cast does not operate a backend and does not send/save your ESPN credentials or fantasy data. The extension reads existing ESPN authentication cookies only when needed to make authenticated requests directly to ESPN. Permissions are limited to the supported ESPN and TV-provider domains rather than requesting broad access to unrelated tab URLs.

Preferences such as your selected fantasy team, provider selection, and dynamic-switch setting are stored with Chrome storage. Chrome may synchronize sync-storage values through your Google/Chrome account when Chrome Sync is enabled. See [privacy.html](privacy.html) for the full privacy policy.

## Folder structure
- `manifest.json` — Chrome extension metadata and permissions
- `background.js` — ESPN data access, live scoreboard cache, and provider routing
- `sidepanel.html` — Side panel UI
- `sidepanel.js` — Side panel behavior and rendering
- `privacy.html` — Privacy policy
- `images/` — Sideline Cast icon assets

## Installation (development)
1. In Chrome, open `chrome://extensions/`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select this project folder
4. Pin Sideline Cast for quick access

## Tech stack
- HTML / CSS / JavaScript
- Chrome Extension Manifest V3 APIs (Chrome 120+)
- ESPN Fantasy and ESPN scoreboard endpoints
- Deep-link routing to supported TV providers

## Independent product / third-party marks
Sideline Cast is an independent product and is not affiliated with, sponsored by, or endorsed by ESPN, the National Football League (NFL), YouTube/YouTube TV, Amazon/Prime Video, DIRECTV, or any of their affiliates. All third-party names, logos, trademarks, and service marks are the property of their respective owners and are used only to identify compatible services, teams, or data sources.
