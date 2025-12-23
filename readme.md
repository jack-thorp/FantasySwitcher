# Sideline Live
Current Version: 1.1.4

Sideline Live is a chrome side panel extension to display your live ESPN Fantasy Football matchup while switching back and forth between broadcasts (YoutTubeTV or Prime) w/ a single click. 

## Features:
- Connects to your ESPN account w/ a click of a button!
    - see's if there are any ESPN cookies in Chrome prior to prompting login
- Displays live matchup scores, active roster, and projected/current/locked in scores for your team
- Supports either dynamic broadcast switching (like a personal NFL RedZone) or clickable players to change broadcast
- Stores settings in chrome synced storage

## Folder structure:
    - manifest.json -> tells chrome a/b my extension and permissions
    - background.js -> background script to control functionality
    - sidepanel.html -> simple UI to trigger switches, see stats, and control preferences
    - sidepanel.js -> script for the sidepanel.html
    - Images/ -> contains images used in sidepanel

## Installation:
1. In Chrome, go to chrome://extensions/
2. Toggle Developer Mode (top right) to On
3. Click Load unpacked -> which we'll select this project folder
4. Pin the extension so it's easy to click!

## Tech Stack:
- HTML/CSS/JS
- Uses ESPN Fantasy APIs, Chrome APIs, deep-linking to YoutubeTV and Prime
- no personal data stored outside of YOUR browser