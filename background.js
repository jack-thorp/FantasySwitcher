// Holding Links and Channel Information
const ESPN_FANTASY_URL = "https://www.espn.com/fantasy/";
const YTTV_BASE = "https://tv.youtube.com/watch/";
const PRIME_TNF_URL = "https://www.primevideo.com/collection/tnf";
const DIRECTV_BASE = "https://streamtv.directv.com/";
const DIRECTV_GUIDE_URL = `${DIRECTV_BASE}watch/guide`;
  // broadcast mapping (part of ESPN Matchup Response)
const CHANNELS = {
  espn: "B5aqIyF4UFw",
  cbs:  "LF5JEwPWJy8",
  nbc: "nMa-zcVvbmw",
  abc: "rRu1BK0-T1E",
  fox: "arwypYhvySE",
  nfln: "6UdyzWW6Zgo"
};
  // hard coding all fantasy calls to this year
const YEAR = 2025;

  // creating variables that will later hold ESPN Team ID's and Abbreviations
let FANTASY_ID_TO_ABBR = null;
let FANTASY_ID_TO_SLUG = null;

// converts what ESPN Matchup API gives us and makes it into what CHANNELS mapping expects
function normalizeBroadcast(b) {
  const s = (b || "").toLowerCase();
  if (s.includes("nfl") && s.includes("network")) return "nfln";
  if (s.includes("nfln") || s.includes("nfl net")) return "nfln";
  if (s.includes("prime") || s.includes("amazon")) return "prime";
  if (s.includes("abc"))   return "abc";
  if (s.includes("espn"))  return "espn";
  if (s.includes("nbc"))   return "nbc";
  if (s.includes("fox"))   return "fox";
  if (s.includes("cbs"))   return "cbs";
  return s;
}

// handling which provders to show:
async function getSelectedProviders() {
  const { FS_providers = [] } = await chrome.storage.sync.get({ FS_providers: [] });
  return Array.isArray(FS_providers) ? FS_providers : [];
}

// Map a broadcast/channel key to our provider ids used in storage (defaults to YoutubeTV)
const DEFAULT_PROVIDER_PRIORITY = ["youtubetv", "directvstream", "primevideo"];
const RECOMMENDED_PROVIDER_PRIORITY = ["directvstream", "youtubetv", "primevideo"];
const PROVIDER_KEY_SUPPORT = {
  youtubetv: new Set(["abc", "cbs", "fox", "nbc", "espn", "nfln", "unknown"]),
  directvstream: new Set(["abc", "cbs", "fox", "nbc", "espn", "nfln", "unknown"]),
  primevideo: new Set(["prime"])
};

function providerSupports(providerId, key) {
  const normalized = (key || "unknown").toLowerCase() || "unknown";
  const supported = PROVIDER_KEY_SUPPORT[providerId];
  if (!supported) return false;
  if (supported.has("*")) return true;
  return supported.has(normalized);
}

function providerForBroadcastKey(key, selectedList) {
  const normalized = (key || "unknown").toLowerCase() || "unknown";
  const candidates =
    Array.isArray(selectedList) && selectedList.length
      ? selectedList
      : DEFAULT_PROVIDER_PRIORITY;
  for (const provider of candidates) {
    if (providerSupports(provider, normalized)) return provider;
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

// populates the variables that hold espn numeric pro-team IDs and abbreviations
async function ensureFantasyMaps(year = YEAR) {
  if (FANTASY_ID_TO_ABBR && FANTASY_ID_TO_SLUG) return;

  // Two endpoints: some accounts get HTML on the first; the second is very reliable.
  const primary   = `https://fantasy.espn.com/apis/v3/games/ffl/seasons/${year}?view=proTeamSchedules`;
  const fallback1 = `https://fantasy.espn.com/apis/v3/games/ffl/seasons/${year}/segments/0/leaguedefaults/1?view=proTeamSchedules`;

  const tryUrls = [primary, fallback1];

  for (const url of tryUrls) {
    try {
      const data = await fetchJson(url);
      const abbr = {}, slug = {};
      for (const t of (data?.settings?.proTeams || [])) {
        if (t?.id == null) continue;
        const A = (t.abbreviation || "").toUpperCase();
        const S = (t.abbreviation || "").toLowerCase();
        if (A) abbr[t.id] = A;
        if (S) slug[t.id] = S;
      }
      if (Object.keys(abbr).length) {
        FANTASY_ID_TO_ABBR = abbr;
        FANTASY_ID_TO_SLUG = slug;
        console.log("[FS] fantasy maps loaded", { count: Object.keys(abbr).length, from: url });
        return;
      }
    } catch (e) {
      console.warn("[FS] fantasy map fetch failed on", url, e?.message || e);
    }
  }

  console.warn("[FS] ensureFantasyMaps: using fallback tables (could not load live maps)");
}

// live cache
let SCOREBOARD_CACHE = { week: null, map: new Map(), fetchedAt: 0, state: "pre" }; // state: "pre" | "in" | "post"
let LIVE_PORTS = new Set(); // sidepanel subscribers

async function resolveChannelId(key) {
  // 1) user override from storage
  const ov = await chrome.storage.sync.get({ FS_channelOverrides: {} });
  const id = ov.FS_channelOverrides?.[key];
  if (id) return id;

  // 2) default map
  return CHANNELS[key] || null;
}

function scoreboardIsFresh(maxAgeMs = 15000) { // 15s default
  return (Date.now() - SCOREBOARD_CACHE.fetchedAt) < maxAgeMs;
}

// pulls scoreboard for current fantasy week
async function refreshScoreboardCache(fflWeek, { broadcast = true } = {}) {
  const started = Date.now();
  console.log("[FS/bg] refreshScoreboardCache → START", { week: fflWeek });
  try {
    const boardMap = await fetchNflScoreboardMap(fflWeek);
    let state = "pre";
    for (const v of boardMap.values()) {
      if (v.state === "in") { state = "in"; break; }
      if (v.state === "post" && state !== "in") { state = "post"; }
    }
    SCOREBOARD_CACHE = { week: fflWeek, map: boardMap, fetchedAt: Date.now(), state };
    console.log("[FS/bg] refreshScoreboardCache - OK", {
      week: fflWeek,
      teams: boardMap.size,
      state,
      ms: Date.now() - started
    });
    if (broadcast) {
      for (const port of LIVE_PORTS) {
        try { port.postMessage({ type: "scoreboard:update", week: fflWeek, state }); } catch {}
      }
    }
  } catch (e) {
    console.warn("[FS/bg] refreshScoreboardCache - FAIL", {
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
  if (!wk) { console.log("[FS/bg] heartbeat: no week yet, idle"); return; }

  const ageMs = Date.now() - SCOREBOARD_CACHE.fetchedAt;
  const targetMs = SCOREBOARD_CACHE.state === "in" ? 15000 : 60000;
  console.log("[FS/bg] heartbeat", { state: SCOREBOARD_CACHE.state, ageMs, targetMs });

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

// transforms old abbreviations if not in mapping
const ALT_TO_CANON = {
  WAS: 'WSH',
  STL: 'LAR',
  LA:  'LAR',
  SD:  'LAC',
  ARZ: 'ARI',
};
// normalizes abbreviation
function normalizeAbbrev(ab) {
  if (!ab) return '';
  const up = String(ab).toUpperCase();
  return ALT_TO_CANON[up] || up;
}

// links the player and teamID to team abbreviation
function proAbbrevForPlayer(p) {
  const rawStr =
    p?.proTeam?.abbreviation ||
    p?.proTeamAbbrev ||
    p?.proTeam || "";
  const rawId = p?.proTeamId ?? p?.proTeam?.id;

  if (rawStr) {
    const ab = normalizeAbbrev(rawStr);
    console.log("[FS/proAbbrevForPlayer] STRING", { name: p?.fullName, rawStr, normalized: ab, rawId });
    return ab;
  }
  if (rawId != null) {
    const mapped = (FANTASY_ID_TO_ABBR && FANTASY_ID_TO_ABBR[rawId]) || PROTEAMID_TO_ABBR[rawId];
    const ab = normalizeAbbrev(mapped);
    console.log("[FS/proAbbrevForPlayer] ID", { name: p?.fullName, rawId, mapped, normalized: ab });
    return ab || "";
  }
  console.warn("[FS/proAbbrevForPlayer] FALLBACK", { name: p?.fullName, rawStr, rawId });
  return "";
}

// function to performs ESPN API requests
async function fetchJson(url) {
  // getting ESPN data
  const headers = {
    "Accept": "application/json, text/plain, */*",
    "Referer": "https://www.espn.com/",
    // "User-Agent": "Mozilla/5.0"
  };
  const resp = await fetch(url, { headers, credentials: "include" });
  const ct = resp.headers.get("content-type") || "";
  const text = await resp.text();
  if (!ct.includes("application/json")) {
    throw new Error(`Non-JSON from ESPN (${resp.status}). First 200: ${text.slice(0,200)}`);
  }
  return JSON.parse(text);
}

// builds the league API url from swid (captured in cookie)
async function fetchFanProfile(swid) {
  return fetchJson(fanApiUrlFromSwid(swid));
}

// -------- NFL scoreboard (for opponent/when/live score/possession) --------
async function fetchNflScoreboardMap(week) {
  const url = week
    ? `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=${encodeURIComponent(week)}`
    : `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard`;

  const data = await fetchJson(url);
  const map = new Map();

  const ALT_TO_CANON = { WAS: "WSH", STL: "LAR", LA: "LAR", SD: "LAC", ARZ: "ARI", JAC:"JAX", OAK:"LV"};
  const normalize = (ab) => ALT_TO_CANON[(ab || "").toUpperCase()] || (ab || "").toUpperCase();

  for (const ev of (data.events || [])) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;

    const [a, b] = comp.competitors || [];
    if (!a || !b) continue;

    const home = a.homeAway === "home" ? a : b;
    const away = a.homeAway === "home" ? b : a;

    const homeAb = normalize(home.team?.abbreviation);
    const awayAb = normalize(away.team?.abbreviation);
    if (!homeAb || !awayAb) continue;

    const st = comp.status?.type || {};
    const state = st.state || "pre";

    const bcast = comp.broadcast || (Array.isArray(comp.broadcasts) && comp.broadcasts[0]?.names?.[0]) || "";

    const base = {
      state,
      whenDate: comp.date || null,
      homeAbbrev: homeAb,
      awayAbbrev: awayAb,
      scoreHome: Number(home.score || 0),
      scoreAway: Number(away.score || 0),
      period: Number(comp.status?.period || 0),
      clock: comp.status?.displayClock || "",
      possAbbrev: comp.situation?.possession
        ? normalize((comp.competitors.find(c => c.team?.id == comp.situation.possession)?.team?.abbreviation) || "")
        : "",
      isRedZone: !!comp.situation?.isRedZone,
      broadcast: (bcast || "").toLowerCase()
    };

    map.set(homeAb, { ...base, oppAbbrev: awayAb, selfIsHome: true });
    map.set(awayAb, { ...base, oppAbbrev: homeAb, selfIsHome: false });

    // also index by aliases
    for (const [alias, canon] of Object.entries(ALT_TO_CANON)) {
      if (canon === homeAb) map.set(alias, map.get(homeAb));
      if (canon === awayAb) map.set(alias, map.get(awayAb));
    }
  }
  // console.log(map);
  return map;
}

// decodes roster items
function attachMatchups(players, boardMap) {
  for (const p of players) {
    const ab = normalizeAbbrev(p.proTeamAbbrev || p.proTeam);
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
function extractActiveTeams2025(profileJson) {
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

// DEF abbreviation mapping
const DST_ID_TO_SLUG = {
  1:"atl",2:"buf",3:"chi",4:"cin",5:"cle",6:"dal",7:"den",8:"det",9:"gb",10:"ten",
  11:"ind",12:"kc",13:"oak",14:"lar",15:"mia",16:"min",17:"ne",18:"no",19:"nyg",20:"nyj",
  21:"phi",22:"ari",23:"pit",24:"sd",25:"sf",26:"sea",27:"tb",28:"wsh",29:"car",30:"jax",
  33:"bal",34:"tex"
};
// go and grab imageURL for player
function headshotForPlayer(p) {
  if (p?.defaultPositionId === 16) {
    const id = p?.proTeamId ?? p?.proTeam?.id;
    let slug = (p?.proTeamAbbrev || p?.proTeam || "").toString().toLowerCase();
    if (!slug && id != null) {
      slug = (FANTASY_ID_TO_SLUG && FANTASY_ID_TO_SLUG[id]) || DST_ID_TO_SLUG[id] || null;
    }
    if (slug) return `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/${slug}.png`;
    return "https://a.espncdn.com/combiner/i?img=/games/lm-static/ffl/images/nomug.png";
  }
  const pid = p?.id;
  if (pid) return `https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${pid}.png`;
  return "https://a.espncdn.com/combiner/i?img=/games/lm-static/ffl/images/nomug.png";
}

// converts scoreboard for team matchup under players name (both pre-game, during/live, and final/post-game)
function shortGameBlurbFromScoreboard(teamAbbrevRaw, boardMap) {
  if (!teamAbbrevRaw || !boardMap || typeof boardMap.get !== "function") return "";

  const ALIAS = { JAC:"JAX", WAS:"WSH", LA:"LAR", SD:"LAC", STL:"LAR", ARZ:"ARI", OAK:"LV" };
  const norm = (ab) => (ALIAS[(ab || "").toUpperCase()] || (ab || "").toUpperCase());

  const teamAbbrev = norm(teamAbbrevRaw);
  let b = boardMap.get(teamAbbrev);

  // If we didn’t hit directly, try any alias that maps back to the same game
  if (!b) {
    // rare: if the roster carries the alias while we only indexed the canon
    const alt = Object.keys(ALIAS).find(k => ALIAS[k] === teamAbbrev);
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

    console.log("[FS/row]",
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
      isOnField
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
        const { swid, s2 } = await readSwidAndS2Once();
        if (!swid || !s2) {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab?.id) {
            await chrome.tabs.update(tab.id, { url: ESPN_FANTASY_URL });
            await waitForComplete(tab.id);
          }
          sendResponse({ ok: false, needsLogin: true, error: "Navigated to ESPN to sign in. After login, click again." });
          return;
        }
        const fan = await fetchFanProfile(swid);
        const teams = extractActiveTeams2025(fan);
        sendResponse({ ok: true, teams });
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
            SCOREBOARD_CACHE.fetchedAt = 0; // force refresh on first use
          }
          if (!scoreboardIsFresh(SCOREBOARD_CACHE.state === "in" ? 15000 : 60000)) {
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
      // lookup youtubeTV channel ID to support switching channels
      if (msg.type === "switch-yttv") {
        const id = CHANNELS[msg.channel];
        if (!id) throw new Error("Unknown channel");
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.id) {
          await chrome.tabs.update(tab.id, { url: YTTV_BASE + id });
          await waitForComplete(tab.id);
        } else {
          await chrome.tabs.create({ url: YTTV_BASE + id });
        }
        sendResponse({ ok: true });
        return;
      }
      
// fires when sidepanel wants to watch a player's game!!    
if (msg.type === "watch-player-game") {
  const started = Date.now();
  const { teamAbbrev } = msg;
  try {
    // ---- 0) Normalize team abbrev and (re)fresh cache if needed
    const ALIAS = { JAC:"JAX", WAS:"WSH", LA:"LAR", SD:"LAC", STL:"LAR", ARZ:"ARI", OAK:"LV" };
    const norm = (ab) => (ALIAS[(ab || "").toUpperCase()] || (ab || "").toUpperCase());
    const teamKey = norm(teamAbbrev);

    if (!SCOREBOARD_CACHE.week) {
      console.warn("[FS/bg][watch] no week in cache");
    }
    const targetAge = SCOREBOARD_CACHE.state === "in" ? 15000 : 60000;
    if (!scoreboardIsFresh(targetAge)) {
      console.log("[FS/bg][watch] refreshing scoreboard cache before switch…");
      try { await refreshScoreboardCache(SCOREBOARD_CACHE.week, { broadcast:false }); } catch (e) {
        console.warn("[FS/bg][watch] refresh failed (continuing)", e?.message || e);
      }
    }

    // ---- 1) Locate board entry w/ alias fallback
    let board = SCOREBOARD_CACHE.map?.get?.(teamKey);
    if (!board) {
      const revAlias = Object.keys(ALIAS).find(k => ALIAS[k] === teamKey);
      if (revAlias) board = SCOREBOARD_CACHE.map?.get?.(revAlias);
    }
    if (!board) {
      console.warn("[FS/bg][watch] no board for", { teamAbbrev, teamKey });
      sendResponse({ ok:false, error:"No scoreboard info for team." });
      return;
    }
    if (board.state !== "in") {
      console.log("[FS/bg][watch] game not live; bailing", { teamKey, state: board.state });
      sendResponse({ ok:false, error:"Game not live." });
      return;
    }

    // ---- 2) Resolve broadcast key (with fallbacks)
      let key = normalizeBroadcast(board.broadcast);
      if (!key || key === board.broadcast) {
        try {
          const guess = (board.broadcasts?.names?.[0] || board.broadcasts?.[0] || "")
            .toString().toLowerCase();
          if (guess) key = normalizeBroadcast(guess);
        } catch {}
      }
      console.log("[FS/bg][watch] broadcast resolved", { raw: board.broadcast, key });

      
// ✅ ---- Provider selection and gating
    const selectedProviders = await getSelectedProviders();
    const providerChoice = providerForBroadcastKey(
      key,
      selectedProviders.length ? selectedProviders : undefined
    );
    const fallbackProvider = providerForBroadcastKey(key, DEFAULT_PROVIDER_PRIORITY);

    if (!providerChoice) {
      if (selectedProviders.length) {
        const recommended = providerForBroadcastKey(key, RECOMMENDED_PROVIDER_PRIORITY);
        const blocked = recommended || fallbackProvider || "youtubetv";
        console.log("[FS/bg][watch] provider blocked", { blocked, selectedProviders });
        sendResponse({
          ok: false,
          code: "provider-blocked",
          provider: blocked,
          channel: key,
          error: `Provider ${blocked} not enabled`
        });
        return;
      }
      if (!fallbackProvider) {
        sendResponse({ ok: false, error: "No supported provider for this broadcast." });
        return;
      }
    }

    const providerId = providerChoice || fallbackProvider || "youtubetv";
    const channelLabel = key || "unknown";
    console.log("[FS/bg][watch] provider selected", { provider: providerId, channel: channelLabel });

    if (providerId === "primevideo") {
      const url = PRIME_TNF_URL;
      const tabs = await findTabsByUrl(["https://www.primevideo.com/*","https://www.amazon.com/*"]);
      let tab = tabs.length ? mostRecent(tabs) : null;

      const alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(PRIME_TNF_URL));
      if (alreadyOpen) {
        console.log("[FS/bg][watch] PRIME already open, focusing");
        try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
        try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
        sendResponse({ ok:true, provider: providerId, channel: channelLabel, url: tab.url, reused:true, alreadyOpen:true });
        return;
      }

      if (tab) {
        console.log("[FS/bg][watch] navigating PRIME tab →", url);
        await focusAndNavigate(tab, url);
      } else {
        console.log("[FS/bg][watch] creating PRIME tab →", url);
        tab = await chrome.tabs.create({ url, active: true });
        if (tab?.windowId) { try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {} }
      }
      if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
      sendResponse({ ok:true, provider: providerId, channel: channelLabel, url, reused: !!tabs.length, alreadyOpen:false });
      return;
    }

    if (providerId === "directvstream") {
      const url = resolveDirectvUrl(key);
      const tabs = await findTabsByUrl(["https://streamtv.directv.com/*"]);
      let tab = tabs.length ? mostRecent(tabs) : null;
      const alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(DIRECTV_BASE));

      if (alreadyOpen) {
        console.log("[FS/bg][watch] DIRECTV Stream already open, focusing");
        try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
        try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
        sendResponse({ ok:true, provider: providerId, channel: channelLabel, url: tab.url, reused:true, alreadyOpen:true });
        return;
      }

      if (tab) {
        console.log("[FS/bg][watch] navigating DIRECTV tab →", url);
        await focusAndNavigate(tab, url);
      } else {
        console.log("[FS/bg][watch] creating DIRECTV tab →", url);
        tab = await chrome.tabs.create({ url, active: true });
        if (tab?.windowId) { try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {} }
      }
      if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
      sendResponse({ ok:true, provider: providerId, channel: channelLabel, url, reused: !!tabs.length, alreadyOpen:false });
      return;
    }

    const id = await resolveChannelId(key);
    const tabs = await findTabsByUrl(["https://tv.youtube.com/*"]);
    let tab = tabs.length ? mostRecent(tabs) : null;
    const targetUrl = id ? (YTTV_BASE + id) : "https://tv.youtube.com/";
    let alreadyOpen = false;

    if (id && tab && typeof tab.url === "string") {
      try {
        const u = new URL(tab.url);
        alreadyOpen = u.pathname.includes(`/watch/${id}`) || u.searchParams.get("v") === id;
      } catch {}
    } else if (!id && tab && typeof tab.url === "string") {
      alreadyOpen = tab.url.startsWith("https://tv.youtube.com/");
    }

    if (alreadyOpen) {
      console.log("[FS/bg][watch] YTTV channel already open, focusing", { id });
      try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {}
      try { await chrome.tabs.update(tab.id, { active: true }); } catch {}
      sendResponse({ ok:true, provider: providerId, channel: channelLabel, url: tab.url, reused:true, alreadyOpen:true });
      return;
    }

    if (tab) {
      console.log("[FS/bg][watch] navigating YTTV tab →", targetUrl);
      await focusAndNavigate(tab, targetUrl);
    } else {
      console.log("[FS/bg][watch] creating YTTV tab →", targetUrl);
      tab = await chrome.tabs.create({ url: targetUrl, active: true });
      if (tab?.windowId) { try { await chrome.windows.update(tab.windowId, { focused: true }); } catch {} }
    }

    if (tab?.id) { try { await waitForComplete(tab.id); } catch {} }
    sendResponse({ ok:true, provider: providerId, channel: channelLabel, url: targetUrl, reused: !!tabs.length, alreadyOpen:false });
    return;
  } catch (e) {
    console.error("[FS/bg][watch] failed", { ms: Date.now() - started, error: e?.message || e });
    sendResponse({ ok:false, error: e?.message || "watch-player-game failed" });
  }
}
// supports dynamic switching by seeing if chanel is already open
  if (msg.type === "dynamic-propose") {
    const { teamAbbrev } = msg;
    try {
      const board = SCOREBOARD_CACHE.map?.get?.(teamAbbrev);
      if (!board || (board.state !== "in" && board.state !== "post" && board.state !== "pre")) {
        sendResponse({ ok:false, error:"No scoreboard info for team." });
        return;
      }

      const key = normalizeBroadcast(board.broadcast);
      const selectedProviders = await getSelectedProviders();
      const providerChoice = providerForBroadcastKey(
        key,
        selectedProviders.length ? selectedProviders : undefined
      );
      const fallbackProvider = providerForBroadcastKey(key, DEFAULT_PROVIDER_PRIORITY);

      if (!providerChoice) {
        if (selectedProviders.length) {
          const recommended = providerForBroadcastKey(key, RECOMMENDED_PROVIDER_PRIORITY);
          const blocked = recommended || fallbackProvider || "youtubetv";
          console.log("[FS/bg][dynamic-propose] provider blocked", { blocked, selectedProviders });
          sendResponse({
            ok: true,
            details: {
              channel: key || "unknown",
              provider: blocked,
              allowed: false,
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
        if (!fallbackProvider) {
          sendResponse({ ok:false, error:"No supported provider for this broadcast." });
          return;
        }
      }

      const providerId = providerChoice || fallbackProvider || "youtubetv";
      let alreadyOpen = false;
      let channelUrl = null;

      if (providerId === "primevideo") {
        const tabs = await findTabsByUrl(["https://www.primevideo.com/*","https://www.amazon.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(PRIME_TNF_URL));
        channelUrl = PRIME_TNF_URL;
      } else if (providerId === "directvstream") {
        const tabs = await findTabsByUrl(["https://streamtv.directv.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        alreadyOpen = !!(tab && typeof tab.url === "string" && tab.url.startsWith(DIRECTV_BASE));
        channelUrl = resolveDirectvUrl(key);
      } else {
        const id = await resolveChannelId(key);
        channelUrl = id ? (YTTV_BASE + id) : "https://tv.youtube.com/";
        const tabs = await findTabsByUrl(["https://tv.youtube.com/*"]);
        const tab = tabs.length ? mostRecent(tabs) : null;
        if (id && tab && typeof tab.url === "string") {
          try {
            const u = new URL(tab.url);
            alreadyOpen = u.pathname.includes(`/watch/${id}`) || u.searchParams.get("v") === id;
          } catch {}
        } else if (!id && tab && typeof tab.url === "string") {
          alreadyOpen = tab.url.startsWith("https://tv.youtube.com/");
        }
      }

      const details = {
        channel: key || "unknown",
        provider: providerId,
        allowed: true,
        channelUrl,
        teamAbbrev,
        oppAbbrev: board.oppAbbrev || "",
        alreadyOpen,
        clock: board.clock || "",
        period: board.period || 0,
        scoreHome: Number.isFinite(board.scoreHome) ? board.scoreHome : 0,
        scoreAway: Number.isFinite(board.scoreAway) ? board.scoreAway : 0,
        meIsHome: !!board.selfIsHome
      };

      sendResponse({ ok: true, details });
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
