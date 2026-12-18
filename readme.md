<p align="center">
  <img src="images/Sideline%20Cast%20Icon.png" alt="Sideline Cast" width="150"/>
  <br />
</p>

Sideline Cast is a Chrome side panel extension that keeps your ESPN Fantasy Football matchup visible while also dynamically switching to the broadcast for players who are in the Red Zone or have possession!

## Features
<img src="marketing content/Possession Sideline Cast - V1-0-0.png" alt="Sideline Cast Demo" />

- Uses your existing ESPN login cookie in Chrome to load your active fantasy teams
- Displays matchup scores, starters, bench players, projections/current scores, game status, possession, and red-zone context
- Supports click-to-switch and dynamic broadcast switching for supported provider
- Remembers your preferences using Chrome storage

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
