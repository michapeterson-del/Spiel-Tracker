"use strict";

/* ---------------------------------------------------------------------------
 * Storage & utilities
 * ------------------------------------------------------------------------ */

const STORAGE_KEY = "turnierManager_v1";

function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

function loadStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { tournaments: {}, currentId: null };
    const parsed = JSON.parse(raw);
    if (!parsed.tournaments) parsed.tournaments = {};
    return parsed;
  } catch (e) {
    return { tournaments: {}, currentId: null };
  }
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  flashSaveIcon();
}

let saveIconTimeout = null;
function flashSaveIcon() {
  const btn = document.getElementById("btnSave");
  btn.textContent = "✅";
  clearTimeout(saveIconTimeout);
  saveIconTimeout = setTimeout(() => { btn.textContent = "💾"; }, 700);
}

function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add("hidden"), 2200);
}

/* ---------------------------------------------------------------------------
 * Global state
 * ------------------------------------------------------------------------ */

let store = loadStore();
let currentView = "dashboard";
let activeRoundTabIndex = 0; // for tables view (ko rounds)
let openMatchId = null; // match currently open in modal, plus phase info
let openMatchPhase = null; // 'group' | 'ko'

function currentTournament() {
  return store.currentId ? store.tournaments[store.currentId] : null;
}

/* ---------------------------------------------------------------------------
 * Tournament model helpers
 * ------------------------------------------------------------------------ */

function createTournament(name) {
  const t = {
    id: uid(),
    name: name || "Neues Turnier",
    mode: "group", // 'group' | 'ko' | 'combo'
    qualifyCount: 2,
    started: false,
    groups: [], // {id, name, teamIds:[]}
    teams: {}, // id -> {id, name, groupId|null, eliminated}
    groupMatches: [], // {id, groupId, round, teamA, teamB, scoreA, scoreB, played}
    koRound1: null, // array of slots (teamId|null) length = power of two, seed order applied
    koResults: {}, // "r{round}-m{index}" -> {scoreA, scoreB}
    koStartedFromCombo: false,
    defaultTimer: { minutes: 10, seconds: 0 },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return t;
}

function touch(t) {
  t.updatedAt = Date.now();
  persist();
}

function addGroup(t, name) {
  t.groups.push({ id: uid(), name: name || `Gruppe ${t.groups.length + 1}`, teamIds: [] });
}

function addTeamToGroup(t, groupId, name) {
  const id = uid();
  t.teams[id] = { id, name: name || "Neues Team", groupId, eliminated: false };
  const g = t.groups.find(g => g.id === groupId);
  if (g) g.teamIds.push(id);
  return id;
}

function addKoTeam(t, name) {
  const id = uid();
  t.teams[id] = { id, name: name || "Neues Team", groupId: null, eliminated: false };
  return id;
}

function removeTeam(t, teamId) {
  delete t.teams[teamId];
  t.groups.forEach(g => { g.teamIds = g.teamIds.filter(id => id !== teamId); });
}

function removeGroup(t, groupId) {
  const g = t.groups.find(g => g.id === groupId);
  if (g) g.teamIds.forEach(id => delete t.teams[id]);
  t.groups = t.groups.filter(g => g.id !== groupId);
}

function allKoTeams(t) {
  return Object.values(t.teams).filter(team => team.groupId === null);
}

/* ---------------------------------------------------------------------------
 * Round robin (group stage) generation — circle method
 * ------------------------------------------------------------------------ */

function generateRoundRobin(teamIds) {
  // returns array of {round, teamA, teamB} ; handles odd count with a bye (null)
  const ids = teamIds.slice();
  if (ids.length < 2) return [];
  if (ids.length % 2 !== 0) ids.push(null); // bye slot
  const n = ids.length;
  const rounds = n - 1;
  const half = n / 2;
  let arr = ids.slice();
  const matches = [];
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < half; i++) {
      const a = arr[i];
      const b = arr[n - 1 - i];
      if (a !== null && b !== null) {
        matches.push({ round: r + 1, teamA: a, teamB: b });
      }
    }
    // rotate, keep first fixed
    const fixed = arr[0];
    const rest = arr.slice(1);
    rest.unshift(rest.pop());
    arr = [fixed, ...rest];
  }
  return matches;
}

function generateGroupMatches(t) {
  t.groupMatches = [];
  t.groups.forEach(g => {
    const rr = generateRoundRobin(g.teamIds);
    rr.forEach(m => {
      t.groupMatches.push({
        id: uid(),
        groupId: g.id,
        round: m.round,
        teamA: m.teamA,
        teamB: m.teamB,
        scoreA: null,
        scoreB: null,
        played: false,
      });
    });
  });
}

/* ---------------------------------------------------------------------------
 * KO bracket — standard seeding order so byes spread out evenly
 * ------------------------------------------------------------------------ */

function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

function seedOrder(n) {
  // n must be a power of two; returns array of seed numbers (1..n) in slot order
  let result = [1, 2];
  while (result.length < n) {
    const l = result.length * 2;
    const newResult = [];
    for (const r of result) newResult.push(r, l + 1 - r);
    result = newResult;
  }
  return result.slice(0, n);
}

function buildKoRound1(teamIds) {
  const shuffled = shuffleArray(teamIds);
  const size = nextPowerOfTwo(shuffled.length);
  const order = seedOrder(size);
  // seed k (1-based) maps to shuffled[k-1] if within range, else bye (null)
  return order.map(seed => (seed <= shuffled.length ? shuffled[seed - 1] : null));
}

function roundLabel(roundIndex, totalRounds) {
  const fromEnd = totalRounds - 1 - roundIndex;
  if (fromEnd === 0) return "Finale";
  if (fromEnd === 1) return "Halbfinale";
  if (fromEnd === 2) return "Viertelfinale";
  if (fromEnd === 3) return "Achtelfinale";
  return `Runde ${roundIndex + 1}`;
}

// Derive full bracket (all rounds) from round1 slots + koResults.
// Returns { rounds: [ [ {teamA, teamB, scoreA, scoreB, played, winner, isBye} ... ] ], totalRounds }
function computeBracket(t) {
  if (!t.koRound1 || t.koRound1.length === 0) return { rounds: [], totalRounds: 0 };
  const size = t.koRound1.length;
  const totalRounds = Math.log2(size);
  const rounds = [];
  let currentTeams = t.koRound1.slice();

  for (let r = 0; r < totalRounds; r++) {
    const roundMatches = [];
    const nextTeams = [];
    for (let i = 0; i < currentTeams.length; i += 2) {
      const teamA = currentTeams[i];
      const teamB = currentTeams[i + 1];
      const key = `r${r}-m${i / 2}`;
      const result = t.koResults[key] || null;
      let winner = null;
      let played = false;
      let isBye = false;

      if (r === 0 && teamA !== null && teamB === null) { winner = teamA; played = true; isBye = true; }
      else if (r === 0 && teamA === null && teamB !== null) { winner = teamB; played = true; isBye = true; }
      else if (teamA === null || teamB === null) { winner = null; played = false; isBye = false; }
      else if (result) {
        played = true;
        if (result.scoreA > result.scoreB) winner = teamA;
        else if (result.scoreB > result.scoreA) winner = teamB;
        else winner = null; // draw not allowed in KO but guard anyway
      }

      roundMatches.push({
        key, teamA, teamB,
        scoreA: result ? result.scoreA : null,
        scoreB: result ? result.scoreB : null,
        played, winner, isBye,
      });
      nextTeams.push(winner);
    }
    rounds.push(roundMatches);
    currentTeams = nextTeams;
  }
  return { rounds, totalRounds };
}

function koChampion(t) {
  const { rounds } = computeBracket(t);
  if (rounds.length === 0) return null;
  const finalRound = rounds[rounds.length - 1];
  if (finalRound.length === 1 && finalRound[0].played && finalRound[0].winner) {
    return t.teams[finalRound[0].winner] || null;
  }
  return null;
}

function updateEliminatedFlags(t) {
  Object.values(t.teams).forEach(team => { team.eliminated = false; });
  if (t.mode === "ko" || (t.mode === "combo" && t.koRound1)) {
    const { rounds } = computeBracket(t);
    rounds.forEach((roundMatches, rIdx) => {
      roundMatches.forEach(m => {
        if (m.played && !m.isBye && m.winner) {
          const loser = m.teamA === m.winner ? m.teamB : m.teamA;
          if (loser && t.teams[loser]) t.teams[loser].eliminated = true;
        }
      });
    });
  }
}

/* ---------------------------------------------------------------------------
 * Standings computation (group stage)
 * ------------------------------------------------------------------------ */

function computeStandings(t, groupId) {
  const g = t.groups.find(g => g.id === groupId);
  if (!g) return [];
  const table = {};
  g.teamIds.forEach(id => {
    table[id] = { id, name: t.teams[id] ? t.teams[id].name : "?", played: 0, wins: 0, draws: 0, losses: 0, gf: 0, ga: 0, points: 0 };
  });
  t.groupMatches.filter(m => m.groupId === groupId && m.played).forEach(m => {
    const A = table[m.teamA], B = table[m.teamB];
    if (!A || !B) return;
    A.played++; B.played++;
    A.gf += m.scoreA; A.ga += m.scoreB;
    B.gf += m.scoreB; B.ga += m.scoreA;
    if (m.scoreA > m.scoreB) { A.wins++; B.losses++; A.points += 3; }
    else if (m.scoreA < m.scoreB) { B.wins++; A.losses++; B.points += 3; }
    else { A.draws++; B.draws++; A.points += 1; B.points += 1; }
  });
  return Object.values(table).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    const diffA = a.gf - a.ga, diffB = b.gf - b.ga;
    if (diffB !== diffA) return diffB - diffA;
    if (b.gf !== a.gf) return b.gf - a.gf;
    return a.name.localeCompare(b.name);
  });
}

function groupStageComplete(t) {
  return t.groupMatches.length > 0 && t.groupMatches.every(m => m.played);
}

/* ---------------------------------------------------------------------------
 * Combo mode: generate KO stage from group standings
 * ------------------------------------------------------------------------ */

function generateKoFromGroups(t) {
  const tiers = []; // tiers[rank] = [teamId,...]
  t.groups.forEach(g => {
    const standings = computeStandings(t, g.id);
    standings.slice(0, t.qualifyCount).forEach((row, rank) => {
      if (!tiers[rank]) tiers[rank] = [];
      tiers[rank].push(row.id);
    });
  });
  let qualifiers = [];
  tiers.forEach(tier => { qualifiers = qualifiers.concat(shuffleArray(tier)); });
  if (qualifiers.length < 2) {
    showToast("Zu wenige Teams für eine KO-Phase.");
    return false;
  }
  t.koRound1 = buildKoRound1(qualifiers);
  t.koResults = {};
  t.koStartedFromCombo = true;
  return true;
}

/* ---------------------------------------------------------------------------
 * Rendering: view switching
 * ------------------------------------------------------------------------ */

function switchView(view) {
  currentView = view;
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  const el = document.getElementById(`view-${view}`);
  if (el) el.classList.add("active");
  const showChrome = !!currentTournament();
  document.getElementById("bottomNav").style.display = showChrome ? "flex" : "none";
  document.getElementById("fabTimer").style.display = showChrome ? "block" : "none";
  renderCurrentView();
}

function renderHeader() {
  const t = currentTournament();
  document.getElementById("headerTitle").textContent = t ? t.name : "Turnier-Manager";
  const modeLabels = { group: "Gruppenphase", ko: "KO-System", combo: "Kombi-Modus" };
  document.getElementById("headerSubtitle").textContent = t ? modeLabels[t.mode] + (t.started ? "" : " · Setup") : "";
}

function renderCurrentView() {
  renderHeader();
  if (currentView === "start") renderStart();
  else if (currentView === "setup") renderSetup();
  else if (currentView === "dashboard") renderDashboard();
  else if (currentView === "matches") renderMatches();
  else if (currentView === "tables") renderTables();
}

/* ---------------------------------------------------------------------------
 * Start screen
 * ------------------------------------------------------------------------ */

function renderStart() {
  const wrap = document.getElementById("savedTournaments");
  const list = Object.values(store.tournaments).sort((a, b) => b.updatedAt - a.updatedAt);
  if (list.length === 0) {
    wrap.innerHTML = `<div class="saved-empty">Noch keine gespeicherten Turniere.</div>`;
    return;
  }
  const modeLabels = { group: "Gruppenphase", ko: "KO-System", combo: "Kombi-Modus" };
  wrap.innerHTML = `<div class="section-heading-row"><label>Gespeicherte Turniere</label></div>` + list.map(t => `
    <div class="saved-item" data-open="${t.id}">
      <div class="saved-item-info">
        <div class="saved-item-name">${escapeHtml(t.name)}</div>
        <div class="saved-item-meta">${modeLabels[t.mode]} · ${new Date(t.updatedAt).toLocaleDateString("de-DE")}</div>
      </div>
      <button class="icon-remove" data-delete="${t.id}" title="Löschen">🗑</button>
    </div>
  `).join("");

  wrap.querySelectorAll("[data-open]").forEach(el => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-delete]")) return;
      store.currentId = el.dataset.open;
      persist();
      switchView(currentTournament().started ? "dashboard" : "setup");
    });
  });
  wrap.querySelectorAll("[data-delete]").forEach(el => {
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (confirm("Dieses Turnier wirklich löschen?")) {
        delete store.tournaments[el.dataset.delete];
        if (store.currentId === el.dataset.delete) store.currentId = null;
        persist();
        renderStart();
      }
    });
  });
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

/* ---------------------------------------------------------------------------
 * Setup view
 * ------------------------------------------------------------------------ */

const MODE_OPTIONS = [
  { id: "group", title: "Gruppenphase", desc: "Jeder gegen jeden pro Gruppe, automatische Tabelle." },
  { id: "ko", title: "KO-System", desc: "Direktes Duell, Verlierer scheidet aus, automatisches Bracket." },
  { id: "combo", title: "Kombi-Modus", desc: "Erst Gruppenphase, danach die Besten ins KO-System." },
];

function renderSetup() {
  const t = currentTournament();
  if (!t) return;

  renderHeader();
  document.getElementById("inpTournamentName").value = t.name;
  document.getElementById("inpDefaultMinutes").value = t.defaultTimer.minutes;
  document.getElementById("inpDefaultSeconds").value = t.defaultTimer.seconds;
  document.getElementById("inpQualifyCount").value = t.qualifyCount;

  document.getElementById("modeSelector").innerHTML = MODE_OPTIONS.map(m => `
    <div class="mode-option ${t.mode === m.id ? "selected" : ""}" data-mode="${m.id}">
      <div class="mode-option-title">${m.title}</div>
      <div class="mode-option-desc">${m.desc}</div>
    </div>
  `).join("");
  document.getElementById("modeSelector").querySelectorAll("[data-mode]").forEach(el => {
    el.addEventListener("click", () => {
      if (t.started) return;
      t.mode = el.dataset.mode;
      touch(t);
      renderSetup();
    });
  });

  document.getElementById("qualifyField").classList.toggle("hidden", t.mode !== "combo");
  document.getElementById("groupsSection").classList.toggle("hidden", t.mode === "ko");
  document.getElementById("koTeamsSection").classList.toggle("hidden", t.mode !== "ko");
  document.getElementById("setupLockedNotice").classList.toggle("hidden", !t.started);

  const inputsDisabled = t.started;
  ["inpTournamentName"].forEach(id => { document.getElementById(id).disabled = false; }); // name always editable

  if (t.mode === "ko") {
    renderKoTeamsSetup(t, inputsDisabled);
  } else {
    renderGroupsSetup(t, inputsDisabled);
  }

  document.getElementById("btnStartTournament").style.display = t.started ? "none" : "block";
}

function renderGroupsSetup(t, disabled) {
  const list = document.getElementById("groupsList");
  list.innerHTML = t.groups.map(g => `
    <div class="group-card" data-group="${g.id}">
      <div class="group-card-header">
        <input class="group-name-input" value="${escapeHtml(g.name)}" data-rename-group="${g.id}" ${disabled ? "disabled" : ""} maxlength="40">
        ${disabled ? "" : `<button class="icon-remove" data-remove-group="${g.id}">🗑</button>`}
      </div>
      <div class="team-rows">
        ${g.teamIds.map(id => `
          <div class="team-row">
            <input value="${escapeHtml(t.teams[id] ? t.teams[id].name : "")}" data-rename-team="${id}" ${disabled ? "disabled" : ""} maxlength="30">
            ${disabled ? "" : `<button class="icon-remove" data-remove-team="${id}">✕</button>`}
          </div>
        `).join("")}
      </div>
      ${disabled ? "" : `<button class="btn btn-ghost btn-add-team" data-add-team="${g.id}">+ Team hinzufügen</button>`}
    </div>
  `).join("") || `<div class="empty-state">Noch keine Gruppen. Lege eine Gruppe an, um Teams einzutragen.</div>`;

  list.querySelectorAll("[data-rename-group]").forEach(el => {
    el.addEventListener("input", () => {
      const g = t.groups.find(g => g.id === el.dataset.renameGroup);
      g.name = el.value;
      touch(t);
    });
  });
  list.querySelectorAll("[data-rename-team]").forEach(el => {
    el.addEventListener("input", () => {
      t.teams[el.dataset.renameTeam].name = el.value;
      touch(t);
    });
  });
  list.querySelectorAll("[data-remove-group]").forEach(el => {
    el.addEventListener("click", () => {
      if (confirm("Gruppe inkl. Teams löschen?")) { removeGroup(t, el.dataset.removeGroup); touch(t); renderSetup(); }
    });
  });
  list.querySelectorAll("[data-remove-team]").forEach(el => {
    el.addEventListener("click", () => { removeTeam(t, el.dataset.removeTeam); touch(t); renderSetup(); });
  });
  list.querySelectorAll("[data-add-team]").forEach(el => {
    el.addEventListener("click", () => {
      const g = t.groups.find(g => g.id === el.dataset.addTeam);
      addTeamToGroup(t, g.id, `Team ${g.teamIds.length + 1}`);
      touch(t);
      renderSetup();
    });
  });

  document.getElementById("btnAddGroup").style.display = disabled ? "none" : "block";
  document.getElementById("btnShuffleGroups").style.display = disabled ? "none" : "inline-block";
}

function renderKoTeamsSetup(t, disabled) {
  const list = document.getElementById("koTeamsList");
  const teams = allKoTeams(t);
  list.innerHTML = teams.map(team => `
    <div class="team-row">
      <input value="${escapeHtml(team.name)}" data-rename-team="${team.id}" ${disabled ? "disabled" : ""} maxlength="30">
      ${disabled ? "" : `<button class="icon-remove" data-remove-team="${team.id}">✕</button>`}
    </div>
  `).join("") || `<div class="empty-state">Noch keine Teams. Füge Teams hinzu, um das KO-Bracket zu erstellen.</div>`;

  list.querySelectorAll("[data-rename-team]").forEach(el => {
    el.addEventListener("input", () => { t.teams[el.dataset.renameTeam].name = el.value; touch(t); });
  });
  list.querySelectorAll("[data-remove-team]").forEach(el => {
    el.addEventListener("click", () => { removeTeam(t, el.dataset.removeTeam); touch(t); renderSetup(); });
  });

  document.getElementById("btnAddKoTeam").style.display = disabled ? "none" : "block";
  document.getElementById("btnShuffleKo").style.display = disabled ? "none" : "inline-block";
}

/* ---------------------------------------------------------------------------
 * Matches view
 * ------------------------------------------------------------------------ */

function renderMatches() {
  const t = currentTournament();
  if (!t) return;
  const content = document.getElementById("matchesContent");
  const banner = document.getElementById("comboBanner");

  if (!t.started) {
    content.innerHTML = `<div class="empty-state">Turnier wurde noch nicht gestartet. Gehe zu Setup und klicke auf „Turnier starten“.</div>`;
    banner.classList.add("hidden");
    return;
  }

  let bannerShown = false;
  if (t.mode === "combo" && !t.koRound1) {
    banner.classList.remove("hidden");
    bannerShown = true;
    if (groupStageComplete(t)) {
      banner.innerHTML = `🏁 Gruppenphase beendet!<br><button id="btnGenKo" class="btn btn-primary">KO-Phase generieren</button>`;
    } else {
      banner.innerHTML = `⏳ Gruppenphase läuft. Nach Abschluss aller Spiele kann die KO-Phase generiert werden.`;
    }
  }
  if (!bannerShown) banner.classList.add("hidden");

  let html = "";

  if (t.mode === "group" || (t.mode === "combo" && !t.koRound1)) {
    t.groups.forEach(g => {
      const matchesByRound = {};
      t.groupMatches.filter(m => m.groupId === g.id).forEach(m => {
        (matchesByRound[m.round] = matchesByRound[m.round] || []).push(m);
      });
      Object.keys(matchesByRound).sort((a, b) => a - b).forEach(round => {
        html += `<div class="round-heading">${escapeHtml(g.name)} · Runde ${round}</div>`;
        matchesByRound[round].forEach(m => { html += renderGroupMatchRow(t, m); });
      });
    });
  }

  if (t.mode === "ko" || (t.mode === "combo" && t.koRound1)) {
    const { rounds, totalRounds } = computeBracket(t);
    rounds.forEach((roundMatches, rIdx) => {
      html += `<div class="round-heading">${roundLabel(rIdx, totalRounds)}</div>`;
      roundMatches.forEach((m, mIdx) => { html += renderKoMatchRow(t, m, rIdx, mIdx, roundMatches.length); });
    });
  }

  content.innerHTML = html || `<div class="empty-state">Keine Spiele vorhanden.</div>`;

  content.querySelectorAll("[data-open-group-match]").forEach(el => {
    el.addEventListener("click", () => openMatchModal(el.dataset.openGroupMatch, "group"));
  });
  content.querySelectorAll("[data-open-ko-match]").forEach(el => {
    el.addEventListener("click", () => openMatchModal(el.dataset.openKoMatch, "ko"));
  });

  const genBtn = document.getElementById("btnGenKo");
  if (genBtn) {
    genBtn.addEventListener("click", () => {
      if (generateKoFromGroups(t)) { touch(t); renderMatches(); showToast("KO-Phase generiert!"); }
    });
  }
}

function renderGroupMatchRow(t, m) {
  const teamA = t.teams[m.teamA], teamB = t.teams[m.teamB];
  const nameA = teamA ? teamA.name : "?", nameB = teamB ? teamB.name : "?";
  return `
    <div class="match-row ${m.played ? "played" : ""}" data-open-group-match="${m.id}">
      <div class="match-teams">
        <div class="match-team-name ${m.played && m.scoreA > m.scoreB ? "winner" : ""}"><span>${escapeHtml(nameA)}</span>${m.played ? `<span class="match-score-badge">${m.scoreA}</span>` : ""}</div>
        <div class="match-vs-sep">vs</div>
        <div class="match-team-name ${m.played && m.scoreB > m.scoreA ? "winner" : ""}"><span>${escapeHtml(nameB)}</span>${m.played ? `<span class="match-score-badge">${m.scoreB}</span>` : ""}</div>
      </div>
      ${m.played ? "" : `<div class="match-cta">Eintragen</div>`}
    </div>
  `;
}

function renderKoMatchRow(t, m, rIdx, mIdx, roundSize) {
  if (m.isBye) {
    const only = m.teamA !== null ? t.teams[m.teamA] : (m.teamB !== null ? t.teams[m.teamB] : null);
    return `
      <div class="match-row bye">
        <div class="match-teams">
          <div class="match-team-name winner">${only ? escapeHtml(only.name) : "?"} <span class="match-score-badge">Freilos</span></div>
        </div>
      </div>
    `;
  }
  if (m.teamA === null || m.teamB === null) {
    return `
      <div class="match-row bye">
        <div class="match-teams"><div class="match-team-name">Wartet auf vorherige Runde…</div></div>
      </div>
    `;
  }
  const teamA = t.teams[m.teamA], teamB = t.teams[m.teamB];
  const nameA = teamA ? teamA.name : "?", nameB = teamB ? teamB.name : "?";
  return `
    <div class="match-row ${m.played ? "played" : ""}" data-open-ko-match="${rIdx}-${mIdx}">
      <div class="match-teams">
        <div class="match-team-name ${m.winner === m.teamA ? "winner" : ""}"><span>${escapeHtml(nameA)}</span>${m.played ? `<span class="match-score-badge">${m.scoreA}</span>` : ""}</div>
        <div class="match-vs-sep">vs</div>
        <div class="match-team-name ${m.winner === m.teamB ? "winner" : ""}"><span>${escapeHtml(nameB)}</span>${m.played ? `<span class="match-score-badge">${m.scoreB}</span>` : ""}</div>
      </div>
      ${m.played ? "" : `<div class="match-cta">Eintragen</div>`}
    </div>
  `;
}

/* ---------------------------------------------------------------------------
 * Match modal (score entry + inline timer)
 * ------------------------------------------------------------------------ */

let modalScoreA = 0;
let modalScoreB = 0;

function openMatchModal(matchRef, phase) {
  const t = currentTournament();
  openMatchPhase = phase;
  let teamA, teamB, existingA = 0, existingB = 0, isKoLocked = false;

  if (phase === "group") {
    const m = t.groupMatches.find(m => m.id === matchRef);
    openMatchId = m.id;
    teamA = t.teams[m.teamA]; teamB = t.teams[m.teamB];
    existingA = m.scoreA ?? 0; existingB = m.scoreB ?? 0;
  } else {
    const [rIdx, mIdx] = matchRef.split("-").map(Number);
    const { rounds } = computeBracket(t);
    const m = rounds[rIdx][mIdx];
    if (m.teamA === null || m.teamB === null || m.isBye) return;
    openMatchId = matchRef;
    teamA = t.teams[m.teamA]; teamB = t.teams[m.teamB];
    existingA = m.scoreA ?? 0; existingB = m.scoreB ?? 0;
  }

  modalScoreA = existingA;
  modalScoreB = existingB;

  const content = document.getElementById("matchModalContent");
  content.innerHTML = `
    <div class="score-entry-title">Ergebnis eintragen</div>
    <div class="score-entry-row">
      <div class="score-team-name">${escapeHtml(teamA.name)}</div>
      <div class="score-stepper">
        <button class="score-stepper-btn" id="scoreAUp">+</button>
        <input type="number" min="0" class="score-value" id="scoreAValue" value="${modalScoreA}">
        <button class="score-stepper-btn" id="scoreADown">−</button>
      </div>
    </div>
    <div class="score-vs-label" style="text-align:center;margin-bottom:10px;">:</div>
    <div class="score-entry-row">
      <div class="score-team-name">${escapeHtml(teamB.name)}</div>
      <div class="score-stepper">
        <button class="score-stepper-btn" id="scoreBUp">+</button>
        <input type="number" min="0" class="score-value" id="scoreBValue" value="${modalScoreB}">
        <button class="score-stepper-btn" id="scoreBDown">−</button>
      </div>
    </div>
    <div class="modal-timer-inline">
      <div class="timer-display" id="inlineTimerDisplay">${formatTime(t.defaultTimer.minutes * 60 + t.defaultTimer.seconds)}</div>
      <div class="modal-actions-row">
        <button class="btn btn-outline btn-sm" id="btnInlineTimerStart">▶️ Timer Start</button>
        <button class="btn btn-outline btn-sm" id="btnInlineTimerPause">⏸️ Pause</button>
        <button class="btn btn-outline btn-sm" id="btnInlineTimerReset">🔄 Reset</button>
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-primary btn-xl" id="btnSaveScore">✅ Speichern</button>
      ${existingA || existingB ? `<button class="btn btn-outline" id="btnUndoScore">Ergebnis zurücksetzen</button>` : ""}
    </div>
  `;

  document.getElementById("scoreAUp").addEventListener("click", () => { modalScoreA++; syncScoreInputs(); });
  document.getElementById("scoreADown").addEventListener("click", () => { modalScoreA = Math.max(0, modalScoreA - 1); syncScoreInputs(); });
  document.getElementById("scoreBUp").addEventListener("click", () => { modalScoreB++; syncScoreInputs(); });
  document.getElementById("scoreBDown").addEventListener("click", () => { modalScoreB = Math.max(0, modalScoreB - 1); syncScoreInputs(); });
  document.getElementById("scoreAValue").addEventListener("input", (e) => { modalScoreA = Math.max(0, parseInt(e.target.value, 10) || 0); });
  document.getElementById("scoreBValue").addEventListener("input", (e) => { modalScoreB = Math.max(0, parseInt(e.target.value, 10) || 0); });

  document.getElementById("btnInlineTimerStart").addEventListener("click", () => startTimer());
  document.getElementById("btnInlineTimerPause").addEventListener("click", () => pauseTimer());
  document.getElementById("btnInlineTimerReset").addEventListener("click", () => resetTimer());
  syncInlineTimerDisplay();

  document.getElementById("btnSaveScore").addEventListener("click", () => saveMatchScore(phase, matchRef, teamA, teamB));
  const undoBtn = document.getElementById("btnUndoScore");
  if (undoBtn) undoBtn.addEventListener("click", () => undoMatchScore(phase, matchRef));

  openModal("matchModal");
}

function syncScoreInputs() {
  document.getElementById("scoreAValue").value = modalScoreA;
  document.getElementById("scoreBValue").value = modalScoreB;
}

function saveMatchScore(phase, matchRef, teamA, teamB) {
  const t = currentTournament();
  if (phase === "ko" && modalScoreA === modalScoreB) {
    showToast("Im KO-System ist kein Unentschieden möglich.");
    return;
  }
  if (phase === "group") {
    const m = t.groupMatches.find(m => m.id === matchRef);
    m.scoreA = modalScoreA; m.scoreB = modalScoreB; m.played = true;
  } else {
    const [rIdx, mIdx] = matchRef.split("-").map(Number);
    t.koResults[`r${rIdx}-m${mIdx}`] = { scoreA: modalScoreA, scoreB: modalScoreB };
    updateEliminatedFlags(t);
  }
  touch(t);
  closeModal("matchModal");
  renderCurrentView();
  showToast("Ergebnis gespeichert!");
}

function undoMatchScore(phase, matchRef) {
  const t = currentTournament();
  if (phase === "group") {
    const m = t.groupMatches.find(m => m.id === matchRef);
    m.scoreA = null; m.scoreB = null; m.played = false;
  } else {
    const [rIdx, mIdx] = matchRef.split("-").map(Number);
    delete t.koResults[`r${rIdx}-m${mIdx}`];
    updateEliminatedFlags(t);
  }
  touch(t);
  closeModal("matchModal");
  renderCurrentView();
}

/* ---------------------------------------------------------------------------
 * Dashboard view
 * ------------------------------------------------------------------------ */

function findNextMatch(t) {
  if (t.mode === "group" || (t.mode === "combo" && !t.koRound1)) {
    const m = t.groupMatches.find(m => !m.played);
    if (!m) return null;
    const g = t.groups.find(g => g.id === m.groupId);
    return { label: `${g ? g.name : ""} · Runde ${m.round}`, teamA: t.teams[m.teamA], teamB: t.teams[m.teamB], ref: m.id, phase: "group" };
  }
  if (t.mode === "ko" || (t.mode === "combo" && t.koRound1)) {
    const { rounds, totalRounds } = computeBracket(t);
    for (let r = 0; r < rounds.length; r++) {
      for (let mIdx = 0; mIdx < rounds[r].length; mIdx++) {
        const m = rounds[r][mIdx];
        if (!m.isBye && m.teamA !== null && m.teamB !== null && !m.played) {
          return { label: roundLabel(r, totalRounds), teamA: t.teams[m.teamA], teamB: t.teams[m.teamB], ref: `${r}-${mIdx}`, phase: "ko" };
        }
      }
    }
  }
  return null;
}

function findRecentResults(t, limit) {
  const results = [];
  t.groupMatches.filter(m => m.played).forEach(m => {
    const g = t.groups.find(g => g.id === m.groupId);
    results.push({ text: `${t.teams[m.teamA]?.name} ${m.scoreA}:${m.scoreB} ${t.teams[m.teamB]?.name}`, meta: g ? g.name : "" });
  });
  if (t.koRound1) {
    const { rounds } = computeBracket(t);
    rounds.forEach(roundMatches => {
      roundMatches.forEach(m => {
        if (m.played && !m.isBye) {
          results.push({ text: `${t.teams[m.teamA]?.name} ${m.scoreA}:${m.scoreB} ${t.teams[m.teamB]?.name}`, meta: "KO" });
        }
      });
    });
  }
  return results.slice(-limit).reverse();
}

function renderDashboard() {
  const t = currentTournament();
  const el = document.getElementById("dashboardContent");
  if (!t) { el.innerHTML = ""; return; }

  if (!t.started) {
    el.innerHTML = `<div class="empty-state">Turnier noch nicht gestartet.<br><br>Gehe zu <strong>Setup</strong>, um Gruppen/Teams anzulegen und das Turnier zu starten.</div>`;
    return;
  }

  let html = "";

  const champion = (t.mode === "ko" || t.mode === "combo") ? koChampion(t) : null;
  if (champion) {
    html += `<div class="card champion-card"><div class="champion-emoji">🏆</div><div>Turniersieger</div><div class="champion-name">${escapeHtml(champion.name)}</div></div>`;
  }

  const next = findNextMatch(t);
  if (next) {
    html += `
      <div class="card next-match-card" id="nextMatchCard">
        <div class="card-title">Nächstes Spiel</div>
        <div class="next-match-meta">${escapeHtml(next.label)}</div>
        <div class="next-match-teams">${escapeHtml(next.teamA?.name || "?")}<div class="next-match-vs">vs</div>${escapeHtml(next.teamB?.name || "?")}</div>
        <button class="btn btn-block" style="background:#fff;color:var(--color-primary);" id="btnPlayNext">Jetzt eintragen</button>
      </div>
    `;
  } else if (!champion) {
    html += `<div class="card"><div class="card-title">Status</div>Alle aktuell möglichen Spiele sind eingetragen.</div>`;
  }

  const recent = findRecentResults(t, 5);
  html += `<div class="card"><div class="card-title">Zuletzt gespielt</div>`;
  html += recent.length ? `<ul class="list-simple">${recent.map(r => `<li><span>${escapeHtml(r.text)}</span><span>${escapeHtml(r.meta)}</span></li>`).join("")}</ul>` : `<div class="empty-state" style="padding:10px;">Noch keine Ergebnisse.</div>`;
  html += `</div>`;

  if (t.mode === "ko" || (t.mode === "combo" && t.koRound1)) {
    const eliminated = Object.values(t.teams).filter(team => team.eliminated);
    html += `<div class="card"><div class="card-title">Bereits ausgeschieden</div>`;
    html += eliminated.length ? `<ul class="list-simple">${eliminated.map(team => `<li>${escapeHtml(team.name)}<span class="tag-eliminated">Raus</span></li>`).join("")}</ul>` : `<div class="empty-state" style="padding:10px;">Noch niemand ausgeschieden.</div>`;
    html += `</div>`;
  }

  const totalMatches = t.groupMatches.length + (t.koRound1 ? computeBracket(t).rounds.flat().filter(m => !m.isBye).length : 0);
  const playedMatches = t.groupMatches.filter(m => m.played).length + (t.koRound1 ? computeBracket(t).rounds.flat().filter(m => !m.isBye && m.played).length : 0);
  const teamCount = Object.keys(t.teams).length;
  html += `
    <div class="card">
      <div class="card-title">Statistik</div>
      <div class="stat-grid">
        <div class="stat-box"><div class="stat-num">${teamCount}</div><div class="stat-label">Teams</div></div>
        <div class="stat-box"><div class="stat-num">${playedMatches}/${totalMatches}</div><div class="stat-label">Spiele</div></div>
        <div class="stat-box"><div class="stat-num">${t.groups.length}</div><div class="stat-label">Gruppen</div></div>
      </div>
    </div>
  `;

  el.innerHTML = html;

  const playBtn = document.getElementById("btnPlayNext");
  if (playBtn && next) playBtn.addEventListener("click", () => openMatchModal(next.ref, next.phase));
}

/* ---------------------------------------------------------------------------
 * Tables / bracket view
 * ------------------------------------------------------------------------ */

function renderTables() {
  const t = currentTournament();
  const content = document.getElementById("tablesContent");
  const roundTabs = document.getElementById("roundTabs");
  if (!t || !t.started) {
    content.innerHTML = `<div class="empty-state">Turnier noch nicht gestartet.</div>`;
    roundTabs.classList.add("hidden");
    return;
  }

  const showKo = t.mode === "ko" || (t.mode === "combo" && t.koRound1);
  const showGroups = t.mode === "group" || (t.mode === "combo" && !t.koRound1) || (t.mode === "combo" && t.koRound1);

  if (showKo) {
    const { rounds, totalRounds } = computeBracket(t);
    roundTabs.classList.remove("hidden");
    if (activeRoundTabIndex >= rounds.length) activeRoundTabIndex = rounds.length - 1;
    roundTabs.innerHTML = rounds.map((roundMatches, idx) => {
      const done = roundMatches.every(m => m.played);
      return `<button class="round-tab ${idx === activeRoundTabIndex ? "active" : ""} ${done ? "done" : ""}" data-round-tab="${idx}">${roundLabel(idx, totalRounds)}</button>`;
    }).join("");
    roundTabs.querySelectorAll("[data-round-tab]").forEach(el => {
      el.addEventListener("click", () => { activeRoundTabIndex = Number(el.dataset.roundTab); renderTables(); });
    });

    let html = "";
    if (t.mode === "combo") html += renderGroupTablesHtml(t, false);
    const rIdx = activeRoundTabIndex;
    html += `<div class="bracket-round-title">${roundLabel(rIdx, totalRounds)}</div>`;
    rounds[rIdx].forEach(m => { html += renderBracketMatchCard(t, m); });
    content.innerHTML = html;
  } else if (showGroups) {
    roundTabs.classList.add("hidden");
    content.innerHTML = renderGroupTablesHtml(t, t.mode === "combo");
  } else {
    roundTabs.classList.add("hidden");
    content.innerHTML = `<div class="empty-state">Keine Daten vorhanden.</div>`;
  }
}

function renderGroupTablesHtml(t, highlightQualify) {
  if (t.groups.length === 0) return "";
  return t.groups.map(g => {
    const standings = computeStandings(t, g.id);
    return `
      <div class="group-table-wrap">
        <div class="group-table-title">${escapeHtml(g.name)}</div>
        <table class="standings">
          <thead><tr><th>Team</th><th>Sp</th><th>S</th><th>U</th><th>N</th><th>Tore</th><th>Diff</th><th>Pkt</th></tr></thead>
          <tbody>
            ${standings.map((row, idx) => `
              <tr class="${highlightQualify && idx < t.qualifyCount ? "qualify" : ""}">
                <td>${escapeHtml(row.name)}</td>
                <td>${row.played}</td><td>${row.wins}</td><td>${row.draws}</td><td>${row.losses}</td>
                <td>${row.gf}:${row.ga}</td><td>${row.gf - row.ga}</td><td><strong>${row.points}</strong></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `;
  }).join("");
}

function renderBracketMatchCard(t, m) {
  if (m.isBye) {
    const only = m.teamA !== null ? t.teams[m.teamA] : (m.teamB !== null ? t.teams[m.teamB] : null);
    return `<div class="bracket-match bye"><div class="match-team-name winner">${only ? escapeHtml(only.name) : "?"} <span>Freilos</span></div></div>`;
  }
  if (m.teamA === null || m.teamB === null) {
    return `<div class="bracket-match bye"><div class="match-team-name">Wartet auf vorherige Runde…</div></div>`;
  }
  const teamA = t.teams[m.teamA], teamB = t.teams[m.teamB];
  return `
    <div class="bracket-match" data-open-ko-match="${m.key}">
      <div class="match-team-name ${m.winner === m.teamA ? "winner" : ""}"><span>${escapeHtml(teamA?.name || "?")}</span>${m.played ? `<span class="match-score-badge">${m.scoreA}</span>` : ""}</div>
      <div class="match-vs-sep">vs</div>
      <div class="match-team-name ${m.winner === m.teamB ? "winner" : ""}"><span>${escapeHtml(teamB?.name || "?")}</span>${m.played ? `<span class="match-score-badge">${m.scoreB}</span>` : ""}</div>
    </div>
  `;
}

/* Bracket cards on Tabelle view are tappable too */
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-open-ko-match]");
  if (el && currentView === "tables") {
    const key = el.dataset.openKoMatch; // "r{r}-m{m}"
    const match = key.match(/^r(\d+)-m(\d+)$/);
    if (match) openMatchModal(`${match[1]}-${match[2]}`, "ko");
  }
});

/* ---------------------------------------------------------------------------
 * Timer engine (shared between FAB timer modal and inline match-modal timer)
 * ------------------------------------------------------------------------ */

const timerState = {
  totalSeconds: 600,
  remaining: 600,
  running: false,
  intervalId: null,
};

function formatTime(totalSeconds) {
  const s = Math.max(0, totalSeconds);
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function initTimerFromDefault() {
  const t = currentTournament();
  if (t) {
    timerState.totalSeconds = t.defaultTimer.minutes * 60 + t.defaultTimer.seconds;
    timerState.remaining = timerState.totalSeconds;
  }
}

function startTimer() {
  if (timerState.running) return;
  if (timerState.remaining <= 0) return;
  timerState.running = true;
  timerState.intervalId = setInterval(() => {
    timerState.remaining--;
    syncAllTimerDisplays();
    if (timerState.remaining <= 0) {
      clearInterval(timerState.intervalId);
      timerState.running = false;
      onTimerExpired();
    }
  }, 1000);
  syncAllTimerDisplays();
}

function pauseTimer() {
  timerState.running = false;
  clearInterval(timerState.intervalId);
  syncAllTimerDisplays();
}

function resetTimer() {
  pauseTimer();
  timerState.remaining = timerState.totalSeconds;
  syncAllTimerDisplays();
}

function syncAllTimerDisplays() {
  const text = formatTime(timerState.remaining);
  const main = document.getElementById("timerDisplay");
  if (main) {
    main.textContent = text;
    main.classList.toggle("warn", timerState.remaining <= 60 && timerState.remaining > 10);
    main.classList.toggle("danger", timerState.remaining <= 10);
  }
  syncInlineTimerDisplay();
}

function syncInlineTimerDisplay() {
  const inline = document.getElementById("inlineTimerDisplay");
  if (inline) {
    inline.textContent = formatTime(timerState.remaining);
    inline.classList.toggle("warn", timerState.remaining <= 60 && timerState.remaining > 10);
    inline.classList.toggle("danger", timerState.remaining <= 10);
  }
}

function onTimerExpired() {
  playBeep();
  if (navigator.vibrate) navigator.vibrate([300, 100, 300, 100, 300]);
  document.getElementById("timerFlash").classList.remove("hidden");
}

let audioCtx = null;
function playBeep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const playTone = (delay) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.value = 880;
      gain.gain.value = 0.3;
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const startAt = audioCtx.currentTime + delay;
      osc.start(startAt);
      osc.stop(startAt + 0.35);
    };
    playTone(0); playTone(0.45); playTone(0.9);
  } catch (e) { /* audio not available */ }
}

/* ---------------------------------------------------------------------------
 * Modal open/close
 * ------------------------------------------------------------------------ */

function openModal(id) { document.getElementById(id).classList.remove("hidden"); }
function closeModal(id) { document.getElementById(id).classList.add("hidden"); }

/* ---------------------------------------------------------------------------
 * Export: PNG (canvas) & PDF (print)
 * ------------------------------------------------------------------------ */

function buildExportRows() {
  const t = currentTournament();
  if (!t) return { title: "", sections: [] };
  const sections = [];

  if (t.mode === "group" || (t.mode === "combo" && !t.koRound1) || t.mode === "combo") {
    t.groups.forEach(g => {
      const standings = computeStandings(t, g.id);
      sections.push({
        type: "table",
        title: g.name,
        header: ["Team", "Sp", "S", "U", "N", "Tore", "Diff", "Pkt"],
        rows: standings.map((row, idx) => [
          row.name, row.played, row.wins, row.draws, row.losses, `${row.gf}:${row.ga}`, row.gf - row.ga, row.points,
        ]),
      });
    });
  }
  if (t.mode === "ko" || (t.mode === "combo" && t.koRound1)) {
    const { rounds, totalRounds } = computeBracket(t);
    rounds.forEach((roundMatches, rIdx) => {
      sections.push({
        type: "bracket",
        title: roundLabel(rIdx, totalRounds),
        matches: roundMatches.map(m => ({
          nameA: m.teamA !== null ? t.teams[m.teamA]?.name : (m.isBye ? "—" : "?"),
          nameB: m.teamB !== null ? t.teams[m.teamB]?.name : (m.isBye ? "—" : "?"),
          scoreA: m.scoreA, scoreB: m.scoreB, isBye: m.isBye, played: m.played,
        })),
      });
    });
  }
  return { title: t.name, sections };
}

function exportPng() {
  const { title, sections } = buildExportRows();
  const padding = 24;
  const rowHeight = 30;
  const width = 640;
  let height = padding * 2 + 50;
  sections.forEach(s => {
    height += 40;
    if (s.type === "table") height += (s.rows.length + 1) * rowHeight;
    if (s.type === "bracket") height += s.matches.length * rowHeight * 1.6;
  });

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  let y = padding;
  ctx.fillStyle = "#1b7a43";
  ctx.font = "bold 22px sans-serif";
  ctx.fillText(`🏆 ${title}`, padding, y + 24);
  y += 50;

  sections.forEach(s => {
    ctx.fillStyle = "#1a2420";
    ctx.font = "bold 16px sans-serif";
    ctx.fillText(s.title, padding, y + 16);
    y += 32;

    if (s.type === "table") {
      const colWidths = [180, 40, 40, 40, 40, 70, 60, 60];
      let x = padding;
      ctx.font = "bold 12px sans-serif";
      ctx.fillStyle = "#61706a";
      s.header.forEach((h, i) => { ctx.fillText(h, x, y); x += colWidths[i]; });
      y += 8;
      ctx.strokeStyle = "#dde4e0";
      ctx.beginPath(); ctx.moveTo(padding, y); ctx.lineTo(width - padding, y); ctx.stroke();
      y += 20;
      ctx.font = "14px sans-serif";
      ctx.fillStyle = "#1a2420";
      s.rows.forEach(row => {
        x = padding;
        row.forEach((cell, i) => { ctx.fillText(String(cell), x, y); x += colWidths[i]; });
        y += rowHeight;
      });
      y += 10;
    } else if (s.type === "bracket") {
      ctx.font = "14px sans-serif";
      s.matches.forEach(m => {
        ctx.fillStyle = "#1a2420";
        const scoreText = m.played ? `${m.scoreA ?? ""}:${m.scoreB ?? ""}` : (m.isBye ? "Freilos" : "offen");
        ctx.fillText(`${m.nameA}  vs  ${m.nameB}`, padding, y);
        ctx.fillStyle = "#1b7a43";
        ctx.font = "bold 14px sans-serif";
        ctx.fillText(scoreText, width - padding - 80, y);
        ctx.font = "14px sans-serif";
        y += rowHeight * 1.6;
      });
      y += 4;
    }
  });

  canvas.toBlob(blob => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.replace(/[^a-z0-9]+/gi, "_")}_stand.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
  showToast("PNG wird heruntergeladen…");
}

function exportPdf() {
  const { title, sections } = buildExportRows();
  const printArea = document.getElementById("printArea");
  let html = `<h1>🏆 ${escapeHtml(title)}</h1>`;
  sections.forEach(s => {
    html += `<h2>${escapeHtml(s.title)}</h2>`;
    if (s.type === "table") {
      html += `<table><thead><tr>${s.header.map(h => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>`;
      s.rows.forEach(row => { html += `<tr>${row.map(c => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`; });
      html += `</tbody></table>`;
    } else if (s.type === "bracket") {
      html += `<table><thead><tr><th>Team A</th><th>Team B</th><th>Ergebnis</th></tr></thead><tbody>`;
      s.matches.forEach(m => {
        const scoreText = m.played ? `${m.scoreA ?? ""}:${m.scoreB ?? ""}` : (m.isBye ? "Freilos" : "offen");
        html += `<tr><td>${escapeHtml(m.nameA)}</td><td>${escapeHtml(m.nameB)}</td><td>${escapeHtml(scoreText)}</td></tr>`;
      });
      html += `</tbody></table>`;
    }
  });
  printArea.innerHTML = html;
  window.print();
}

/* ---------------------------------------------------------------------------
 * Event wiring
 * ------------------------------------------------------------------------ */

function wireEvents() {
  document.getElementById("btnHome").addEventListener("click", () => {
    store.currentId = null;
    persist();
    switchView("start");
  });

  document.getElementById("btnNewTournament").addEventListener("click", () => {
    const t = createTournament("Neues Turnier");
    store.tournaments[t.id] = t;
    store.currentId = t.id;
    persist();
    switchView("setup");
  });

  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.getElementById("inpTournamentName").addEventListener("input", (e) => {
    const t = currentTournament(); if (!t) return;
    t.name = e.target.value; touch(t); renderHeader();
  });

  document.getElementById("inpQualifyCount").addEventListener("input", (e) => {
    const t = currentTournament(); if (!t) return;
    t.qualifyCount = Math.max(1, parseInt(e.target.value, 10) || 1); touch(t);
  });

  document.getElementById("inpDefaultMinutes").addEventListener("input", (e) => {
    const t = currentTournament(); if (!t) return;
    t.defaultTimer.minutes = Math.max(0, parseInt(e.target.value, 10) || 0); touch(t);
  });
  document.getElementById("inpDefaultSeconds").addEventListener("input", (e) => {
    const t = currentTournament(); if (!t) return;
    t.defaultTimer.seconds = Math.max(0, Math.min(59, parseInt(e.target.value, 10) || 0)); touch(t);
  });

  document.getElementById("btnAddGroup").addEventListener("click", () => {
    const t = currentTournament(); if (!t) return;
    addGroup(t, `Gruppe ${String.fromCharCode(65 + t.groups.length)}`);
    touch(t); renderSetup();
  });

  document.getElementById("btnAddKoTeam").addEventListener("click", () => {
    const t = currentTournament(); if (!t) return;
    addKoTeam(t, `Team ${allKoTeams(t).length + 1}`);
    touch(t); renderSetup();
  });

  document.getElementById("btnShuffleGroups").addEventListener("click", () => {
    const t = currentTournament(); if (!t) return;
    if (t.groups.length === 0) { showToast("Erst Gruppen anlegen."); return; }
    const allTeamIds = shuffleArray(t.groups.flatMap(g => g.teamIds));
    t.groups.forEach(g => { g.teamIds = []; });
    allTeamIds.forEach((id, idx) => {
      const g = t.groups[idx % t.groups.length];
      g.teamIds.push(id);
      t.teams[id].groupId = g.id;
    });
    touch(t); renderSetup();
    showToast("Teams neu verteilt!");
  });

  document.getElementById("btnShuffleKo").addEventListener("click", () => {
    showToast("Die Paarungen werden beim Turnierstart zufällig ausgelost.");
  });

  document.getElementById("btnResetTournament").addEventListener("click", () => {
    const t = currentTournament(); if (!t) return;
    if (!confirm("Turnier wirklich zurücksetzen? Alle Ergebnisse und Paarungen gehen verloren.")) return;
    t.started = false;
    t.groupMatches = [];
    t.koRound1 = null;
    t.koResults = {};
    t.koStartedFromCombo = false;
    Object.values(t.teams).forEach(team => { team.eliminated = false; });
    touch(t);
    renderSetup();
    showToast("Turnier zurückgesetzt.");
  });

  document.getElementById("btnStartTournament").addEventListener("click", () => {
    const t = currentTournament(); if (!t) return;
    if (t.mode === "ko") {
      const teams = allKoTeams(t);
      if (teams.length < 2) { showToast("Mindestens 2 Teams nötig."); return; }
      t.koRound1 = buildKoRound1(teams.map(team => team.id));
      t.koResults = {};
    } else {
      if (t.groups.length === 0 || t.groups.some(g => g.teamIds.length < 2)) {
        showToast("Jede Gruppe braucht mindestens 2 Teams.");
        return;
      }
      generateGroupMatches(t);
    }
    t.started = true;
    touch(t);
    initTimerFromDefault();
    switchView("dashboard");
    showToast("Turnier gestartet!");
  });

  document.getElementById("fabTimer").addEventListener("click", () => {
    initTimerFromDefault();
    const t = currentTournament();
    document.getElementById("timerSetMinutes").value = t.defaultTimer.minutes;
    document.getElementById("timerSetSeconds").value = t.defaultTimer.seconds;
    syncAllTimerDisplays();
    openModal("timerModal");
  });

  document.getElementById("btnTimerApply").addEventListener("click", () => {
    const min = Math.max(0, parseInt(document.getElementById("timerSetMinutes").value, 10) || 0);
    const sec = Math.max(0, Math.min(59, parseInt(document.getElementById("timerSetSeconds").value, 10) || 0));
    pauseTimer();
    timerState.totalSeconds = min * 60 + sec;
    timerState.remaining = timerState.totalSeconds;
    syncAllTimerDisplays();
  });

  document.getElementById("btnTimerStart").addEventListener("click", startTimer);
  document.getElementById("btnTimerPause").addEventListener("click", pauseTimer);
  document.getElementById("btnTimerReset").addEventListener("click", resetTimer);

  document.getElementById("btnDismissFlash").addEventListener("click", () => {
    document.getElementById("timerFlash").classList.add("hidden");
  });

  document.querySelectorAll("[data-close]").forEach(btn => {
    btn.addEventListener("click", () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll(".modal-overlay").forEach(overlay => {
    overlay.addEventListener("click", (e) => { if (e.target === overlay) overlay.classList.add("hidden"); });
  });

  document.getElementById("btnExportPng").addEventListener("click", exportPng);
  document.getElementById("btnExportPdf").addEventListener("click", exportPdf);
}

/* ---------------------------------------------------------------------------
 * Boot
 * ------------------------------------------------------------------------ */

function boot() {
  wireEvents();
  if (store.currentId && store.tournaments[store.currentId]) {
    const t = store.tournaments[store.currentId];
    initTimerFromDefault();
    switchView(t.started ? "dashboard" : "setup");
  } else {
    switchView("start");
  }
}

document.addEventListener("DOMContentLoaded", boot);
