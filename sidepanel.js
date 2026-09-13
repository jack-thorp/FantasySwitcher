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
  connectHint: $("#connectHint"),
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
    dynReason: $("#dynReason"),
    btnDynSwitchNow: $("#btnDynSwitchNow"), // Switch Now button
    btnDynCancel: $("#btnDynCancel"), // Cancel button
    toggleDynamic: document.querySelector("#toggleDynamic"), // On/Off toggle switch
    dynamicStatus: $("#dynamicStatus"), // subtle top-bar indicator when automation is active
    dynamicSettingDesc: $("#dynamicSettingDesc"),
    feedbackLink: $("#feedbackLink"),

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
let LAST_LIVE_STATE = "pre"; // pre | in | post, from the NFL scoreboard cache

// shows status message at the bottom of the panel
function setMsg(text, ok=false, err=false) {
  els.msg.textContent = text || "";
  els.msg.className = "msg" + (ok ? " ok" : "") + (err ? " err" : "");
}

function prettyProvider(id) {
  switch (id) {
    case "primevideo": return "Prime Video";
    case "directvstream": return "DIRECTV Stream";
    case "youtubetv": return "YouTube TV";
    default: return "YouTube TV";
  }
}

function updateDynamicStatusUI() {
  if (els.dynamicStatus) els.dynamicStatus.hidden = !dynamicEnabled;
  if (els.dynamicSettingDesc) {
    els.dynamicSettingDesc.textContent = dynamicEnabled
      ? "On — following the most relevant live broadcast."
      : "Follow the most relevant live broadcast automatically.";
  }
}

function configureFeedbackLink() {
  if (!els.feedbackLink) return;
  const version = chrome.runtime.getManifest()?.version || "unknown";
  const subject = "Sideline Cast — Feedback / Bug Report";
  const body = [
    "Hi Jack,",
    "",
    "I'd like to share the following feedback or bug report:",
    "",
    "What happened / idea:",
    "",
    "",
    "What I expected:",
    "",
    "",
    "Anything else that might help:",
    "",
    "",
    `Sideline Cast version: ${version}`,
    `Browser: ${navigator.userAgent}`
  ].join("\n");

  els.feedbackLink.href = `mailto:support@sidelinecast.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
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

// Treat all ESPN/user-provided URLs and text as untrusted input before rendering.
function safeHttpsUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function setSafeImage(img, value, { fallback = "" } = {}) {
  if (!img) return;
  const safe = safeHttpsUrl(value);
  const safeFallback = safeHttpsUrl(fallback);

  if (safe) {
    img.src = safe;
    img.style.display = "";
  } else if (safeFallback) {
    img.src = safeFallback;
    img.style.display = "";
  } else {
    img.removeAttribute("src");
    img.style.display = "none";
  }
}

function setSafeLink(anchor, value) {
  if (!anchor) return;
  const safe = safeHttpsUrl(value);
  if (safe) {
    anchor.href = safe;
    anchor.style.display = "";
    anchor.removeAttribute("aria-disabled");
  } else {
    anchor.removeAttribute("href");
    anchor.style.display = "none";
    anchor.setAttribute("aria-disabled", "true");
  }
}
/* --------------------------------------- */
/* ---------- Connect TV Providers ------- */
/* --------------------------------------- */
const FS_KEYS = {
  providers: "FS_providers", // array of provider strings (i.e., ["youtubetv","primevideo"])
  selectedTeam: "FS_selectedFantasyTeam"
};
const DISABLED_PROVIDERS = new Set(["directvstream"]);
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
    const isDisabled = card.classList.contains("disabled") || DISABLED_PROVIDERS.has(id);
    const isActive = !isDisabled && list.includes(id);
    card.classList.toggle("active", isActive);
    if (!isDisabled) card.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
    // reflect count in settings row
    const desc = providerUI.settingsCard?.querySelector(".desc");
    if (desc) {
      const enabledList = list.filter(id => !DISABLED_PROVIDERS.has(id));
      if (!enabledList.length) {
        desc.textContent = "Pick where we can switch you to live games.";
      } else {
        const names = enabledList.map(id =>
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
function openProviderModal(){
  providerUI.modal?.classList.remove("hidden");
  providerUI.modal?.setAttribute("aria-hidden", "false");
}
function closeProviderModal(){
  providerUI.modal?.classList.add("hidden");
  providerUI.modal?.setAttribute("aria-hidden", "true");
}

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
    if (e.target === providerUI.modal || e.target.classList?.contains("modal-backdrop")) closeProviderModal();
  });

  // click a provider: open site, toggle selection, persist
  providerUI.grid?.addEventListener("click", async (e) => {
    const card = e.target.closest(".provider-card");
    if (!card) return;

    const id = card.dataset.provider;
    if (card.classList.contains("disabled") || DISABLED_PROVIDERS.has(id)) return;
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

  providerUI.grid?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest(".provider-card");
    if (!card || card.classList.contains("disabled") || DISABLED_PROVIDERS.has(card.dataset.provider)) return;
    e.preventDefault();
    card.click();
  });

  hydrateProviders(await providersGet());
}

// run after DOM ready to save providers
document.addEventListener("DOMContentLoaded", initProviderSelection);

/* --------------------------------------- */
/* ----- Change Channel Dynamic Logic ---- */
/* --------------------------------------- */

let dynamicEnabled = false; // flag for auto-switch logic
let dynamicNeedsInitialEvaluation = false; // run once as soon as settings closes after enabling

  // timers for dynamic switch variable creation
let pendingDynTimeout = null; // set timeout
let pendingDynTick = null; // set interval
let pendingDynTarget = null; // { channel, teamAbbrev, provider } -> proposed switch target

// uses chrome.storage.sync so the setting values are saved between closing/opening app
function saveDynamic(val){
  dynamicEnabled = !!val;
  updateDynamicStatusUI();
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
function savedTeamGet() {
  return new Promise(resolve => {
    chrome.storage.sync.get({ [FS_KEYS.selectedTeam]: null }, data => {
      resolve(data[FS_KEYS.selectedTeam] || null);
    });
  });
}

function savedTeamSet(team) {
  if (!team) return Promise.resolve();
  return chrome.storage.sync.set({
    [FS_KEYS.selectedTeam]: {
      leagueId: String(team.leagueId),
      teamId: String(team.teamId)
    }
  });
}

function showConnectedTeams(teams) {
  TEAM_LIST = (teams || []).slice().sort((a,b) => String(a?.teamName || "").localeCompare(String(b?.teamName || "")));
  if (!TEAM_LIST.length) return false;

  els.btnConnect.style.display = "none";
  if (els.connectHint) els.connectHint.style.display = "none";
  els.teamSelect.style.display = "";
  renderTeamMenu(TEAM_LIST);
  return true;
}

async function selectFantasyTeam(team, { persist = true, announce = true } = {}) {
  if (!team) return;

  SELECTED = team;
  if (persist) await savedTeamSet(team);

  setSafeImage(els.teamLogo, team.logoUrl);

  els.teamLabel.textContent = String(team.teamName || "Fantasy Team");
  els.teamLabel.classList.remove("muted");
  els.teamSelect.classList.remove("open");
  els.teamToggle.setAttribute("aria-expanded", "false");
  setSafeLink(els.linkLeague, team.leagueUrl);
  setSafeLink(els.linkTeam, team.teamUrl);

  if (announce) setMsg(`Selected: ${team.teamName}`, true, false);

  await Promise.all([loadMatchup(), loadRoster()]);
  lastFullDataRefreshAt = Date.now();

  // If Dynamic Switching was already enabled from a previous session, evaluate as soon as the fantasy data is ready
  if (dynamicEnabled) {
    void evaluateDynamicSwitch();
  }

  scheduleAdaptivePoll();
}

async function connectEspn({ automatic = false } = {}) {
  if (!automatic) setMsg("Connecting to ESPN…");

  const resp = await sendMessage({
    type: "connect-and-list-teams",
    // Automatic restore should never navigate the user's current browser tab.
    navigateOnLogin: !automatic
  });

  if (!resp?.ok) {
    if (!automatic) {
      if (resp?.needsLogin) {
        setMsg(resp.error || "Please sign in on ESPN, then click again.", false, true);
      } else {
        setMsg(resp?.error || "Failed to connect.", false, true);
      }
    }
    return false;
  }

  if (!showConnectedTeams(resp.teams)) {
    if (!automatic) setMsg("No active fantasy teams found.", false, true);
    return false;
  }

  if (automatic) {
    const saved = await savedTeamGet();
    if (saved) {
      const match = TEAM_LIST.find(t =>
        String(t.leagueId) === String(saved.leagueId) &&
        String(t.teamId) === String(saved.teamId)
      );
      if (match) {
        await selectFantasyTeam(match, { persist: false, announce: false });
        setMsg("");
        return true;
      }
    }

    // Auth is valid, but there is no saved team yet. Just show the picker.
    setMsg("");
    return true;
  }

  setMsg("ESPN connected.", true, false);
  return true;
}

els.btnConnect.addEventListener("click", () => connectEspn({ automatic: false }));

// handle team selections
function renderTeamMenu(teams) {
  els.teamMenu.replaceChildren();
  const fragment = document.createDocumentFragment();

  for (const t of teams) {
    const row = document.createElement("div");
    row.className = "option";
    row.setAttribute("role", "option");
    row.tabIndex = 0;
    row.dataset.value = `${t.leagueId}:${t.teamId}`;

    const logo = document.createElement("img");
    logo.alt = "";
    setSafeImage(logo, t.logoUrl);

    const name = document.createElement("div");
    name.textContent = String(t.teamName || "Fantasy Team");

    row.append(logo, name);
    row.addEventListener("click", () => selectFantasyTeam(t));
    row.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        selectFantasyTeam(t);
      }
    });
    fragment.appendChild(row);
  }

  els.teamMenu.appendChild(fragment);
}

// Attempt a silent restore whenever the side panel opens.
document.addEventListener("DOMContentLoaded", () => connectEspn({ automatic: true }));

// Toggle Team Selection Menu Open/Close
function toggleTeamSelect() {
  const open = els.teamSelect.classList.toggle("open");
  els.teamToggle.setAttribute("aria-expanded", open ? "true" : "false");
}
els.teamToggle.addEventListener("click", toggleTeamSelect);
els.teamToggle.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    toggleTeamSelect();
  }
});
document.addEventListener("click", (e) => {
  const inside = e.composedPath().includes(els.teamSelect);
  if (!inside) {
    els.teamSelect.classList.remove("open");
    els.teamToggle.setAttribute("aria-expanded", "false");
  }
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
  setSafeImage(els.meLogo, M.my.logo);
  setSafeImage(els.oppLogo, M.opp.logo);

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

function playerRowKey(p) {
  if (p?.playerId != null) return String(p.playerId);
  return [p?.slotId ?? p?.slot ?? "", p?.pro ?? "", p?.name ?? ""].join(":");
}

function createRosterRow(p, dim = false) {
  const actual = p?.points?.actual;
  const projected = p?.points?.proj;
  const hasActual = actual !== null && actual !== undefined;
  const value = hasActual
    ? Number(actual).toFixed(1)
    : (projected != null ? `${Number(projected).toFixed(1)} (proj)` : "—");

  const row = document.createElement("div");
  row.classList.add("player");
  if (p?.isRedZone) row.classList.add("rz");
  if (p?.isOnField) row.classList.add("on");
  if (dim) row.classList.add("dim");
  if (p?.isLive) row.classList.add("live");
  row.dataset.rowKey = playerRowKey(p);
  row.dataset.pro = String(p?.pro || "");
  row.dataset.live = p?.isLive ? "1" : "0";

  const avatar = document.createElement("img");
  avatar.className = "avatar";
  avatar.alt = "";
  setSafeImage(avatar, p?.headshot, { fallback: NOMUG });
  avatar.addEventListener("error", () => {
    if (avatar.src !== NOMUG) avatar.src = NOMUG;
  }, { once: true });

  const main = document.createElement("div");
  main.className = "p-main";

  const top = document.createElement("div");
  top.className = "p-top";

  const chip = document.createElement("span");
  chip.className = "chip";
  chip.textContent = String(p?.slot || "");

  const name = document.createElement("span");
  name.textContent = String(p?.name || "Unknown");

  top.append(chip, name);

  const sub = document.createElement("div");
  sub.className = "p-sub";
  sub.textContent = [p?.pro, p?.game].filter(Boolean).join(" • ");

  main.append(top, sub);

  const points = document.createElement("div");
  points.className = `pts ${hasActual ? "score-played" : "score-notplayed"}`;
  points.textContent = value;

  row.append(avatar, main, points);
  return row;
}

function renderRosterRows(container, players, dim = false) {
  const fragment = document.createDocumentFragment();
  for (const player of (players || [])) {
    fragment.appendChild(createRosterRow(player, dim));
  }
  container.replaceChildren(fragment);
}

async function handleRosterPlayerClick(e) {
  const el = e.target.closest(".player");
  if (!el || el.dataset.live !== "1") return;

  const pro = el.dataset.pro || "";
  if (!pro) return;

  const r = await sendMessage({ type: "watch-player-game", teamAbbrev: pro });

  if (r?.ok) {
    const pretty = prettyProvider(r.provider);
    const channel = r.channelLabel || (r.channel ? String(r.channel).toUpperCase() : "");
    cancelPendingDynamic();
    dynamicNeedsInitialEvaluation = false;
    QUEUED_DYN = null;
    saveDynamic(false);
    if (els.toggleDynamic) els.toggleDynamic.checked = false;
    const destination = channel ? `${pretty} (${channel})` : pretty;
    const message = r.notice
      ? `${r.notice} Dynamic switching is OFF until you re-enable it.`
      : `Opening ${destination}. Dynamic switching is OFF until you re-enable it.`;
    setMsg(message, true, false);
  } else if (r?.code === "provider-blocked") {
    const pretty = prettyProvider(r.provider);
    setMsg(`This action uses ${pretty}, which isn't enabled. Turn it on in Settings - Connect TV Providers.`, false, true);
    openConfig?.();
    openProviderModal?.();
  } else {
    setMsg(r?.error || "Unable to open broadcast.", false, true);
  }
}

els.starters.addEventListener("click", handleRosterPlayerClick);
els.bench.addEventListener("click", handleRosterPlayerClick);

function applyScoreboardSnapshot(snapshot) {
  if (!snapshot) return;
  LAST_LIVE_STATE = snapshot.state || LAST_LIVE_STATE;
  if (!LAST_ROSTER || !snapshot.teams) return;

  const rosterRows = [
    ...(LAST_ROSTER.starters || []),
    ...(LAST_ROSTER.bench || [])
  ];

  const domRows = new Map(
    [...document.querySelectorAll(".player[data-row-key]")]
      .map(el => [String(el.dataset.rowKey || ""), el])
  );

  for (const p of rosterRows) {
    const board = snapshot.teams[p.pro];
    if (!board) continue;

    const isLive = board.state === "in";
    const isDst = p.pos === "D/ST" || p.slot === "D/ST";
    const possession = board.possAbbrev || "";

    p.game = board.game || p.game;
    p.isLive = isLive;
    p.isRedZone = !!(isLive && board.isRedZone && possession === p.pro);
    p.isOnField = !!(isLive && possession &&
      ((isDst && possession !== p.pro) || (!isDst && possession === p.pro)));

    const el = domRows.get(playerRowKey(p));
    if (!el) continue;

    el.dataset.live = p.isLive ? "1" : "0";
    el.classList.toggle("live", p.isLive);
    el.classList.toggle("rz", p.isRedZone);
    el.classList.toggle("on", p.isOnField);

    const sub = el.querySelector(".p-sub");
    if (sub) sub.textContent = [p.pro, p.game].filter(Boolean).join(" • ");
  }
  // Re-evaluate Dynamic Switching whenever live game state changes
  if (dynamicEnabled && LAST_ROSTER) {
    void evaluateDynamicSwitch();
  }
}

// fetches roster
async function loadRoster() {
  // Keep the last good roster visible while a refresh is in flight.
  if (!SELECTED) {
    els.starters.replaceChildren();
    els.bench.replaceChildren();
    return;
  }

  // ask background.js for roster
  const resp = await sendMessage({ type: "fetch-roster", leagueId: SELECTED.leagueId, teamId: SELECTED.teamId });
  if (!resp?.ok || !resp.roster) {
    setMsg(resp?.error || "Unable to fetch roster.", false, true);
    return;
  }

  // render rows
  const R = resp.roster;
  LAST_ROSTER = R;
  LAST_LIVE_STATE = resp.liveState || LAST_LIVE_STATE;
  // render starters + bench
  renderRosterRows(els.starters, R.starters, false);
  renderRosterRows(els.bench, R.bench, true);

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

  // If a refresh already found a target while Settings was open, show it now.
  if (dynamicEnabled && QUEUED_DYN) {
    const d = QUEUED_DYN;
    QUEUED_DYN = null;
    dynamicNeedsInitialEvaluation = false;
    showDynamicSwitchCountdown(d);
    return;
  }

  // Enabling Dynamic Switching is an intentional action. Evaluate immediately
  // after the user closes Settings rather than waiting for the next poll cycle.
  if (dynamicEnabled && dynamicNeedsInitialEvaluation) {
    dynamicNeedsInitialEvaluation = false;
    void evaluateDynamicSwitch();
  }
}
// adding click listeners to settings modal
els.btnSettings.addEventListener("click", openConfig);
els.btnCloseConfig.addEventListener("click", closeConfig);
els.configBackdrop.addEventListener("click", closeConfig);
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (providerUI.modal && !providerUI.modal.classList.contains("hidden")) {
    closeProviderModal();
    return;
  }
  if (els.dynModal && !els.dynModal.classList.contains("hidden")) {
    cancelPendingDynamic();
    return;
  }
  if (isConfigOpen()) closeConfig();
});

//connects to background.js to get the scoreboard and update it
const port = chrome.runtime.connect({ name: "fs-live" });
port.onMessage.addListener((msg) => {
  if (msg?.type === "scoreboard:update" && msg.snapshot) {
    applyScoreboardSnapshot(msg.snapshot);
  }
});
// updates dynamic viewing toggle
chrome.storage.sync.get({ FS_dynamicSwitch: false }, ({ FS_dynamicSwitch }) => {
  dynamicEnabled = !!FS_dynamicSwitch;

  if (els.toggleDynamic) {
    els.toggleDynamic.checked = dynamicEnabled;
  }

  updateDynamicStatusUI();

  if (dynamicEnabled && LAST_ROSTER) {
    void evaluateDynamicSwitch();
  }
});
configureFeedbackLink();

// captures toggle change on dynamic viewing and shows message
if (els.toggleDynamic){
  els.toggleDynamic.addEventListener("change", (e)=>{
    const on = !!e.target.checked;
    const wasOn = dynamicEnabled;
    saveDynamic(on);
    setMsg(on ? "Dynamic switching is on." : "Dynamic switching is off.", on, false);

    if (on && !wasOn) {
      // Wait until Settings closes so the countdown never competes with this panel.
      dynamicNeedsInitialEvaluation = true;
    } else if (!on) {
      dynamicNeedsInitialEvaluation = false;
      QUEUED_DYN = null;
      cancelPendingDynamic();
    }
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

async function evaluateDynamicSwitch() {
  if (!dynamicEnabled || !LAST_ROSTER) return;

  const best = pickBestPlayer(LAST_ROSTER);

  // The background may override this fantasy-player preference when exactly one
  // NFL game is live, so null is a valid proposal input.
  const resp = await sendMessage({
    type: "dynamic-propose",
    teamAbbrev: best?.pro || null
  });

  const details = resp?.details;

  // No eligible live target is a normal state (pregame, between slates, etc.).
  // Keep it quiet and let the next live refresh reevaluate.
  if (!details) return;

  if (details.allowed === false) {
    if (details.reason === "channel-route-unconfigured") {
      setMsg(`Auto-switch skipped: no direct route is configured for ${details.channelLabel || details.channel || "this broadcast"}.`, false, true);
      return;
    }
    const pretty = prettyProvider(details.provider);
    setMsg(`Auto-switch blocked: enable ${pretty} in Settings → TV providers.`, false, true);
    openConfig?.();
    openProviderModal?.();
    return;
  }

  // If we're already watching the destination, stay out of the user's way.
  if (details.alreadyOpen) {
    cancelPendingDynamic();
    return;
  }

  showDynamicSwitchCountdown(details);
}

const REFRESH_MIN_GAP = 10000;
let lastRefreshAt = 0;
let lastFullDataRefreshAt = 0;
let adaptivePollTimer = null;
let adaptivePollBusy = false;

const SCOREBOARD_POLL_MS = Object.freeze({
  in: 15000,
  pre: 60000,
  post: 180000
});

const FULL_DATA_REFRESH_MS = Object.freeze({
  in: 30000,
  pre: 60000,
  post: 180000
});

function cadenceFor(table, state = LAST_LIVE_STATE) {
  return table[state] || table.pre;
}

function scheduleAdaptivePoll(delayMs = null) {
  if (adaptivePollTimer) clearTimeout(adaptivePollTimer);
  adaptivePollTimer = null;
  if (!SELECTED) return;

  const delay = delayMs ?? cadenceFor(SCOREBOARD_POLL_MS);
  adaptivePollTimer = setTimeout(runAdaptivePoll, delay);
}

async function runAdaptivePoll() {
  if (!SELECTED) return;
  if (adaptivePollBusy) {
    scheduleAdaptivePoll();
    return;
  }

  adaptivePollBusy = true;
  try {
    // Fast path: NFL scoreboard only. This updates clock/possession/red-zone state
    // without re-fetching the entire fantasy roster every 15 seconds.
    const resp = await sendMessage({ type: "refresh-scoreboard" });
    if (resp?.ok && resp.snapshot) {
      applyScoreboardSnapshot(resp.snapshot);
    }

    // Slower path: refresh fantasy points, matchup score, projections, etc.
    const fullEvery = cadenceFor(FULL_DATA_REFRESH_MS);
    if ((Date.now() - lastFullDataRefreshAt) >= fullEvery) {
      await refreshRoster();
      lastFullDataRefreshAt = Date.now();
    }
  } catch (e) {
    console.warn("[FS/panel] adaptive poll failed", e);
  } finally {
    adaptivePollBusy = false;
    scheduleAdaptivePoll();
  }
}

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
    lastFullDataRefreshAt = Date.now();
    console.log("[FS/panel] refreshRoster → OK");

    if (dynamicEnabled) {
      await evaluateDynamicSwitch();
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
  // If settings is open, queue it and show after close.
  if (isConfigOpen()) { QUEUED_DYN = details; return; }

  const nextProvider = details?.provider || "youtubetv";
  const sameDestination = pendingDynTarget &&
    pendingDynTarget.channel === details?.channel &&
    pendingDynTarget.provider === nextProvider &&
    !els.dynModal.classList.contains("hidden");

  // A refresh can rediscover the same destination while the countdown is already
  // running. Keep the existing countdown instead of jumping it back to five.
  if (sameDestination) return;

  cancelPendingDynamic();

  // pulls fields for mapping matchup with channel
  const { channel, channelLabel: resolvedChannelLabel, teamAbbrev, clock, period, scoreHome, scoreAway, meIsHome, oppAbbrev, provider, singleLiveGame } = details;
  pendingDynTarget = { channel, teamAbbrev, provider: provider || "youtubetv" };

  const channelLabel = resolvedChannelLabel || (channel || "unknown").toUpperCase();
  const providerLabel = pendingDynTarget.provider ? `${prettyProvider(pendingDynTarget.provider)} (${channelLabel})` : channelLabel;

  els.dynBroadcast.textContent = providerLabel;
  if (els.dynReason) els.dynReason.textContent = singleLiveGame ? "Only game live" : "Auto switch";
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
    const pretty = prettyProvider(r?.provider || pendingDynTarget.provider);
    const channel = r?.channelLabel || (r?.channel ? String(r.channel).toUpperCase() : "");
    const destination = channel ? `${pretty} (${channel})` : pretty;
    setMsg(r?.ok ? `Opening ${destination}.` : (r?.error || "Unable to open broadcast."), !!r?.ok, !r?.ok);
    cancelPendingDynamic();
  }, 5000);
}


// on click, cancel pending tv switch and turn off dynamic viewing setting
els.btnDynCancel.addEventListener("click", () => {
  cancelPendingDynamic();
  dynamicNeedsInitialEvaluation = false;
  QUEUED_DYN = null;
  saveDynamic(false);
  if (els.toggleDynamic) els.toggleDynamic.checked = false;
    setMsg("Dynamic switching is off.");
});
// cancel pending switch
els.btnCloseDyn.addEventListener("click", () => {
  cancelPendingDynamic();
  setMsg("Skipped this switch. Dynamic switching stays on.");
});
// open channel dynamically
els.btnDynSwitchNow.addEventListener("click", async ()=>{
  if (!pendingDynTarget) return;
  const r = await sendMessage({ type: "watch-player-game", teamAbbrev: pendingDynTarget.teamAbbrev });
  const pretty = prettyProvider(r?.provider || pendingDynTarget.provider);
  setMsg(r?.ok ? `Opening ${pretty}.` : (r?.error || "Unable to open broadcast."), !!r?.ok, !r?.ok);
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