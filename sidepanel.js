// creating a shortcut for document.querySelector()
const $ = (s) => document.querySelector(s);

// Helpers to grab the current selected team/league IDs
  // (these are set when the user picks a fantasy team)
const getTeamId   = () => SELECTED?.teamId ?? null;
const getLeagueId = () => SELECTED?.leagueId ?? null;

// Cache references to all the key DOM elements (so we don't need to do a querySelector() a lot)
const els = {
  /* Team Selection Section */
  btnConnect: $("#btnConnect"), // "Connect to ESPN" button
  teamSelect: $("#teamSelect"), // dropdown wrapper
  teamToggle: $("#teamToggle"), // dropdown toggle
  teamMenu: $("#teamMenu"), // dropdown options container
  teamLabel: $("#teamLabel"), // shows chosen team name
  teamLogo: $("#teamLogo"), // shows chosen team logo

  /* Setting Modal */
  btnSettings: $("#btnSettings"), // gear button
  configModal: $("#configModal"), // setting modal wrapper
  configBackdrop: $("#configBackdrop"), // backdrop behind modal
  btnCloseConfig: $("#btnCloseConfig"), //close settings modal button
    /* Dynamic Channel Switching */
    dynModal: $("#dynModal"), // countdown popup
    btnCloseDyn: $("#btnCloseDyn"), // close button
    dynBroadcast: $("#dynBroadcast"), // holds what channel we'll switch too
    dynCountdown: $("#dynCountdown"), // countdown timer
    dynGameLine: $("#dynGameLine"), // matchup line
    dynClockLine: $("#dynClockLine"), // clock info
    btnDynSwitchNow: $("#btnDynSwitchNow"), // Switch Now button
    btnDynCancel: $("#btnDynCancel"), // Cancel button
    toggleDynamic: document.querySelector("#toggleDynamic"), // On/Off toggle switch

  /* Matchup Card */
  matchupCard: $("#matchupCard"),
  matchupTitle: $("#matchupTitle"),
  meName: $("#meName"),
  meLogo: $("#meLogo"),
  meScore: $("#meScore"),
  meAbbrev: $("#meAbbrev"),
  meProj: $("#meProj"),
  oppName: $("#oppName"),
  oppLogo: $("#oppLogo"),
  oppScore: $("#oppScore"),
  oppAbbrev: $("#oppAbbrev"),
  oppProj: $("#oppProj"),

  linkLeague: $("#linkLeague"), // link to ESPN leage page
  linkTeam: $("#linkTeam"), // link to ESPN team page
  starters: $("#starters"), // container for starters
  bench: $("#bench"), // container for bench

  /* Total Rows */
  startersTotal: $("#startersTotal"),
  startersTotalValue: $("#startersTotalValue"),

  /* Message Area */
  msg: $("#msg")
};

let TEAM_LIST = []; // holds ESPN fantasy teams 
let SELECTED = null; // holds currently selected team
let LAST_ROSTER = null; // holds most recent roster

// shows status message at the bottom of the panel
function setMsg(text, ok=false, err=false) {
  els.msg.textContent = text || "";
  els.msg.className = "msg" + (ok ? " ok" : "") + (err ? " err" : "");
}

// function to communicate between sidepanel.js and background.js
function sendMessage(payload){
  return new Promise((resolve)=>{
    chrome.runtime.sendMessage(payload,(resp)=>{
      if (chrome.runtime.lastError){
        resolve({ ok:false, error: chrome.runtime.lastError.message || "runtime.lastError" });
        return;
      }
      resolve(resp);
    });
  });
}
/* --------------------------------------- */
/* ---------- Connect TV Providers ------- */
/* --------------------------------------- */
const FS_KEYS = {
  providers: "FS_providers" // array of provider strings (i.e., ["youtubetv","primevideo"])
};
const providerUI = {
  settingsCard: document.getElementById("providerSettingsCard"),
  openBtn: document.getElementById("openProviderModalBtn"),
  modal: document.getElementById("providerModal"),
  modalClose: document.getElementById("providerModalClose"),
  grid: document.getElementById("providerGrid"),
};

function providersGet() {
  return new Promise(res => {
    chrome.storage.sync.get({ [FS_KEYS.providers]: [] }, data => {
      res(data[FS_KEYS.providers] || []);
    });
  });
}
function providersSet(list) {
  return chrome.storage.sync.set({ [FS_KEYS.providers]: list });
}
function hydrateProviders(list) {
  if (!providerUI.grid) return;
  providerUI.grid.querySelectorAll(".provider-card").forEach(card => {
    const id = card.dataset.provider;
    card.classList.toggle("active", list.includes(id));
  });
    // reflect count in settings row
    const desc = providerUI.settingsCard?.querySelector(".desc");
    if (desc) {
      if (!list.length) {
        desc.textContent = "Pick where we can switch you to live games.";
      } else {
        const names = list.map(id =>
          id === "primevideo" ? "Prime Video" :
          id === "directvstream" ? "DIRECTV Stream" :
          "YouTube TV"
        );
        desc.textContent = `Connected: ${names.join(", ")}`;
      }
    }
}

// close provider modal when clicking background
document.getElementById("providerModal")?.addEventListener("click", (e) => {
  if (e.target.id === "providerModal") closeProviderModal();
});

// open/close modal
function openProviderModal(){ providerUI.modal?.classList.remove("hidden"); }
function closeProviderModal(){ providerUI.modal?.classList.add("hidden"); }

let __fsProvidersInited = false;
async function initProviderSelection() {
  if (__fsProvidersInited) return;
  __fsProvidersInited = true;

  if (!providerUI.settingsCard) return; // HTML not present

  // open from button OR clicking the row
  providerUI.openBtn?.addEventListener("click", (e) => { e.stopPropagation(); openProviderModal(); });
  providerUI.settingsCard?.addEventListener("click", (e) => {
    if (e.target.closest("#openProviderModalBtn")) return;
    openProviderModal();
  });

  providerUI.modalClose?.addEventListener("click", closeProviderModal);
  providerUI.doneBtn?.addEventListener("click", closeProviderModal);

  // close when clicking the dark backdrop
  providerUI.modal?.addEventListener("click", (e) => {
    if (e.target === providerUI.modal) closeProviderModal();
  });

  // click a provider: open site, toggle selection, persist
  providerUI.grid?.addEventListener("click", async (e) => {
    const card = e.target.closest(".provider-card");
    if (!card) return;

    const id = card.dataset.provider;
    const url = card.dataset.url;

    const current = await providersGet();
    const i = current.indexOf(id);
    const isCurrentlySelected = i >= 0;

    // toggle active state
    if (isCurrentlySelected) {
      current.splice(i, 1); // unselect
    } else {
      current.push(id); // select
      // ✅ only open the URL when adding (selecting) a provider
      try {
        chrome.tabs.query({ active: true, currentWindow: true }, tabs => {
          if (tabs[0]) chrome.tabs.update(tabs[0].id, { url });
        });
      } catch {
        window.location.href = url; // fallback if Chrome API unavailable
      }
    }

    await providersSet(current);
    hydrateProviders(current);
  });

  hydrateProviders(await providersGet());
}

// run after DOM ready to save providers
document.addEventListener("DOMContentLoaded", initProviderSelection);

/* --------------------------------------- */
/* ----- Change Channel Dynamic Logic ---- */
/* --------------------------------------- */

let dynamicEnabled = false; // flag for auto-switch logic

  // timers for dynamic switch variable creation
let pendingDynTimeout = null; // set timeout
let pendingDynTick = null; // set interval
let pendingDynTarget = null; // { channel, teamAbbrev } -> proposed switch target

// uses chrome.storage.sync so the setting values are saved between closing/opening app
function saveDynamic(val){
  dynamicEnabled = !!val;
  chrome.storage.sync.set({ FS_dynamicSwitch: dynamicEnabled });
}

// cancels dynamic change channel
function cancelPendingDynamic(){
  if (pendingDynTimeout) { clearTimeout(pendingDynTimeout); pendingDynTimeout = null; }
  if (pendingDynTick) { clearInterval(pendingDynTick); pendingDynTick = null; }
  pendingDynTarget = null;
  closeDynModal();
}

// opens/closes dynamic countdown modal
function openDynModal(){ els.dynModal.classList.remove("hidden"); els.dynModal.setAttribute("aria-hidden","false"); }
function closeDynModal(){ els.dynModal.classList.add("hidden"); els.dynModal.setAttribute("aria-hidden","true"); }

// seeing if screen is already opened
let QUEUED_DYN = null;
const isConfigOpen = () => !els.configModal.classList.contains("hidden");

/* -------------------------------------------- */
/* ----- Connect to ESPN and Populate Team ---- */
/* -------------------------------------------- */
els.btnConnect.addEventListener("click", async () => {
  setMsg("Connecting to ESPN…");
  const resp = await sendMessage({ type: "connect-and-list-teams" });

  // handle if we don't have espn auth cookies in browser...
  if (!resp?.ok) {
    if (resp?.needsLogin) { setMsg(resp.error || "Please sign in on ESPN, then click again.", false, true); return; }
    setMsg(resp?.error || "Failed to connect.", false, true);
    return;
  }

  // on success: hold team list (fyi:currently hardcoding in '2025')
  TEAM_LIST = (resp.teams || []).slice().sort((a,b)=>a.teamName.localeCompare(b.teamName));
  if (!TEAM_LIST.length) { setMsg("No active 2025 teams found.", false, true); return; }

  // switches 'Connect' button to Team Selection
  els.btnConnect.style.display = "none";
  els.teamSelect.style.display = "";
  renderTeamMenu(TEAM_LIST);
  setMsg("Teams Connected! WaHoo!", true, false);
});

// handle team selections
function renderTeamMenu(teams){
  els.teamMenu.innerHTML = "";
  for (const t of teams) {
    // add div for team row
    const row = document.createElement("div");
    row.className = "option";
    row.dataset.value = `${t.leagueId}:${t.teamId}`;
    // render team name and logo
    row.innerHTML = `
      <img src="${t.logoUrl || ""}" alt="" ${t.logoUrl ? "" : 'style="display:none"'} />
      <div>${t.teamName}</div>
    `;

    // on team selection: update page
    row.addEventListener("click", async () => {
      SELECTED = t;
      if (t.logoUrl) { els.teamLogo.src = t.logoUrl; els.teamLogo.style.display = ""; }
      else { els.teamLogo.style.display = "none"; }
      els.teamLabel.textContent = t.teamName;
      els.teamLabel.classList.remove("muted");
      els.teamSelect.classList.remove("open");
      setMsg(`Selected: ${t.teamName}`, true, false);
      // updates links
      els.linkLeague.href = t.leagueUrl || "#";
      els.linkTeam.href   = t.teamUrl   || "#";
      // pull roster and matchups
      await Promise.all([loadMatchup(), loadRoster()]);
    });
    els.teamMenu.appendChild(row);
  }
}

// Toggle Team Selection Menu Open/Close
els.teamToggle.addEventListener("click", () => {
  els.teamSelect.classList.toggle("open");
});
document.addEventListener("click", (e) => {
  const inside = e.composedPath().includes(els.teamSelect);
  if (!inside) els.teamSelect.classList.remove("open");
});

/* -------------------------------------------- */
/* --------------- Matchup -------------------- */
/* -------------------------------------------- */

async function loadMatchup() {
  // check on if no team selected, show nothing
  if (!SELECTED) { els.matchupCard.style.display = "none"; return;}

  // ask background.js to get current matchup
  const resp = await sendMessage({
    type: "fetch-matchup",
    leagueId: SELECTED.leagueId,
    teamId: SELECTED.teamId,
    scoreboardFeedURL: SELECTED.scoreboardFeedURL || ""
  });

  // On failure or no matchup, hide the card and show an error
  if (!resp?.ok || !resp.matchup) {
    els.matchupCard.style.display = "none";
    setMsg(resp?.error || "No current matchup found.", false, true);
    return;
  }
  const M = resp.matchup;

  // Team Nmes
  els.meName.textContent  = M.my.name;
  els.oppName.textContent = M.opp.name;
  // Team Logos
  if (M.my.logo) {els.meLogo.src = M.my.logo; els.meLogo.style.display = ""; } else {els.meLogo.style.display  = "none";}
  if (M.opp.logo) {els.oppLogo.src = M.opp.logo; els.oppLogo.style.display = "";} else {els.oppLogo.style.display = "none";}

  // Scores / Proj
  els.meScore.textContent = (M.my.score ?? 0).toFixed(1);
  els.oppScore.textContent = (M.opp.score ?? 0).toFixed(1);

  if (M.my.proj != null) {els.meProj.style.display = ""; els.meProj.textContent = `Proj ${M.my.proj.toFixed(1)}`;}
    else {els.meProj.style.display  = "none";}

  if (M.opp.proj != null) {els.oppProj.style.display = ""; els.oppProj.textContent = `Proj ${M.opp.proj.toFixed(1)}`;}
    else { els.oppProj.style.display = "none";}

  // hide team abbreviations (can bring in later if desired)
  els.meAbbrev.style.display  = "none";
  els.oppAbbrev.style.display = "none";

  // title plus matchup period
  els.matchupTitle.textContent = `Matchup • Period ${M.matchupPeriodId ?? "—"}`;

  // show card and clear status
  els.matchupCard.style.display = "";
  setMsg("");
}

/* -------------------------------------------- */
/* --------------- Roster --------------------- */
/* -------------------------------------------- */
// fallback Image for when we don't have headshot for player
const NOMUG = "https://a.espncdn.com/combiner/i?img=/games/lm-static/ffl/images/nomug.png";

function rowHtml(p, dim=false) {
  const hasActual = (p.points.actual !== null && p.points.actual !== undefined);
  const val = hasActual ? p.points.actual.toFixed(1) :
              (p.points.proj != null ? p.points.proj.toFixed(1) + " (proj)" : "—");
  const cls = hasActual ? "score-played" : "score-notplayed";
  const game = p.game || "";
  const subLeft = [p.pro, game].filter(Boolean).join(" • ");

  // add on-field div stuff
  const rowClass =
    `player${p.isRedZone ? " rz" : ""}${p.isOnField ? " on" : ""}${dim ? " dim" : ""}${p.isLive ? " live" : ""}`;

  return `
    <div class="${rowClass}" data-pro="${p.pro}" data-live="${p.isLive ? 1 : 0}">
      <img class="avatar" src="${p.headshot}" onerror="this.onerror=null;this.src='${NOMUG}'">
      <div class="p-main">
        <div class="p-top">
          <span class="chip">${p.slot}</span>
          <span>${p.name}</span>
        </div>
        <div class="p-sub">${subLeft}</div>
      </div>
      <div class="pts ${cls}">${val}</div>
    </div>
  `;
}

// fetches roster
async function loadRoster() {
  // clear UI temporarily
  els.starters.innerHTML = "";
  els.bench.innerHTML = "";
  if (!SELECTED) return;

  // ask background.js for roster
  const resp = await sendMessage({ type: "fetch-roster", leagueId: SELECTED.leagueId, teamId: SELECTED.teamId });
  if (!resp?.ok || !resp.roster) {
    setMsg(resp?.error || "Unable to fetch roster.", false, true);
    return;
  }

  // render rows
  const R = resp.roster;
  LAST_ROSTER = R;
  // render starters + bench
  els.starters.innerHTML = R.starters.map(p => rowHtml(p, false)).join("");
  els.bench.innerHTML    = R.bench.map(p => rowHtml(p, true)).join("");

  // on click of player, switch to broadcast
  [...document.querySelectorAll("#starters .player.live, #bench .player.live")].forEach(el => {
    el.addEventListener("click", async () => {
      const live = el.dataset.live === "1";
      const pro  = el.dataset.pro || "";
      if (!live || !pro) return;
      const r = await sendMessage({ type: "watch-player-game", teamAbbrev: pro });

      if (r?.ok) {
        const pretty =
          r.provider === "primevideo" ? "Prime Video" :
          r.provider === "directvstream" ? "DIRECTV Stream" :
          "YouTube TV";
        setMsg(`Opening ${pretty}…`, true, false);

        // Manual selection turns OFF dynamic mode
        cancelPendingDynamic();
        saveDynamic(false);
        if (els.toggleDynamic) els.toggleDynamic.checked = false;
        setMsg("Dynamic switching OFF (manual selection made).");
      } else if (r?.code === "provider-blocked") {
        const pretty =
          r.provider === "primevideo" ? "Prime Video" :
          r.provider === "directvstream" ? "DIRECTV Stream" :
          "YouTube TV";
        setMsg(`This action uses ${pretty}, which isn't enabled. Turn it on in Settings - Connect TV Providers.`, false, true);
        openConfig?.();
        openProviderModal?.();
      } else {
        setMsg(r?.error || "Unable to open broadcast.", false, true);
      }
    });
  });
  

  // calculate starter total
  let total = 0;
  for (const p of R.starters) {
    if (p.points.actual !== null && p.points.actual !== undefined) total += p.points.actual;
    else if (p.points.proj != null) total += p.points.proj;
  }

  if (R.starters.length) {
    els.startersTotal.style.display = "flex";
    els.startersTotalValue.textContent = total.toFixed(1);
  } else {
    els.startersTotal.style.display = "none";
  }
}

/* -------------------------------------------- */
/* ----- Settings/ Dynmaic Switching ---------- */
/* -------------------------------------------- */
// reveals settings modal
function openConfig() {
  els.configModal.classList.remove("hidden");
  els.configModal.setAttribute("aria-hidden", "false");
}
// closes settings modal
function closeConfig() {
  els.configModal.classList.add("hidden");
  els.configModal.setAttribute("aria-hidden", "true");
  // If a dynamic switch was queued while settings was open, run it now!
  if (dynamicEnabled && QUEUED_DYN) {
    const d = QUEUED_DYN; QUEUED_DYN = null;
    showDynamicSwitchCountdown(d);
  }
}
// adding click listeners to settings modal
els.btnSettings.addEventListener("click", openConfig);
els.btnCloseConfig.addEventListener("click", closeConfig);
els.configBackdrop.addEventListener("click", closeConfig);
document.addEventListener("keydown", (e)=>{ if (e.key === "Escape") closeConfig(); });

//connects to background.js to get the scoreboard and update it
const port = chrome.runtime.connect({ name: "fs-live" });
port.onMessage.addListener((msg) => {
  if (msg?.type === "scoreboard:update") {
    scheduleRefreshRoster();
  }
});
// updates dynamic viewing toggle
chrome.storage.sync.get({ FS_dynamicSwitch: false }, ({ FS_dynamicSwitch }) => {
  dynamicEnabled = !!FS_dynamicSwitch;
  if (els.toggleDynamic) els.toggleDynamic.checked = dynamicEnabled;
});
// captures toggle change on dynamic viewing and shows message
if (els.toggleDynamic){
  els.toggleDynamic.addEventListener("change", (e)=>{
    const on = !!e.target.checked;
    saveDynamic(on);
    setMsg(on ? "Dynamic switching ON" : "Dynamic switching OFF", on, !on);
    if (!on) cancelPendingDynamic();
  });
}

// choosing which starter should take priority on dynamic broadcast change
function pickBestPlayer(roster){
  if (!roster) return null;
  const rows = [...(roster.starters || [])]; // focus only on starters

  // Consider only players with live games
  const live = rows.filter(r => r.isLive);
  if (!live.length) return null;

  // Score tuple: RedZone (desc), OnOffense (desc), DraftPick (asc)
  live.sort((a,b)=>{
    const A = (a.isRedZone?1:0) - (b.isRedZone?1:0);
    if (A !== 0) return -A; // redzone first
    const B = (a.isOnField?1:0) - (b.isOnField?1:0);
    if (B !== 0) return -B; // on offense next
    return (a.draftOrder || 9999) - (b.draftOrder || 9999); // tie -> highest draft pick
  });
  return live[0] || null;
}

const REFRESH_MIN_GAP = 10000;
let lastRefreshAt = 0;

// used in case error in call, it refreshes
setInterval(scheduleRefreshRoster, 60000);

// refreshes roster
async function refreshRoster() {
  // checking if in another refresh
  if (refreshBusy) { refreshQueued = true; return; }
  refreshBusy = true;
  if (!SELECTED) { refreshBusy = false; return; }
  lastRefreshAt = Date.now();
  try {
    // fetach both roster and matchups
    await Promise.all([loadMatchup(), loadRoster()]);
    console.log("[FS/panel] refreshRoster → OK");

    if (dynamicEnabled && LAST_ROSTER) {
      const best = pickBestPlayer(LAST_ROSTER);
      if (best && best.pro) {
        // Ask background to confirm the broadcast & provide scoreboard lines
          const resp = await sendMessage({ type: "dynamic-propose", teamAbbrev: best.pro });
          const details = resp?.details;

          if (details && details.allowed === false) {
            const pretty =
              details.provider === "primevideo" ? "Prime Video" :
              details.provider === "directvstream" ? "DIRECTV Stream" :
              "YouTube TV";

            setMsg(`Auto-switch blocked: enable ${pretty} in Settings → Connect TV Providers.`, false, true);
            openConfig?.();
            openProviderModal?.();
            return; // do not show the countdown
          }
          
          if (details && details.allowed === false) {
            const pretty =
              details.provider === "primevideo" ? "Prime Video" :
              details.provider === "directvstream" ? "DIRECTV Stream" :
              "YouTube TV";
            setMsg(`Auto-switch blocked: enable ${pretty} in Settings → Connect TV Providers.`, false, true);
            openConfig?.();
            openProviderModal?.();
            return;
          }
          // ...otherwise continue to your existing showDynamicSwitchCountdown(details)
          showDynamicSwitchCountdown(details);
        }
    }
  } catch (e) {
        console.warn("[FS/panel] refreshRoster → FAIL", e);
      } finally {
        refreshBusy = false;
        if (refreshQueued) {
          // if another refresh is queued, schedule the next run
          refreshQueued = false;
          const since = Date.now() - lastRefreshAt;
          const wait = Math.max(0, REFRESH_MIN_GAP - since);
          if (wait > 0) {
            setTimeout(scheduleRefreshRoster, wait);
          } else {
            scheduleRefreshRoster();
          }
        }
      }
}

// what actually drives the dynamic switching logic
function showDynamicSwitchCountdown(details){
  // If settings is open, queue it and show after close
  if (isConfigOpen()) { QUEUED_DYN = details; return; }

  // Don’t stack popups! Rfresh the existing one if still counting
  cancelPendingDynamic();

  // pulls fields for mapping matchup with channel
  const { channel, teamAbbrev, clock, period, scoreHome, scoreAway, meIsHome, oppAbbrev } = details;
  pendingDynTarget = { channel, teamAbbrev };

  els.dynBroadcast.textContent = (channel || "unknown").toUpperCase();
  els.dynGameLine.textContent =
    `${meIsHome ? teamAbbrev : oppAbbrev} ` +
    `${meIsHome ? scoreHome : scoreAway}-${meIsHome ? scoreAway : scoreHome} ` +
    `${meIsHome ? `vs ${oppAbbrev}` : `@ ${oppAbbrev}`}`;
  els.dynClockLine.textContent = (period ? `Q${period}` : "") + (clock ? ` • ${clock}` : "");
  els.dynCountdown.textContent = "5";

  openDynModal();

  // Countdown
  let remain = 5;
  pendingDynTick = setInterval(()=>{
    remain -= 1;
    if (remain <= 0) { clearInterval(pendingDynTick); pendingDynTick = null; }
    els.dynCountdown.textContent = String(Math.max(remain,0));
  }, 1000);

  // Auto-switch after 5s
  pendingDynTimeout = setTimeout(async ()=>{
    if (!dynamicEnabled || !pendingDynTarget) return;
    const r = await sendMessage({ type: "watch-player-game", teamAbbrev: pendingDynTarget.teamAbbrev });
    setMsg(r?.ok ? `Opening ${pendingDynTarget.channel?.toUpperCase() || "channel"}…` : (r?.error || "Unable to open broadcast."), !!r?.ok, !r?.ok);
    cancelPendingDynamic();
  }, 5000);
}


// on click, cancel pending tv switch and turn off dynamic viewing setting
els.btnDynCancel.addEventListener("click", () => {
  cancelPendingDynamic();
  saveDynamic(false);
  if (els.toggleDynamic) els.toggleDynamic.checked = false;
    setMsg("Dynamic switching OFF (canceled).");
});
// cancel pending switch
els.btnCloseDyn.addEventListener("click", cancelPendingDynamic);
// open channel dynamically
els.btnDynSwitchNow.addEventListener("click", async ()=>{
  if (!pendingDynTarget) return;
  const r = await sendMessage({ type: "watch-player-game", teamAbbrev: pendingDynTarget.teamAbbrev });
  setMsg(r?.ok ? `Opening ${pendingDynTarget.channel?.toUpperCase() || "channel"}…` : (r?.error || "Unable to open broadcast."), !!r?.ok, !r?.ok);
  cancelPendingDynamic();
});
// refresh
let refreshBusy = false, refreshQueued = false;
function scheduleRefreshRoster() {
  const now = Date.now();
  if (!refreshBusy && (now - lastRefreshAt) < REFRESH_MIN_GAP) return;
  if (refreshBusy) { refreshQueued = true; return; }
  refreshRoster();
}
