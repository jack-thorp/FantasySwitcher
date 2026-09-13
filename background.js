// ================= Provider and Broadcast Routing =================
const ESPN_FANTASY_URL = "https://www.espn.com/fantasy/";
const YTTV_BASE = "https://tv.youtube.com/watch/";
const YTTV_LIVE_URL = "https://tv.youtube.com/live";
const PRIME_TNF_URL = "https://www.primevideo.com/collection/tnf";
const DIRECTV_BASE = "https://streamtv.directv.com/";
const DIRECTV_GUIDE_URL = `${DIRECTV_BASE}watch/guide`;

// YouTube TV direct-watch IDs
const YTTV_CHANNEL_IDS = Object.freeze({
  espn: "MrXg0chrojg",
  cbs:  "DHK5IG9kFYw",
  nbc:  "ELKAWW1vMkA",
  abc:  "CRe6IX9kvnM",
  fox:  "3x-y5uGHcVU",
  nfln: "NlWJjcysg3k",
  espn2: "nCUTMe0icck",
  espnu: "LwYqqxn4jOM",
  fs1: "TYWJsmNl7WE",
  fs2: "WwjGTv-sLTI",
  cbssn: "u3pb287DnQg"
});

const BROADCAST_LABELS = Object.freeze({
  abc: "ABC",
  cbs: "CBS",
  cbssn: "CBS Sports Network",
  espn: "ESPN",
  espn2: "ESPN2",
  espnu: "ESPNU",
  espnplus: "ESPN+",
  espndeportes: "ESPN Deportes",
  fox: "FOX",
  foxsports: "FOX Sports",
  foxdeportes: "FOX Deportes",
  fs1: "FS1",
  fs2: "FS2",
  nbc: "NBC",
  nfln: "NFL Network",
  nflredzone: "NFL RedZone",
  nflplus: "NFL+",
  peacock: "Peacock",
  paramountplus: "Paramount+",
  prime: "Prime Video",
  netflix: "Netflix",
  tnt: "TNT",
  trutv: "truTV",
  unknown: "Unknown"
});

const ESPN_WEEKLY_BROADCAST_STORAGE_KEY = "FS_espnWeeklyBroadcastCatalog";
let LAST_BROADCAST_CATALOG_SIGNATURE = "";

// Use the current year for June and later, otherwise use the previous year.
function getFantasyYear() {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  return currentMonth >= 5 ? currentYear : currentYear - 1;
}

const YEAR = getFantasyYear();

// ESPN pro-team lookup populated at runtime.
let FANTASY_ID_TO_ABBR = null;

// One canonical NFL abbreviation layer for every ESPN payload/source.
const NFL_TEAM_ALIASES = Object.freeze({
  WAS: "WSH",
  STL: "LAR",
  LA:  "LAR",
  SD:  "LAC",
  ARZ: "ARI",
  JAC: "JAX",
  OAK: "LV"
});

function normalizeTeamAbbrev(value) {
  if (!value) return "";

  // ESPN is inconsistent here: some payloads provide a string, others a team object.
  const raw = (typeof value === "object")
    ? (value.abbreviation || value.abbrev || "")
    : value;

  const up = String(raw || "").trim().toUpperCase();
  return NFL_TEAM_ALIASES[up] || up;
}

// Normalize ESPN's display text without collapsing specific networks into parent brands.
function normalizeBroadcast(rawBroadcast) {
  const s = String(rawBroadcast || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return "unknown";

  // NFL products — specific first.
  if (s.includes("nfl redzone") || s.includes("nfl red zone") || s === "redzone") return "nflredzone";
  if (s.includes("nfl+") || s.includes("nfl plus")) return "nflplus";
  if (s.includes("nfl network") || s.includes("nfln") || s.includes("nfl net")) return "nfln";

  // ESPN family — specific first.
  if (s.includes("espn deportes")) return "espndeportes";
  if (s.includes("espn+") || s.includes("espn plus")) return "espnplus";
  if (s.includes("espnu")) return "espnu";
  if (s.includes("espn2")) return "espn2";
  if (/\bespn\b/.test(s)) return "espn";

  // FOX family — specific first.
  if (s.includes("fox deportes")) return "foxdeportes";
  if (/\bfs2\b/.test(s) || s.includes("fox sports 2")) return "fs2";
  if (/\bfs1\b/.test(s) || s.includes("fox sports 1")) return "fs1";
  if (s === "fox sports" || s.includes("fox sports network")) return "foxsports";
  if (/\bfox\b/.test(s)) return "fox";

  // CBS family.
  if (s.includes("cbs sports network") || /\bcbssn\b/.test(s)) return "cbssn";
  if (/\bcbs\b/.test(s)) return "cbs";

  // Other national/streaming destinations.
  if (s.includes("prime video") || /\bamazon\b/.test(s) || s === "prime") return "prime";
  if (s.includes("paramount+") || s.includes("paramount plus")) return "paramountplus";
  if (/\bpeacock\b/.test(s)) return "peacock";
  if (/\bnetflix\b/.test(s)) return "netflix";
  if (/\btrutv\b/.test(s) || s.includes("tru tv")) return "trutv";
  if (/\btnt\b/.test(s)) return "tnt";
  if (/\babc\b/.test(s)) return "abc";
  if (/\bnbc\b/.test(s)) return "nbc";

  return s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "unknown";
}

function broadcastLabelForKey(key, rawName = "") {
  return BROADCAST_LABELS[key] || String(rawName || key || "Unknown").trim() || "Unknown";
}

function splitBroadcastNames(rawName) {
  if (Array.isArray(rawName)) return rawName.flatMap(splitBroadcastNames);
  if (rawName && typeof rawName === "object") {
    return splitBroadcastNames(rawName.shortName || rawName.name || rawName.displayName || "");
  }
  return String(rawName || "")
    .split(/\s*(?:\/|\||;|,|\s+&\s+|\s+\+\s+)\s*/i)
    .map(v => v.trim())
    .filter(Boolean);
}

// Pull every broadcast ESPN exposes for the game. A game can be simulcast on ABC/ESPN,
// ESPN+/local television, etc., so we retain all unique exact network keys.
function extractBroadcastOptions(comp) {
  const optionsByKey = new Map();

  const add = (rawName, metadata = {}) => {
    for (const name of splitBroadcastNames(rawName)) {
      const key = normalizeBroadcast(name);
      if (!key || key === "unknown") continue;

      const incoming = {
        key,
        label: broadcastLabelForKey(key, name),
        rawName: name,
        market: String(metadata.market || ""),
        region: String(metadata.region || ""),
        language: String(metadata.language || ""),
        source: String(metadata.source || "espn")
      };

      const existing = optionsByKey.get(key);
      if (!existing) {
        optionsByKey.set(key, incoming);
      } else {
        if (!existing.market && incoming.market) existing.market = incoming.market;
        if (!existing.region && incoming.region) existing.region = incoming.region;
        if (!existing.language && incoming.language) existing.language = incoming.language;
      }
    }
  };

  add(comp?.broadcast, { source: "competition.broadcast" });

  for (const broadcast of (comp?.broadcasts || [])) {
    for (const name of (broadcast?.names || [])) {
      add(name, {
        market: broadcast?.market || "",
        source: "competition.broadcasts"
      });
    }
  }

  for (const broadcast of (comp?.geoBroadcasts || [])) {
    add(broadcast?.media?.shortName || broadcast?.media?.name, {
      market: broadcast?.market?.type || broadcast?.market || "",
      region: broadcast?.region || "",
      language: broadcast?.lang || broadcast?.language || "",
      source: "competition.geoBroadcasts"
    });
  }

  return [...optionsByKey.values()];
}

function broadcastOptionsForBoard(board) {
  if (Array.isArray(board?.broadcastOptions) && board.broadcastOptions.length) {
    return board.broadcastOptions;
  }
  const key = board?.broadcastKey || normalizeBroadcast(board?.broadcast);
  return [{
    key: key || "unknown",
    label: broadcastLabelForKey(key, board?.broadcast),
    rawName: board?.broadcast || "",
    market: "",
    region: "",
    language: "",
    source: "fallback"
  }];
}

// Provider selection remains universal: the same ESPN week catalog can route to
// YouTube TV, DIRECTV Stream, Prime Video, or future adapters.
async function getSelectedProviders() {
  const { FS_providers = [] } = await chrome.storage.sync.get({ FS_providers: [] });
  const enabled = new Set(["youtubetv", "primevideo"]);
  return Array.isArray(FS_providers) ? FS_providers.filter(id => enabled.has(id)) : [];
}

// DIRECTV Stream remains a future adapter; do not route to it or request its host access in v1.2.0.
const DEFAULT_PROVIDER_PRIORITY = ["youtubetv", "primevideo"];
const RECOMMENDED_PROVIDER_PRIORITY = ["youtubetv", "primevideo"];
const PROVIDER_KEY_SUPPORT = {
  youtubetv: new Set([
    "abc", "cbs", "cbssn", "fox", "nbc", "espn", "espn2", "espnu",
    "espndeportes", "fs1", "fs2", "nfln", "nflredzone", "unknown"
  ]),
  directvstream: new Set([
    "abc", "cbs", "cbssn", "fox", "nbc", "espn", "espn2", "espnu",
    "espndeportes", "fs1", "fs2", "nfln", "unknown"
  ]),
  primevideo: new Set(["prime"])
};

function providerSupports(providerId, key) {
  const normalized = (key || "unknown").toLowerCase() || "unknown";
  const supported = PROVIDER_KEY_SUPPORT[providerId];
  if (!supported) return false;
  if (supported.has("*")) return true;
  return supported.has(normalized);
}

function providerForBroadcastOptions(options, providerList) {
  const candidates = Array.isArray(providerList) && providerList.length
    ? providerList
    : DEFAULT_PROVIDER_PRIORITY;
  const broadcasts = Array.isArray(options) && options.length
    ? options
    : [{ key: "unknown", label: "Unknown" }];

  for (const providerId of candidates) {
    const option = broadcasts.find(item => providerSupports(providerId, item?.key));
    if (option) return { providerId, option };
  }
  return null;
}

function resolveDirectvUrl(key) {
  return DIRECTV_GUIDE_URL;
}




  // holds draft info -> currently using w/ prioritization
const DRAFT_CACHE = new Map();
  // how long to hold draft info (wanted to build this logic in now for later use)
const DRAFT_TTL_MS = 6 * 60 * 60 * 1000; 

// looks at draft cache and if the league is less than 6 hr. old, returns draft results. else, hits the espn payload
async function getDraftJson(leagueId) {
  const hit = DRAFT_CACHE.get(leagueId);
  if (hit && (Date.now() - hit.t) < DRAFT_TTL_MS) return hit.json;
  const json = await fetchJson(buildDraftUrl(leagueId));
  DRAFT_CACHE.set(leagueId, { json, t: Date.now() });
  return json;
}

// populates the variable that holds ESPN numeric pro-team IDs and abbreviations
async function ensureFantasyMaps(year = YEAR) {
  if (FANTASY_ID_TO_ABBR) return;

  // Two endpoints: some accounts get HTML on the first; the second is very reliable.
  const primary   = `https://fantasy.espn.com/apis/v3/games/ffl/seasons/${year}?view=proTeamSchedules`;
  const fallback1 = `https://fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leaguedefaults/1?view=proTeamSchedules`;

  for (const url of [primary, fallback1]) {
    try {
      const data = await fetchJson(url);
      const abbr = {};

      for (const t of (data?.settings?.proTeams || [])) {
        if (t?.id == null) continue;
        const normalized = normalizeTeamAbbrev(t.abbreviation);
        if (normalized) abbr[t.id] = normalized;
      }

      if (Object.keys(abbr).length) {
        FANTASY_ID_TO_ABBR = abbr;
        console.log("[SidelineCast] fantasy maps loaded", { count: Object.keys(abbr).length, from: url });
        return;
      }
    } catch (e) {
      console.warn("[SidelineCast] fantasy map fetch failed on", url, e?.message || e);
    }
  }

  console.warn("[SidelineCast] ensureFantasyMaps: using fallback tables (could not load live maps)");
}

// Live scoreboard cache. One ESPN week request populates every game and every broadcast.
let SCOREBOARD_CACHE = {
  week: null,
  map: new Map(),
  events: new Map(),
  fetchedAt: 0,
  state: "pre"
};
let LIVE_PORTS = new Set();

async function getYttvChannelOverrides() {
  const { FS_channelOverrides = {} } = await chrome.storage.sync.get({ FS_channelOverrides: {} });
  return FS_channelOverrides && typeof FS_channelOverrides === "object"
    ? FS_channelOverrides
    : {};
}

async function resolveChannelId(key, overrides = null) {
  const normalized = normalizeBroadcast(key);
  const channelOverrides = overrides || await getYttvChannelOverrides();
  return channelOverrides?.[normalized] || YTTV_CHANNEL_IDS[normalized] || null;
}

// Prefer the requested ESPN option, then any ESPN-listed simulcast that has a direct route.
async function resolveYttvDestination(board, preferredKey = null) {
  const options = broadcastOptionsForBoard(board);
  const orderedKeys = [];
  const pushKey = (key) => {
    const normalized = normalizeBroadcast(key);
    if (normalized && !orderedKeys.includes(normalized)) orderedKeys.push(normalized);
  };

  pushKey(preferredKey);
  for (const option of options) pushKey(option?.key);

  const overrides = await getYttvChannelOverrides();
  for (const key of orderedKeys) {
    const id = await resolveChannelId(key, overrides);
    if (!id) continue;
    const option = options.find(item => item.key === key);
    return {
      configured: true,
      id,
      key,
      label: option?.label || broadcastLabelForKey(key),
      url: YTTV_BASE + id
    };
  }

  const fallbackKey = orderedKeys[0] || "unknown";
  const fallbackOption = options.find(item => item.key === fallbackKey);
  return {
    configured: false,
    id: null,
    key: fallbackKey,
    label: fallbackOption?.label || broadcastLabelForKey(fallbackKey),
    url: YTTV_LIVE_URL
  };
}

function scoreboardIsFresh(maxAgeMs = 15000) {
  return (Date.now() - SCOREBOARD_CACHE.fetchedAt) < maxAgeMs;
}

function scoreboardRefreshTargetMs(state) {
  if (state === "in") return 15000;
  if (state === "post") return 180000;
  return 60000;
}

function buildScoreboardSnapshot() {
  const teams = {};

  for (const [rawAbbrev, board] of SCOREBOARD_CACHE.map.entries()) {
    const teamAbbrev = normalizeTeamAbbrev(rawAbbrev);
    if (!teamAbbrev || teams[teamAbbrev]) continue;

    teams[teamAbbrev] = {
      state: board.state || "pre",
      game: shortGameBlurbFromScoreboard(teamAbbrev, SCOREBOARD_CACHE.map),
      oppAbbrev: board.oppAbbrev || "",
      selfIsHome: !!board.selfIsHome,
      possAbbrev: normalizeTeamAbbrev(board.possAbbrev),
      isRedZone: !!board.isRedZone,
      eventId: board.eventId || null
    };
  }

  return {
    week: SCOREBOARD_CACHE.week,
    state: SCOREBOARD_CACHE.state,
    fetchedAt: SCOREBOARD_CACHE.fetchedAt,
    teams
  };
}

async function persistWeeklyBroadcastCatalog(week, eventMap) {
  try {
    const events = [...eventMap.values()]
      .map(event => ({
        eventId: event.eventId,
        competitionId: event.competitionId,
        season: YEAR,
        week,
        whenDate: event.whenDate,
        homeAbbrev: event.homeAbbrev,
        awayAbbrev: event.awayAbbrev,
        homeName: event.homeName,
        awayName: event.awayName,
        broadcastKey: event.broadcastKey,
        broadcastLabel: event.broadcastLabel,
        broadcastOptions: event.broadcastOptions
      }))
      .sort((a, b) => String(a.eventId).localeCompare(String(b.eventId)));

    const signature = JSON.stringify(events);
    if (signature === LAST_BROADCAST_CATALOG_SIGNATURE) return;
    LAST_BROADCAST_CATALOG_SIGNATURE = signature;

    await chrome.storage.local.set({
      [ESPN_WEEKLY_BROADCAST_STORAGE_KEY]: {
        season: YEAR,
        week,
        fetchedAt: Date.now(),
        source: "espn-scoreboard-week",
        events
      }
    });
  } catch (error) {
    console.warn("[SidelineCast] unable to persist ESPN weekly broadcast catalog", error?.message || error);
  }
}

// Pull the complete ESPN week once per refresh. The response drives scores, possession,
// red-zone state, and exact broadcast routing for all games represented on the roster.
async function refreshScoreboardCache(fflWeek, { broadcast = true } = {}) {
  const started = Date.now();
  console.log("[SidelineCast] refreshScoreboardCache → START", { week: fflWeek });
  try {
    const weekData = await fetchNflScoreboardWeek(fflWeek);
    const boardMap = weekData.teamMap;
    const states = new Set([...boardMap.values()].map(v => v.state || "pre"));
    const state = states.has("in") ? "in" : (states.has("pre") ? "pre" : "post");

    SCOREBOARD_CACHE = {
      week: fflWeek,
      map: boardMap,
      events: weekData.eventMap,
      fetchedAt: Date.now(),
      state
    };

    await persistWeeklyBroadcastCatalog(fflWeek, weekData.eventMap);

    console.log("[SidelineCast] refreshScoreboardCache - OK", {
      week: fflWeek,
      teams: boardMap.size,
      events: weekData.eventMap.size,
      state,
      ms: Date.now() - started
    });

    if (broadcast) {
      for (const port of LIVE_PORTS) {
        try {
          port.postMessage({
            type: "scoreboard:update",
            snapshot: buildScoreboardSnapshot()
          });
        } catch {}
      }
    }
  } catch (e) {
    console.warn("[SidelineCast] refreshScoreboardCache - FAIL", {
      week: fflWeek,
      ms: Date.now() - started,
      error: e?.message || e
    });
  }
}

// creating "heartbeat" to check to see if scoreboard needs to be updated
chrome.alarms.create("fs-heartbeat", { periodInMinutes: 0.5 }); // ~30s

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== "fs-heartbeat") return;
  const wk = SCOREBOARD_CACHE.week;
  if (!wk) { console.log("[SidelineCast] heartbeat: no week yet, idle"); return; }

  const ageMs = Date.now() - SCOREBOARD_CACHE.fetchedAt;
  const targetMs = scoreboardRefreshTargetMs(SCOREBOARD_CACHE.state);
  console.log("[SidelineCast] heartbeat", { state: SCOREBOARD_CACHE.state, ageMs, targetMs });

  if (ageMs >= targetMs) await refreshScoreboardCache(wk, { broadcast: true });
});

// helps support scoreboard updates when scoreboard is not active
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "fs-live") return;
  LIVE_PORTS.add(port);
  port.onDisconnect.addListener(() => LIVE_PORTS.delete(port));
});

// Open side panel on toolbar click
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});

// ================= ESPN Login Functionality =================
// supports refreshing sidepanel
function waitForComplete(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.get(tabId, (t) => {
      if (t && t.status === "complete") { setTimeout(resolve, 120); return; }
      const handler = (id, info) => {
        if (id === tabId && info.status === "complete") {
          chrome.tabs.onUpdated.removeListener(handler);
          setTimeout(resolve, 120);
        }
      };
      chrome.tabs.onUpdated.addListener(handler);
    });
  });
}

// searches for ESPN Chrome Cookie to "auto-login"
async function getCookie(name) {
  const urls = ["https://www.espn.com/","https://espn.com/","https://fantasy.espn.com/"];
  for (const url of urls) {
    try {
      const c = await chrome.cookies.get({ url, name });
      if (c?.value) return c.value;
    } catch (_) {}
  }
  return null;
}

// gets SWID and espn_s2 values from cookie to do authentication for API calls
async function readSwidAndS2Once() {
  // these are the two cookies needed for ESPN API calls
  const [swid, s2] = await Promise.all([getCookie("SWID"), getCookie("espn_s2")]);
  return { swid: swid || null, s2: s2 || null };
}

//building endpoint to capture league info
function fanApiUrlFromSwid(swid) {
  // creating URL for getting espn league info
  const enc = encodeURIComponent(swid);
  const q = new URLSearchParams({
    displayHiddenPrefs: "true",
    context: "fantasy",
    useCookieAuth: "true",
    source: "fantasyapp-ios",
    featureFlags: "challengeEntries"
  }).toString();
  return `https://fan.api.espn.com/apis/v2/fans/${enc}?${q}`;
}

// fallback for espn pro teams id (used for team matching)
const PROTEAMID_TO_ABBR = {
  1:"ATL", 2:"BUF", 3:"CHI", 4:"CIN", 5:"CLE", 6:"DAL", 7:"DEN", 8:"DET", 9:"GB", 10:"TEN",
  11:"IND", 12:"KC", 13:"OAK", 14:"LAR", 15:"MIA", 16:"MIN", 17:"NE", 18:"NO", 19:"NYG", 20:"NYJ",
  21:"PHI", 22:"ARI", 23:"PIT", 24:"SD", 25:"SF", 26:"SEA", 27:"TB", 28:"WSH", 29:"CAR", 30:"JAX",
  33:"BAL", 34:"HOU", 35:"LAC", 36:"LV"
};

// links the player and teamID to team abbreviation
function proAbbrevForPlayer(p) {
  const rawStr =
    p?.proTeam?.abbreviation ||
    p?.proTeamAbbrev ||
    (typeof p?.proTeam === "string" ? p.proTeam : "");
  const rawId = p?.proTeamId ?? p?.proTeam?.id;

  if (rawStr) {
    const ab = normalizeTeamAbbrev(rawStr);
    console.log("[SidelineCast/proAbbrevForPlayer] STRING", { name: p?.fullName, rawStr, normalized: ab, rawId });
    return ab;
  }
  if (rawId != null) {
    const mapped = (FANTASY_ID_TO_ABBR && FANTASY_ID_TO_ABBR[rawId]) || PROTEAMID_TO_ABBR[rawId];
    const ab = normalizeTeamAbbrev(mapped);
    console.log("[SidelineCast/proAbbrevForPlayer] ID", { name: p?.fullName, rawId, mapped, normalized: ab });
    return ab || "";
  }
  console.warn("[SidelineCast/proAbbrevForPlayer] FALLBACK", { name: p?.fullName, rawStr, rawId });
  return "";
}

// function to performs ESPN API requests
async function fetchJson(url, { timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await fetch(url, {
      headers: {
        Accept: "application/json, text/plain, */*"
      },
      credentials: "include",
      signal: controller.signal
    });

    const ct = resp.headers.get("content-type") || "";
    const text = await resp.text();

    if (!resp.ok) {
      throw new Error(`ESPN request failed (${resp.status})`);
    }

    if (!ct.includes("application/json")) {
      throw new Error(
        `Expected JSON from ESPN (${resp.status}), received ${ct || "unknown content type"}`
      );
    }

    try {
      return JSON.parse(text);
    } catch {
      throw new Error("ESPN returned invalid JSON");
    }
  } finally {
    clearTimeout(timer);
  }
}

// builds the league API url from swid (captured in cookie)
async function fetchFanProfile(swid) {
  return fetchJson(fanApiUrlFromSwid(swid));
}

// -------- NFL scoreboard (for opponent/when/live score/possession) --------
async function fetchNflScoreboardWeek(week) {
  const url = week
    ? `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=${encodeURIComponent(week)}`
    : "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard";

  const data = await fetchJson(url);
  const teamMap = new Map();
  const eventMap = new Map();

  for (const ev of (data.events || [])) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;

    const [a, b] = comp.competitors || [];
    if (!a || !b) continue;

    const home = a.homeAway === "home" ? a : b;
    const away = a.homeAway === "home" ? b : a;

    const homeAb = normalizeTeamAbbrev(home.team?.abbreviation);
    const awayAb = normalizeTeamAbbrev(away.team?.abbreviation);
    if (!homeAb || !awayAb) continue;

    const statusType = comp.status?.type || {};
    const state = statusType.state || "pre";
    const broadcastOptions = extractBroadcastOptions(comp);
    const primaryBroadcast = broadcastOptions[0] || {
      key: "unknown",
      label: "Unknown",
      rawName: "",
      market: "",
      region: "",
      language: "",
      source: "none"
    };

    const base = {
      eventId: String(ev.id || comp.id || `${awayAb}-${homeAb}-${comp.date || ""}`),
      competitionId: String(comp.id || ""),
      state,
      whenDate: comp.date || ev.date || null,
      homeAbbrev: homeAb,
      awayAbbrev: awayAb,
      homeName: home.team?.displayName || home.team?.shortDisplayName || homeAb,
      awayName: away.team?.displayName || away.team?.shortDisplayName || awayAb,
      scoreHome: Number(home.score || 0),
      scoreAway: Number(away.score || 0),
      period: Number(comp.status?.period || 0),
      clock: comp.status?.displayClock || "",
      possAbbrev: comp.situation?.possession
        ? normalizeTeamAbbrev((comp.competitors.find(c => c.team?.id == comp.situation.possession)?.team?.abbreviation) || "")
        : "",
      isRedZone: !!comp.situation?.isRedZone,
      broadcast: primaryBroadcast.rawName.toLowerCase(),
      broadcastKey: primaryBroadcast.key,
      broadcastLabel: primaryBroadcast.label,
      broadcastOptions,
      broadcastKeys: broadcastOptions.map(item => item.key)
    };

    eventMap.set(base.eventId, base);
    teamMap.set(homeAb, { ...base, oppAbbrev: awayAb, selfIsHome: true });
    teamMap.set(awayAb, { ...base, oppAbbrev: homeAb, selfIsHome: false });

    for (const [alias, canon] of Object.entries(NFL_TEAM_ALIASES)) {
      if (canon === homeAb) teamMap.set(alias, teamMap.get(homeAb));
      if (canon === awayAb) teamMap.set(alias, teamMap.get(awayAb));
    }
  }

  return { teamMap, eventMap, raw: data };
}

// decodes roster items
function attachMatchups(players, boardMap) {
  for (const p of players) {
    const ab = normalizeTeamAbbrev(p.proTeamAbbrev || p.proTeam);
    const m = boardMap.get(ab);
    if (m) {
      const vs = m.selfIsHome ? `vs ${m.oppAbbrev}` : `@ ${m.oppAbbrev}`;
      const when = m.whenDate ? formatKick(m.whenDate) : '';
      p.game = `${ab} ${vs} • ${when}`.trim();
    } else {
      p.game = 'Bye';
    }
  }
}
// returns list of team metadata (id, name, logo, urls to team info, etc.)
function extractActiveTeamsForSeason(profileJson) {
  const prefs = profileJson?.preferences || [];
  const teams = [];
  for (const p of prefs) {
    const entry = p?.metaData?.entry;
    const em = entry?.entryMetadata || {};
    if (entry?.gameId !== 1) continue;
    if (entry?.seasonId !== YEAR) continue;
    if (em?.active !== true) continue;

    const g = (entry?.groups || [])[0] || {};
    const logo = entry?.logoUrl || entry?.logoURL || "";
    teams.push({
      leagueId: String(g.groupId ?? ""),
      leagueName: String(g.groupName ?? p?.type?.name ?? "League"),
      teamId: entry?.entryId,
      teamName: em?.teamName || "My Team",
      teamAbbrev: em?.teamAbbrev || "",
      logoUrl: logo,
      teamUrl: entry?.entryURL || "",
      leagueUrl: g?.href || "",
      fantasyCast: em?.fantasyCastHref || "",
      scoreboardFeedURL: entry?.scoreboardFeedURL || ""
    });
  }
  const seen = new Set();
  return teams.filter(t => {
    const k = `${t.leagueId}:${t.teamId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// -------- Scoreboard (matchup) --------
// builds ESPN API endpoint for your league matchup this week
function buildScoreboardUrl({ leagueId, teamId }) {
  const base = `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${YEAR}/segments/0/leagues/${leagueId}`;
  const filter = encodeURIComponent(JSON.stringify({
    schedule: {
      filterTeamIds: { value: [Number(teamId)] },
      filterCurrentMatchupPeriod: { value: true }
    }
  }));
  return `${base}?view=mScoreboard&view=mTeam&filter=${filter}&peek=true`;
}
// takes league matchup info and grabs users current game
function extractMatchup(leagueJson, myTeamId) {
  const teamsById = {};
  for (const t of (leagueJson?.teams || [])) teamsById[t.id] = t;

  const schedule = leagueJson?.schedule || [];
  let myGame = null;
  for (const g of schedule) {
    const hId = g?.home?.teamId;
    const aId = g?.away?.teamId;
    if (hId === myTeamId || aId === myTeamId) { myGame = g; break; }
  }
  if (!myGame) return null;

  const home = myGame.home || {};
  const away = myGame.away || {};
  const meIsHome = home.teamId === myTeamId;
  const meSide = meIsHome ? home : away;
  const oppSide = meIsHome ? away : home;

  function teamName(t) {
    const obj = teamsById[t?.teamId] || {};
    return obj.name || [obj.location, obj.nickname].filter(Boolean).join(" ") 
           || `Team ${t?.teamId ?? ""}`;
  }
  
  function abbrevFor(t) {
    const obj = teamsById[t?.teamId] || {};
    return obj.abbrev || "";
  }
  function scoreFor(side) {
    const live = side.totalPointsLive ?? side.totalPoints ?? side.adjustment ?? 0;
    const proj = side.totalProjectedPointsLive ?? side.totalProjectedPoints ?? null;
    return { live: Number(live) || 0, proj: proj != null ? Number(proj) : null };
  }

  function logoFor(t) {
    const obj = teamsById[t?.teamId] || {};
    return obj.logo || obj.logoUrl || ""; // ESPN provides `logo` :)
  }

  const myScore = scoreFor(meSide);
  const oppScore = scoreFor(oppSide);
  const period = leagueJson?.status?.currentMatchupPeriod ?? myGame.matchupPeriodId ?? null;

  return {
    matchupPeriodId: period,
    my:  {
      teamId: meSide.teamId,
      name: teamName(meSide),
      abbrev: abbrevFor(meSide),
      score: myScore.live,
      proj:  myScore.proj,
      logo:  logoFor(meSide)
    },
    opp: {
      teamId: oppSide.teamId,
      name: teamName(oppSide),
      abbrev: abbrevFor(oppSide),
      score: oppScore.live,
      proj:  oppScore.proj,
      logo:  logoFor(oppSide)
    }
  };
}

// -------- Roster (starters/bench) --------
// had to hardcode in lineup slots in the order we want
const DESIRED_ORDER = [0, 2, 2, 4, 4, 6, 23, 16, 17]; // QB,RB,RB,WR,WR,TE,FLEX,D/ST,K

// generate ESPN endpoints for the league to pull roster and draft details
function buildRosterUrl(leagueId) {
  return `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${YEAR}/segments/0/leagues/${leagueId}?view=mRoster&view=mTeam&view=mMatchup&peek=true`;
}
function buildDraftUrl(leagueId) {
  return `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${YEAR}/segments/0/leagues/${leagueId}?view=mDraftDetail&peek=true`;
}
// converts ESPN's numeric position IDs to labels for visability
function posFromId(id) {
  return ({ 0:"QB", 2:"RB", 4:"WR", 6:"TE", 16:"D/ST", 17:"K", 23:"FLEX" }[id]) || "BN";
}
// go and grab imageURL for player
function headshotForPlayer(p) {
  if (p?.defaultPositionId === 16) {
    const id = p?.proTeamId ?? p?.proTeam?.id;

    // ESPN team logo endpoint accepts the numeric pro team ID directly
    if (id != null) {
      return `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/${id}.png`;
    }

    // Fallback to abbreviation if we somehow don't have the ID
    const abbr =
      p?.proTeam?.abbreviation || p?.proTeamAbbrev || "";

    if (abbr) {
      return `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/${abbr.toLowerCase()}.png`;
    }

    return "https://a.espncdn.com/combiner/i?img=/games/lm-static/ffl/images/nomug.png";
  }

  const pid = p?.id;

  if (pid) {
    return `https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${pid}.png`;
  }

  return "https://a.espncdn.com/combiner/i?img=/games/lm-static/ffl/images/nomug.png";
}

// converts scoreboard for team matchup under players name (both pre-game, during/live, and final/post-game)
function shortGameBlurbFromScoreboard(teamAbbrevRaw, boardMap) {
  if (!teamAbbrevRaw || !boardMap || typeof boardMap.get !== "function") return "";

  const teamAbbrev = normalizeTeamAbbrev(teamAbbrevRaw);
  let b = boardMap.get(teamAbbrev);

  // If we didn’t hit directly, try any alias that maps back to the same game
  if (!b) {
    // rare: if the roster carries the alias while we only indexed the canon
    const alt = Object.keys(NFL_TEAM_ALIASES).find(k => NFL_TEAM_ALIASES[k] === teamAbbrev);
    if (alt && boardMap.has(alt)) b = boardMap.get(alt);
  }

  if (!b) return "BYE";

  // build “vs / @” + opponent
  const meHome = !!b.selfIsHome;
  const opp = b.oppAbbrev || "";
  const vsAt = meHome ? "vs" : "@";

  // clock/status
  const state = (b.state || "").toLowerCase();
  if (state === "in") {
    // Live: “WSH @ GB • 5:04 Q3 27–18 (GB)”
    const per = b.period ? `Q${b.period}` : "";
    const scHome = Number.isFinite(b.scoreHome) ? b.scoreHome : 0;
    const scAway = Number.isFinite(b.scoreAway) ? b.scoreAway : 0;
    const scoreStr = meHome ? `${scHome}–${scAway}` : `${scAway}–${scHome}`;
    return `${vsAt} ${opp} • ${b.clock || ""} ${per} ${scoreStr}`.trim();
  }

  if (state === "post") {
    // Final: “… • Final 27–18”
    const scHome = Number.isFinite(b.scoreHome) ? b.scoreHome : 0;
    const scAway = Number.isFinite(b.scoreAway) ? b.scoreAway : 0;
    const scoreStr = meHome ? `${scHome}–${scAway}` : `${scAway}–${scHome}`;
    return `${vsAt} ${opp} • Final ${scoreStr}`.trim();
  }

  // Pre: show localized kickoff time
  if (b.whenDate) {
    try {
      const dt = new Date(b.whenDate);
      const day = dt.toLocaleDateString(undefined, { weekday: "short" });
      const time = dt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
      return `${vsAt} ${opp} • ${day} ${time}`;
    } catch {
      // fall through
    }
  }

  // If all else fails, still show opponent rather than “Bye”
  return `${vsAt} ${opp}`.trim();
}
// takes datetime and converts to user's "local" time
function formatKick(isoDate) {
  if (!isoDate) return "";
  const d = new Date(isoDate);
  const day = d.toLocaleDateString([], { weekday: "short" });
  let time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  time = time.replace(/\s?[AP]M$/i, ""); // compact
  return `${day} @ ${time}`;
}

// get current scores (show 0 if nothing found)
function pointsFromStats(player, sp) {
  const stats = player?.stats || [];
  let actual = stats.find(s => s.scoringPeriodId === sp && s.statSourceId === 0);
  let proj   = stats.find(s => s.scoringPeriodId === sp && s.statSourceId === 1);
  if (actual) return { actual: Number(actual.appliedTotal || actual.appliedStatTotal || 0), proj: proj ? Number(proj.appliedTotal || proj.appliedStatTotal || 0) : null };
  if (proj)   return { actual: null, proj: Number(proj.appliedTotal || proj.appliedStatTotal || 0) };
  return { actual: null, proj: null };
}

// builds the sidepanel
function extractRoster(leagueJson, draftJson, myTeamId, boardMap) {
  // gets current scoring period
  const sp = leagueJson?.status?.currentScoringPeriod ?? leagueJson?.scoringPeriodId ?? leagueJson?.status?.latestScoringPeriod ?? 1;

  // Build draft pick order index for my team
  const picks = draftJson?.draftDetail?.picks || [];
  const myPickIndex = new Map(); // playerId -> overallPick
  for (const p of picks) {
    if (p?.teamId === Number(myTeamId) && p?.playerId != null) {
      const overall = p.overallPickNumber ?? ((p.round - 1) * (draftJson?.settings?.teamCount || 12) + p.roundPickNumber);
      myPickIndex.set(p.playerId, overall || 9999);
    }
  }
  // turn each roster entry into a row
  const me = (leagueJson?.teams || []).find(t => t.id === Number(myTeamId));
  const entries = (me?.roster?.entries) || [];
  const rowsRaw = entries.map(e => {
    const p = e?.playerPoolEntry?.player || e?.player || {};
    const playerId = p?.id;
    const teamAbbrev = proAbbrevForPlayer(p);
    const gameBlurb  = shortGameBlurbFromScoreboard(teamAbbrev, boardMap);

    console.log("[SidelineCast/row]",
      {
        name: p?.fullName,
        teamAbbrev,
        game: gameBlurb,
        raw: {
          proTeamId: p?.proTeamId ?? p?.proTeam?.id,
          proTeamAbbrev: p?.proTeam?.abbreviation || p?.proTeamAbbrev || p?.proTeam
        },
        board: {
          has: boardMap?.has?.(teamAbbrev),
          entry: boardMap?.get?.(teamAbbrev)
            ? { opp: boardMap.get(teamAbbrev).oppAbbrev, state: boardMap.get(teamAbbrev).state }
            : null
        },
        gameBlurb
      });

    const b = boardMap.get(teamAbbrev);
    const isLive = !!(b && b.state === "in");
    const isRZ = !!(b && b.state === "in" && b.isRedZone && b.possAbbrev === teamAbbrev);

    const isDst = (e?.lineupSlotId === 16);
    const isOnField =
      !!(isLive && b?.possAbbrev &&
        ((isDst && b.possAbbrev !== teamAbbrev) ||
          (!isDst && b.possAbbrev === teamAbbrev)));

    // returns all the data for sidepanlel.js to put on screen
    return {
      slotId: e?.lineupSlotId,
      slot: posFromId(e?.lineupSlotId),
      pos: posFromId(p?.defaultPositionId),
      playerId,
      name: p?.fullName || [p?.firstName, p?.lastName].filter(Boolean).join(" ") || "Unknown",
      pro: teamAbbrev,     
      headshot: headshotForPlayer(p),
      game: shortGameBlurbFromScoreboard(teamAbbrev, boardMap),
      points: pointsFromStats(p, sp),
      draftOrder: myPickIndex.get(playerId) ?? 9999,
      isLive,
      isRedZone: isRZ,
      isOnField,
      eventId: b?.eventId || null,
      broadcastKey: b?.broadcastKey || "unknown",
      broadcastLabel: b?.broadcastLabel || "",
      broadcastOptions: Array.isArray(b?.broadcastOptions) ? b.broadcastOptions : []
    };
  });

  // Starters in the specified order
  const startersAll = rowsRaw.filter(r => DESIRED_ORDER.includes(r.slotId));
  const slotPriority = new Map(DESIRED_ORDER.map((id, i) => [id, i]));
  startersAll.sort((a,b)=>{
    const pa = slotPriority.get(a.slotId);
    const pb = slotPriority.get(b.slotId);
    if (pa !== pb) return pa - pb;
    return (a.draftOrder - b.draftOrder);
  });

  // Bench in draft order
  const bench = rowsRaw.filter(r => !DESIRED_ORDER.includes(r.slotId))
                       .sort((a,b)=>a.draftOrder - b.draftOrder);

  return { scoringPeriod: sp, starters: startersAll, bench };
}

// ======= Dynamic Switch Checker ===========
// checks to see if youtubeTV is already open
function urlHasYttvId(url, id) {
  if (!url || !id) return false;
  try {
    const u = new URL(url);
    // match /watch/<id> or query param v=<id>
    if (u.pathname.includes(`/watch/${id}`)) return true;
    if (u.searchParams.get("v") === id) return true;
    return false;
  } catch { return false; }
}
// see if we need to watch thur. nght football
function urlIsPrimeTNF(url) {
  return typeof url === "string" && url.startsWith(PRIME_TNF_URL);
}


// ================= Router =================
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      // connects to ESPN (or opens login page) and returns with teams
      if (msg.type === "connect-and-list-teams") {
        const navigateOnLogin = msg?.navigateOnLogin !== false;
        const { swid, s2 } = await readSwidAndS2Once();
        if (!swid || !s2) {
          if (navigateOnLogin) {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab?.id) {
              await chrome.tabs.update(tab.id, { url: ESPN_FANTASY_URL });
              await waitForComplete(tab.id);
            }
          }
          sendResponse({
            ok: false,
            needsLogin: true,
            error: navigateOnLogin
              ? "Navigated to ESPN to sign in. After login, click again."
              : "Sign in to ESPN to connect Sideline Cast."
          });
          return;
        }
        const fan = await fetchFanProfile(swid);
        const teams = extractActiveTeamsForSeason(fan);
        sendResponse({ ok: true, teams });
        return;
      }
      // Lightweight live-state refresh used by the open side panel.
      if (msg.type === "refresh-scoreboard") {
        const wk = SCOREBOARD_CACHE.week;
        if (!wk) {
          sendResponse({ ok: false, error: "No active fantasy week is loaded yet." });
          return;
        }

        const maxAgeMs = scoreboardRefreshTargetMs(SCOREBOARD_CACHE.state);
        if (!scoreboardIsFresh(maxAgeMs)) {
          await refreshScoreboardCache(wk, { broadcast: true });
        }

        sendResponse({ ok: true, snapshot: buildScoreboardSnapshot() });
        return;
      }

      // builds scoreboard
      if (msg.type === "fetch-matchup") {
        const { leagueId, teamId, scoreboardFeedURL } = msg;
        const url = scoreboardFeedURL && scoreboardFeedURL.startsWith("http")
          ? scoreboardFeedURL
          : buildScoreboardUrl({ leagueId, teamId });
        const leagueJson = await fetchJson(url);
        const matchup = extractMatchup(leagueJson, Number(teamId));
        sendResponse({ ok: true, matchup });
        return;
      }
      // gets league and draft details to build roster page
      if (msg.type === "fetch-roster") {
        try {
          const { leagueId, teamId } = msg;
      
          // 1) League → week (parallelize draft)
          const draftPromise = getDraftJson(leagueId);
          const leagueJson  = await fetchJson(buildRosterUrl(leagueId));
          // Prefer the highest scoring period so two-week playoff matchups advance weeks correctly
          const weekCandidates = [
            leagueJson?.status?.currentMatchupPeriod,
            leagueJson?.status?.currentScoringPeriod,
            leagueJson?.status?.latestScoringPeriod,
            leagueJson?.scoringPeriodId
          ].map(Number).filter(Number.isFinite);
          const fflWeek = weekCandidates.length ? Math.max(...weekCandidates) : 1;
      
          await ensureFantasyMaps(YEAR);
      
          // 2) Ensure scoreboard cache is set for the correct week
          if (SCOREBOARD_CACHE.week !== fflWeek) {
            SCOREBOARD_CACHE.week = fflWeek;
            SCOREBOARD_CACHE.map = new Map();
            SCOREBOARD_CACHE.events = new Map();
            SCOREBOARD_CACHE.fetchedAt = 0; // force refresh on first use
          }
          if (!scoreboardIsFresh(scoreboardRefreshTargetMs(SCOREBOARD_CACHE.state))) {
             await refreshScoreboardCache(fflWeek, { broadcast: false });
          }
      
          // 3) Draft (await the parallel request / cached value)
          const draftJson = await draftPromise;
      
          // 4) Build roster using cached boardMap
          const boardMap = SCOREBOARD_CACHE.map instanceof Map ? SCOREBOARD_CACHE.map : new Map();
          const roster = extractRoster(leagueJson, draftJson, Number(teamId), boardMap);
      
          sendResponse({ ok: true, roster, week: fflWeek, liveState: SCOREBOARD_CACHE.state });
        } catch (err) {
          console.error("fetch-roster failed", err);
          sendResponse({ ok: false, error: err?.message || "fetch-roster failed" });
        }
        return;
      }
      // Direct YouTube TV switch helper (primarily for diagnostics/settings).
      if (msg.type === "switch-yttv") {
        const key = normalizeBroadcast(msg.channel);
        const id = await resolveChannelId(key);
        const targetUrl = id ? (YTTV_BASE + id) : YTTV_LIVE_URL;
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          await chrome.tabs.update(tab.id, { url: targetUrl });
          await waitForComplete(tab.id);
        } else {
          await chrome.tabs.create({ url: targetUrl });
        }
        sendResponse({
          ok: true,
          channel: key,
          channelLabel: broadcastLabelForKey(key),
          directRoute: !!id,
          url: targetUrl
        });
        return;
      }

      // Debug/support endpoint: returns the complete ESPN week broadcast catalog.
      if (msg.type === "get-week-broadcasts") {
        const stored = await chrome.storage.local.get({ [ESPN_WEEKLY_BROADCAST_STORAGE_KEY]: null });
        sendResponse({
          ok: true,
          catalog: stored[ESPN_WEEKLY_BROADCAST_STORAGE_KEY],
          inMemory: {
            week: SCOREBOARD_CACHE.week,
            state: SCOREBOARD_CACHE.state,
            fetchedAt: SCOREBOARD_CACHE.fetchedAt,
            eventCount: SCOREBOARD_CACHE.events?.size || 0
          }
        });
        return;
      }
      
// fires when sidepanel wants to watch a player's game!!    
if (msg.type === "watch-player-game") {
  const started = Date.now();
  const { teamAbbrev } = msg;
  try {
    // ---- 0) Normalize team abbrev and (re)fresh cache if needed
    const teamKey = normalizeTeamAbbrev(teamAbbrev);

    if (!SCOREBOARD_CACHE.week) {
      console.warn("[SidelineCast][watch] no week in cache");
    }
    const targetAge = scoreboardRefreshTargetMs(SCOREBOARD_CACHE.state);
    if (!scoreboardIsFresh(targetAge)) {
      console.log("[SidelineCast][watch] refreshing scoreboard cache before switch…");
      try { await refreshScoreboardCache(SCOREBOARD_CACHE.week, { broadcast:false }); } catch (e) {
        console.warn("[SidelineCast][watch] refresh failed (continuing)", e?.message || e);
      }
    }

    // ---- 1) Locate board entry w/ alias fallback
    let board = SCOREBOARD_CACHE.map?.get?.(teamKey);
    if (!board) {
      const revAlias = Object.keys(NFL_TEAM_ALIASES).find(k => NFL_TEAM_ALIASES[k] === teamKey);
      if (revAlias) board = SCOREBOARD_CACHE.map?.get?.(revAlias);
    }
    if (!board) {
      console.warn("[SidelineCast][watch] no board for", { teamAbbrev, teamKey });
      sendResponse({ ok:false, error:"No scoreboard info for team." });
      return;
    }
    if (board.state !== "in") {
      console.log("[SidelineCast][watch] game not live; bailing", { teamKey, state: board.state });
      sendResponse({ ok:false, error:"Game not live." });
      return;
    }

    // ---- 2) Select an exact ESPN-listed broadcast and a compatible provider.
    const broadcastOptions = broadcastOptionsForBoard(board);
    const selectedProviders = await getSelectedProviders();
    const providerChoice = providerForBroadcastOptions(
      broadcastOptions,
      selectedProviders.length ? selectedProviders : undefined
    );
    const fallbackChoice = providerForBroadcastOptions(broadcastOptions, DEFAULT_PROVIDER_PRIORITY);

    if (!providerChoice) {
      if (selectedProviders.length) {
        const recommended = providerForBroadcastOptions(broadcastOptions, RECOMMENDED_PROVIDER_PRIORITY);
        const blocked = recommended?.providerId || fallbackChoice?.providerId || "youtubetv";
        const blockedOption = recommended?.option || fallbackChoice?.option || broadcastOptions[0];
        console.log("[SidelineCast][watch] provider blocked", { blocked, selectedProviders, broadcastOptions });
        sendResponse({
          ok: false,
          code: "provider-blocked",
          provider: blocked,
          channel: blockedOption?.key || "unknown",
          channelLabel: blockedOption?.label || "Unknown",
          error: `Provider ${blocked} not enabled`
        });
        return;
      }
      if (!fallbackChoice) {
        sendResponse({
          ok: false,
          code: "unsupported-broadcast",
          channel: broadcastOptions[0]?.key || "unknown",
          channelLabel: broadcastOptions[0]?.label || "Unknown",
          error: `No supported provider for ${broadcastOptions[0]?.label || "this broadcast"}.`
        });
        return;
      }
    }

    const selectedRoute = providerChoice || fallbackChoice;
    const providerId = selectedRoute?.providerId || "youtubetv";
    const selectedBroadcast = selectedRoute?.option || broadcastOptions[0];
    const key = selectedBroadcast?.key || "unknown";
    let channelLabel = selectedBroadcast?.label || broadcastLabelForKey(key);
    console.log("[SidelineCast][watch] broadcast/provider selected", {
      eventId: board.eventId,
      provider: providerId,
      channel: key,
      channelLabel,
      broadcastOptions
    });

    if (providerId === "primevideo") {
      const url = PRIME_TNF_URL;
      const tabs = await findTabsByUrl(["https://www.primevideo.com/*"]);
      let tab = tabs.length ? mostRecent(tabs) : null;

      const alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(PRIME_TNF_URL));
      if (alreadyOpen) {
        console.log("[SidelineCast][watch] PRIME already open, focusing");
        try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
        try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
        sendResponse({ ok:true, provider: providerId, channel: key, channelLabel, url: tab.url, reused:true, alreadyOpen:true });
        return;
      }

      if (tab) {
        console.log("[SidelineCast][watch] navigating PRIME tab →", url);
        await focusAndNavigate(tab, url);
      } else {
        console.log("[SidelineCast][watch] creating PRIME tab →", url);
        tab = await chrome.tabs.create({ url, active: true });
        if (tab?.windowId) { try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {} }
      }
      if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
      sendResponse({ ok:true, provider: providerId, channel: key, channelLabel, url, reused: !!tabs.length, alreadyOpen:false });
      return;
    }

    if (providerId === "directvstream") {
      const url = resolveDirectvUrl(key);
      const tabs = await findTabsByUrl(["https://streamtv.directv.com/*"]);
      let tab = tabs.length ? mostRecent(tabs) : null;
      const alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(DIRECTV_BASE));

      if (alreadyOpen) {
        console.log("[SidelineCast][watch] DIRECTV Stream already open, focusing");
        try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
        try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
        sendResponse({ ok:true, provider: providerId, channel: key, channelLabel, url: tab.url, reused:true, alreadyOpen:true });
        return;
      }

      if (tab) {
        console.log("[SidelineCast][watch] navigating DIRECTV tab →", url);
        await focusAndNavigate(tab, url);
      } else {
        console.log("[SidelineCast][watch] creating DIRECTV tab →", url);
        tab = await chrome.tabs.create({ url, active: true });
        if (tab?.windowId) { try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {} }
      }
      if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
      sendResponse({ ok:true, provider: providerId, channel: key, channelLabel, url, reused: !!tabs.length, alreadyOpen:false });
      return;
    }

    const destination = await resolveYttvDestination(board, key);
    channelLabel = destination.label || channelLabel;
    const id = destination.id;
    const targetUrl = destination.url;
    const tabs = await findTabsByUrl(["https://tv.youtube.com/*"]);
    let tab = tabs.length ? mostRecent(tabs) : null;
    let alreadyOpen = false;

    if (id && tab && typeof tab.url === "string") {
      try {
        const u = new URL(tab.url);
        alreadyOpen = u.pathname.includes(`/watch/${id}`) || u.searchParams.get("v") === id;
      } catch {}
    } else if (!id && tab && typeof tab.url === "string") {
      alreadyOpen = tab.url.startsWith(YTTV_LIVE_URL);
    }

    if (alreadyOpen) {
      console.log("[SidelineCast][watch] YTTV destination already open, focusing", { id, key: destination.key });
      try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
      try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
      sendResponse({
        ok: true,
        provider: providerId,
        channel: destination.key,
        channelLabel,
        url: tab.url,
        directRoute: destination.configured,
        reused: true,
        alreadyOpen: true,
        notice: destination.configured ? null : `${channelLabel} does not have a direct YouTube TV route configured.`
      });
      return;
    }

    if (tab) {
      console.log("[SidelineCast][watch] navigating YTTV tab →", targetUrl);
      await focusAndNavigate(tab, targetUrl);
    } else {
      console.log("[SidelineCast][watch] creating YTTV tab →", targetUrl);
      tab = await chrome.tabs.create({ url: targetUrl, active: true });
      if (tab?.windowId) {
        try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
      }
    }

    if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
    sendResponse({
      ok: true,
      provider: providerId,
      channel: destination.key,
      channelLabel,
      url: targetUrl,
      directRoute: destination.configured,
      reused: !!tabs.length,
      alreadyOpen: false,
      notice: destination.configured
        ? null
        : `No direct YouTube TV route is configured for ${channelLabel}; opened the Live guide instead.`
    });
    return;
  } catch (e) {
    console.error("[SidelineCast][watch] failed", { ms: Date.now() - started, error: e?.message || e });
    sendResponse({ ok:false, error: e?.message || "watch-player-game failed" });
  }
}
// Supports dynamic switching by resolving the exact ESPN broadcast before showing a countdown.
  if (msg.type === "dynamic-propose") {
    let { teamAbbrev } = msg;
    try {
      // If exactly one NFL game is live, that broadcast becomes the dynamic target
      // regardless of which fantasy starters are active. This handles standalone
      // games and the final remaining game of a slate.
      const liveEvents = [...(SCOREBOARD_CACHE.events?.values?.() || [])]
        .filter(event => event?.state === "in");
      const singleLiveGame = liveEvents.length === 1;

      if (singleLiveGame) {
        const onlyGame = liveEvents[0];
        teamAbbrev = onlyGame.homeAbbrev || onlyGame.awayAbbrev || teamAbbrev;
        console.log("[SidelineCast][dynamic-propose] single live game override", {
          eventId: onlyGame.eventId,
          away: onlyGame.awayAbbrev,
          home: onlyGame.homeAbbrev
        });
      }

      if (!teamAbbrev) {
        sendResponse({ ok:false, error:"No eligible live game for dynamic switching." });
        return;
      }

      const board = SCOREBOARD_CACHE.map?.get?.(normalizeTeamAbbrev(teamAbbrev));
      if (!board || !["in", "post", "pre"].includes(board.state)) {
        sendResponse({ ok:false, error:"No scoreboard info for team." });
        return;
      }

      const broadcastOptions = broadcastOptionsForBoard(board);
      const selectedProviders = await getSelectedProviders();
      const providerChoice = providerForBroadcastOptions(
        broadcastOptions,
        selectedProviders.length ? selectedProviders : undefined
      );
      const fallbackChoice = providerForBroadcastOptions(broadcastOptions, DEFAULT_PROVIDER_PRIORITY);

      if (!providerChoice) {
        if (selectedProviders.length) {
          const recommended = providerForBroadcastOptions(broadcastOptions, RECOMMENDED_PROVIDER_PRIORITY);
          const blocked = recommended?.providerId || fallbackChoice?.providerId || "youtubetv";
          const blockedOption = recommended?.option || fallbackChoice?.option || broadcastOptions[0];
          console.log("[SidelineCast][dynamic-propose] provider blocked", { blocked, selectedProviders, broadcastOptions });
          sendResponse({
            ok: true,
            details: {
              channel: blockedOption?.key || "unknown",
              channelLabel: blockedOption?.label || "Unknown",
              provider: blocked,
              allowed: false,
              reason: "provider-blocked",
              teamAbbrev,
              oppAbbrev: board.oppAbbrev || "",
              alreadyOpen: false,
              clock: board.clock || "",
              period: board.period || 0,
              scoreHome: Number.isFinite(board.scoreHome) ? board.scoreHome : 0,
              scoreAway: Number.isFinite(board.scoreAway) ? board.scoreAway : 0,
              meIsHome: !!board.selfIsHome
            }
          });
          return;
        }
        if (!fallbackChoice) {
          sendResponse({ ok:false, error:"No supported provider for this broadcast." });
          return;
        }
      }

      const selectedRoute = providerChoice || fallbackChoice;
      const providerId = selectedRoute?.providerId || "youtubetv";
      const selectedBroadcast = selectedRoute?.option || broadcastOptions[0];
      let key = selectedBroadcast?.key || "unknown";
      let channelLabel = selectedBroadcast?.label || broadcastLabelForKey(key);
      let alreadyOpen = false;
      let channelUrl = null;
      let directRoute = true;

      if (providerId === "primevideo") {
        const tabs = await findTabsByUrl(["https://www.primevideo.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(PRIME_TNF_URL));
        channelUrl = PRIME_TNF_URL;
      } else if (providerId === "directvstream") {
        const tabs = await findTabsByUrl(["https://streamtv.directv.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(DIRECTV_BASE));
        channelUrl = resolveDirectvUrl(key);
      } else {
        const destination = await resolveYttvDestination(board, key);
        key = destination.key;
        channelLabel = destination.label;
        channelUrl = destination.url;
        directRoute = destination.configured;

        // Automatic switching must never dump the customer onto a guide/search page.
        if (!destination.configured) {
          sendResponse({
            ok: true,
            details: {
              channel: key,
              channelLabel,
              provider: providerId,
              allowed: false,
              reason: "channel-route-unconfigured",
              directRoute: false,
              teamAbbrev,
              oppAbbrev: board.oppAbbrev || "",
              alreadyOpen: false,
              clock: board.clock || "",
              period: board.period || 0,
              scoreHome: Number.isFinite(board.scoreHome) ? board.scoreHome : 0,
              scoreAway: Number.isFinite(board.scoreAway) ? board.scoreAway : 0,
              meIsHome: !!board.selfIsHome
            }
          });
          return;
        }

        const tabs = await findTabsByUrl(["https://tv.youtube.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        if (destination.id && tab && typeof tab.url === "string") {
          try {
            const u = new URL(tab.url);
            alreadyOpen = u.pathname.includes(`/watch/${destination.id}`) || u.searchParams.get("v") === destination.id;
          } catch {}
        }
      }

      sendResponse({
        ok: true,
        details: {
          channel: key,
          channelLabel,
          provider: providerId,
          allowed: true,
          directRoute,
          channelUrl,
          eventId: board.eventId,
          singleLiveGame,
          teamAbbrev,
          oppAbbrev: board.oppAbbrev || "",
          alreadyOpen,
          clock: board.clock || "",
          period: board.period || 0,
          scoreHome: Number.isFinite(board.scoreHome) ? board.scoreHome : 0,
          scoreAway: Number.isFinite(board.scoreAway) ? board.scoreAway : 0,
          meIsHome: !!board.selfIsHome
        }
      });
    } catch (e) {
      sendResponse({ ok:false, error: e?.message || "dynamic-propose failed" });
    }
    return;
  }
      sendResponse({ ok: false, error: "Unknown message" });
    } catch (e) {
      sendResponse({ ok: false, error: e?.message || String(e) });
    }
  })();
  return true;
});

async function findTabsByUrl(patterns) {
  return new Promise(resolve => chrome.tabs.query({ url: patterns }, tabs => resolve(tabs || [])));
}
function mostRecent(tabs) {
  return (tabs || []).sort((a,b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}
async function focusAndNavigate(tab, url) {
  await chrome.tabs.update(tab.id, { url, active: true });
  try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
}