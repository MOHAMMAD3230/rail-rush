/* Rail Rush — Line Simulator
   A train driving simulation with realistic traction and braking: mass, a
   tractive-effort curve, Davis resistance, notched power/brake handles and
   air-brake pipe lag. Block signalling with a second train, a timetable with
   late-running penalties, and station duties with boarding and alighting. */
(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  /* ---------------- constants ---------------- */

  const W = 960;
  const H = 540;

  const PPM = 2.8;            // pixels per metre
  const RAIL_Y = 404;         // y of the rail head
  const FRONT_X = 170;        // screen x of the train's front
  const TRAIN_LEN = 58;       // metres: loco + 2 carriages
  const LOCO_LEN = 18;
  const CAR_LEN = 20;
  const CAPACITY = 60;

  /* --- traction and braking --- */

  const MASS = 180000;        // kg (180 tonnes)
  const TE_MAX = 130000;      // N, tractive effort at low speed
  const POWER = 1800000;      // W, constant power above base speed
  const BRAKE_DECEL = 1.6;    // m/s^2 at full service brake
  const LINE_SPEED = 33;      // m/s (~119 km/h) booked line speed
  const VMAX = 42;            // m/s hard ceiling, reachable running away downhill
  const GRAVITY = 9.81;
  const VSCALE = 2.2;         // vertical exaggeration of the drawn gradient
  const NOTCHES = 8;          // power and brake handle positions

  // Davis resistance: A + Bv + Cv^2
  const RES_A = 2200;
  const RES_B = 26;
  const RES_C = 7.5;

  // air brake pipe: applies quickly, releases slowly
  const PIPE_APPLY = 1 / 1.1;
  const PIPE_RELEASE = 1 / 3.6;

  const PLATFORM_LEN = 120;   // metres
  const STOP_OFFSET = 30;     // stop marker, metres into the platform
  const STOP_TOLERANCE = 12;  // metres either side of the marker

  const STATION_NAMES = ['Ashford', 'Brookvale', 'Cedar Hill', 'Dunmore', 'Elmsworth', 'Fairholt'];
  const FIRST_STATION = 520;
  const STATION_GAP = 900;
  const RUN_END_PAD = 420;

  const SCHED_BASE = 70;      // scheduled arrival at the first station, seconds
  const SCHED_STEP = 68;      // and every station after that
  const LATE_GRACE = 2;       // seconds late before penalties start
  const LATE_RATE = 5;        // points per second late
  const LATE_CAP = 100;       // maximum penalty per station

  const AI_CRUISE = 19;       // m/s
  const AI_ACCEL = 1.2;
  const AI_BRAKE = 2.2;
  const AI_DWELL = 5;         // seconds
  const AI_START = 300;       // metres ahead of the player at the start

  const BEST_KEY = 'railrush.sim.best';

  /* ---------------- dom ---------------- */

  const el = {
    speed: document.getElementById('speed'),
    signalLamp: document.getElementById('signal-lamp'),
    signalText: document.getElementById('signal-text'),
    nextStop: document.getElementById('next-stop'),
    schedule: document.getElementById('schedule'),
    aboard: document.getElementById('aboard'),
    score: document.getElementById('score'),
    overlay: document.getElementById('overlay'),
    menu: document.getElementById('screen-menu'),
    pause: document.getElementById('screen-pause'),
    complete: document.getElementById('screen-complete'),
    completeTitle: document.getElementById('complete-title'),
    finalScore: document.getElementById('final-score'),
    finalDelivered: document.getElementById('final-delivered'),
    finalIncidents: document.getElementById('final-incidents'),
    finalLate: document.getElementById('final-late'),
    newBest: document.getElementById('new-best'),
    toast: document.getElementById('toast'),
    stage: document.getElementById('stage'),
    board: document.getElementById('board'),
    boardBtn: document.getElementById('board-btn'),
    boardClose: document.getElementById('board-close'),
    boardRows: document.getElementById('board-rows'),
    boardFoot: document.getElementById('board-foot'),
    boardClock: document.getElementById('board-clock'),
    boardDoors: document.getElementById('board-doors'),
    stationBtn: document.getElementById('station-btn'),
    breakdown: document.getElementById('breakdown'),
    limit: document.getElementById('limit'),
    hudWarn: document.getElementById('hud-warn'),
    wallet: document.getElementById('wallet'),
    upList: document.getElementById('up-list'),
  };

  /* ---------------- depot upgrades ---------------- */

  const UPGRADES = [
    { id: 'brakes', name: 'Brakes', desc: '+12% braking force', max: 3, cost: [250, 500, 900] },
    { id: 'traction', name: 'Traction', desc: '+10% tractive effort', max: 3, cost: [250, 500, 900] },
    { id: 'cab', name: 'Cab signalling', desc: 'Warns of speed restrictions ahead', max: 1, cost: [400] },
  ];

  let wallet = Number(localStorage.getItem('railrush.wallet') || 0) || 0;
  let owned = {};
  try { owned = JSON.parse(localStorage.getItem('railrush.upgrades') || '{}') || {}; } catch (_) { owned = {}; }

  let effTE = TE_MAX;
  let effBrake = BRAKE_DECEL;

  function applyUpgrades() {
    effTE = TE_MAX * (1 + 0.10 * (owned.traction || 0));
    effBrake = BRAKE_DECEL * (1 + 0.12 * (owned.brakes || 0));
  }

  function saveProgress() {
    localStorage.setItem('railrush.wallet', String(wallet));
    localStorage.setItem('railrush.upgrades', JSON.stringify(owned));
  }

  function renderUpgrades() {
    el.wallet.textContent = String(wallet);
    let html = '';
    for (let i = 0; i < UPGRADES.length; i++) {
      const u = UPGRADES[i];
      const lvl = owned[u.id] || 0;
      const maxed = lvl >= u.max;
      const cost = maxed ? 0 : u.cost[lvl];
      const afford = wallet >= cost;
      html += '<div class="up-row">' +
        '<div class="up-info"><b>' + u.name + '</b><span>' + u.desc + ' · Lv ' + lvl + '/' + u.max + '</span></div>' +
        '<button class="up-btn" data-up="' + u.id + '"' + (maxed || !afford ? ' disabled' : '') + '>' +
        (maxed ? 'MAX' : String(cost)) + '</button>' +
        '</div>';
    }
    el.upList.innerHTML = html;
  }

  function buyUpgrade(id) {
    let u = null;
    for (let i = 0; i < UPGRADES.length; i++) if (UPGRADES[i].id === id) u = UPGRADES[i];
    if (!u) return;
    const lvl = owned[id] || 0;
    if (lvl >= u.max) return;
    const cost = u.cost[lvl];
    if (wallet < cost) { toast('Not enough points', 'bad'); return; }
    wallet -= cost;
    owned[id] = lvl + 1;
    saveProgress();
    applyUpgrades();
    renderUpgrades();
    toast(u.name + ' upgraded', 'good');
  }

  /* ---------------- canvas sizing ---------------- */

  let viewScale = 1;

  function resize() {
    const availW = el.stage.clientWidth;
    const availH = el.stage.clientHeight;
    if (!availW || !availH) return;
    viewScale = Math.min(availW / W, availH / H);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = Math.round(W * viewScale) + 'px';
    canvas.style.height = Math.round(H * viewScale) + 'px';
    canvas.width = Math.round(W * viewScale * dpr);
    canvas.height = Math.round(H * viewScale * dpr);
    ctx.setTransform(viewScale * dpr, 0, 0, viewScale * dpr, 0, 0);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120));

  /* ---------------- day / night palette ---------------- */

  const CYCLE = [
    { at: 0.00, skyTop: '#050a18', skyBot: '#0d1a2e', hillFar: '#0b1524', hillNear: '#0e1a2a', ground: '#0a1220', ballast: '#141d2b', sleeper: '#1c2735', rail: '#5d6d85', night: 1.00 },
    { at: 0.25, skyTop: '#2a1f3a', skyBot: '#c47a5a', hillFar: '#3a2b3a', hillNear: '#2e2430', ground: '#2a2230', ballast: '#3a3040', sleeper: '#4a3a44', rail: '#a89aa8', night: 0.40 },
    { at: 0.50, skyTop: '#2f7fc4', skyBot: '#a8d8f0', hillFar: '#4a7f62', hillNear: '#3a6a50', ground: '#2e5a3e', ballast: '#6a6a5a', sleeper: '#5a4a3a', rail: '#c8d4e0', night: 0.00 },
    { at: 0.75, skyTop: '#3a2050', skyBot: '#e08a4a', hillFar: '#4a3040', hillNear: '#3a2834', ground: '#33283a', ballast: '#4a4048', sleeper: '#4a3a3a', rail: '#b0a0a8', night: 0.35 },
    { at: 1.00, skyTop: '#050a18', skyBot: '#0d1a2e', hillFar: '#0b1524', hillNear: '#0e1a2a', ground: '#0a1220', ballast: '#141d2b', sleeper: '#1c2735', rail: '#5d6d85', night: 1.00 },
  ];

  function hexToRgb(h) {
    const n = parseInt(h.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mixHex(a, b, k) {
    const A = hexToRgb(a);
    const B = hexToRgb(b);
    return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * k) + ',' +
      Math.round(A[1] + (B[1] - A[1]) * k) + ',' +
      Math.round(A[2] + (B[2] - A[2]) * k) + ')';
  }

  function paletteAt(t) {
    const x = ((t % 1) + 1) % 1;
    let a = CYCLE[0];
    let b = CYCLE[CYCLE.length - 1];
    for (let i = 0; i < CYCLE.length - 1; i++) {
      if (x >= CYCLE[i].at && x <= CYCLE[i + 1].at) { a = CYCLE[i]; b = CYCLE[i + 1]; break; }
    }
    const k = (x - a.at) / ((b.at - a.at) || 1);
    return {
      skyTop: mixHex(a.skyTop, b.skyTop, k),
      skyBot: mixHex(a.skyBot, b.skyBot, k),
      hillFar: mixHex(a.hillFar, b.hillFar, k),
      hillNear: mixHex(a.hillNear, b.hillNear, k),
      ground: mixHex(a.ground, b.ground, k),
      ballast: mixHex(a.ballast, b.ballast, k),
      sleeper: mixHex(a.sleeper, b.sleeper, k),
      rail: mixHex(a.rail, b.rail, k),
      night: a.night + (b.night - a.night) * k,
    };
  }

  /* ---------------- world ---------------- */

  function buildRoute() {
    const stations = [];
    for (let i = 0; i < STATION_NAMES.length; i++) {
      stations.push({
        name: STATION_NAMES[i],
        index: i,
        pos: FIRST_STATION + i * STATION_GAP,
        sched: SCHED_BASE + i * SCHED_STEP,
        arrivedAt: null,
        waiting: 6 + Math.floor(Math.random() * 12),
        served: false,
        phase: 'idle',
        timer: 0,
        boardAcc: 0,
        points: { time: 0, pax: 0, stop: 0 },
      });
    }
    return stations;
  }

  // engineering possessions: temporary speed restrictions that keep the line busy
  function buildPossessions(stations) {
    const poss = [];
    for (let i = 0; i < stations.length - 1; i++) {
      if (Math.random() < 0.6) {
        const a = stations[i].pos + PLATFORM_LEN + 80;
        const b = stations[i + 1].pos - 140;
        if (b - a < 220) continue;
        const start = a + Math.random() * (b - a - 200);
        const len = 120 + Math.random() * 140;
        poss.push({
          start,
          end: start + len,
          limit: 14 + Math.random() * 4,
          sigPos: start - 45,
          hold: 4 + Math.random() * 8,
          holdT: 0,
          armed: false,
          released: false,
          crewSigPos: start - 25,
          crewCleared: false,
        });
      }
    }
    return poss;
  }

  function buildSignals(stations, possessions) {
    const sigs = [];
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      sigs.push({ pos: st.pos - 70, type: 'home', station: i, state: 'green', passed: false });
      sigs.push({ pos: st.pos + PLATFORM_LEN + 20, type: 'starter', station: i, state: 'red', passed: false });
    }
    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i].pos + PLATFORM_LEN + 20;
      const b = stations[i + 1].pos - 70;
      sigs.push({ pos: (a + b) / 2, type: 'inter', station: -1, state: 'green', passed: false });
    }
    // possession signals protecting the engineering works
    for (let i = 0; i < possessions.length; i++) {
      sigs.push({ pos: possessions[i].sigPos, type: 'works', station: -1, state: 'red', passed: false, poss: i });
      sigs.push({ pos: possessions[i].crewSigPos, type: 'crew', station: -1, state: 'red', passed: false, poss: i });
    }

    sigs.sort((x, y) => x.pos - y.pos);
    return sigs;
  }

  /* ---------------- state ---------------- */

  const state = {
    mode: 'menu',            // menu | playing | paused | complete
    score: 0,
    delivered: 0,
    incidents: 0,
    lateTotal: 0,
    time: 0,
    cycleT: 0.18,
    toastT: 0,
    limit: LINE_SPEED,
    overspeedT: 0,
    overspeedWarned: false,
    overspeeding: false,
    endReason: 'complete',
    variant: 'day',          // day | night | traffic
    camPos: 0,
    best: Number(localStorage.getItem(BEST_KEY) || 0) || 0,
  };

  const train = {
    pos: 0,
    v: 0,
    powerNotch: 0,      // 0..8
    brakeNotch: 0,      // 0..8
    brakePipe: 0,       // 0..1, lags behind the handle
    doorsOpen: false,
    doorPos: 0,         // 0 = shut, 1 = fully open
    aboard: [],
  };

  const ai = {
    pos: AI_START,
    v: 0,
    targetIdx: 0,
    state: 'run',       // run | dwell
    dwellT: 0,
    doorPos: 0,
    active: true,
  };

  /* ---------------- traffic simulation ---------------- */

  const traffic = { trains: [], focus: 0 };

  function initTraffic() {
    traffic.trains = [];
    for (let i = 0; i < 4; i++) {
      traffic.trains.push({
        pos: 140 + i * 640,
        v: 0,
        targetIdx: 0,
        state: 'run',
        dwellT: 0,
        doorPos: 0,
        livery: i % 2 === 0 ? LIVERY_PLAYER : LIVERY_AI,
        name: 'Train ' + (i + 1),
      });
    }
    traffic.focus = 0;
  }

  function nextSignalFor(pos) {
    for (let i = 0; i < signals.length; i++) {
      if (signals[i].pos > pos) return signals[i];
    }
    return null;
  }

  // every train occupies the blocks it sits in, so the signals queue them up
  function updateTrafficSignals() {
    const n = signals.length;
    const red = new Array(n);

    for (let i = 0; i < n; i++) {
      const from = signals[i].pos;
      const to = i + 1 < n ? signals[i + 1].pos : Infinity;
      let occ = false;
      for (let k = 0; k < traffic.trains.length; k++) {
        const t = traffic.trains[k];
        if (t.pos > from && t.pos - TRAIN_LEN < to) { occ = true; break; }
      }
      red[i] = occ;
    }

    let nextRed = false;
    for (let i = n - 1; i >= 0; i--) {
      if (red[i]) signals[i].state = 'red';
      else signals[i].state = nextRed ? 'yellow' : 'green';
      nextRed = signals[i].state === 'red';
    }
  }

  function updateTraffic(dt) {
    updateTrafficSignals();

    for (let i = 0; i < traffic.trains.length; i++) {
      const t = traffic.trains[i];

      const doorTarget = t.state === 'dwell' ? 1 : 0;
      t.doorPos += clamp(doorTarget - t.doorPos, -dt / 0.9, dt / 0.9);

      if (t.state === 'dwell') {
        t.v = 0;
        t.dwellT -= dt;
        if (t.dwellT <= 0) { t.targetIdx += 1; t.state = 'run'; }
        continue;
      }

      const st = stations[t.targetIdx];
      let stopAt = Infinity;
      if (st) stopAt = st.pos + STOP_OFFSET;

      const sig = nextSignalFor(t.pos);
      if (sig && sig.state === 'red' && sig.pos - 14 < stopAt) stopAt = sig.pos - 14;

      const remaining = stopAt - t.pos;
      if (remaining <= 1.5) {
        t.v = 0;
        if (st && Math.abs(t.pos - (st.pos + STOP_OFFSET)) < 4) {
          t.state = 'dwell';
          t.dwellT = 5;
        }
        continue;
      }

      const brakeDist = (t.v * t.v) / (2 * 1.8) + 6;
      if (remaining < brakeDist) t.v = Math.max(0, t.v - 1.8 * dt);
      else t.v = Math.min(18, t.v + 1.1 * dt);

      t.pos += t.v * dt;
    }
  }

  let stations = buildRoute();
  let possessions = buildPossessions(stations);
  let signals = buildSignals(stations, possessions);
  let figures = [];
  let birds = [];

  function resetRun() {
    stations = buildRoute();
    possessions = buildPossessions(stations);
    signals = buildSignals(stations, possessions);
    figures = [];
    train.pos = 0;
    train.v = 0;
    train.powerNotch = 0;
    train.brakeNotch = 0;
    train.brakePipe = 0;
    train.doorsOpen = false;
    train.doorPos = 0;
    train.aboard = new Array(stations.length).fill(0);

    ai.pos = AI_START;
    ai.v = 0;
    ai.targetIdx = 0;
    ai.state = 'run';
    ai.dwellT = 0;
    ai.doorPos = 0;
    ai.active = true;

    state.score = 0;
    state.delivered = 0;
    state.incidents = 0;
    state.lateTotal = 0;
    state.time = 0;
    state.endReason = 'complete';

    birds = [];
    for (let i = 0; i < 5; i++) {
      birds.push({ x: Math.random() * W, y: 60 + Math.random() * 110, s: 12 + Math.random() * 16, p: Math.random() * 6.28 });
    }
  }

  /* ---------------- helpers ---------------- */

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function worldToScreen(m) {
    return (m - state.camPos) * PPM + FRONT_X;
  }

  function totalAboard() {
    let n = 0;
    for (let i = 0; i < train.aboard.length; i++) n += train.aboard[i];
    return n;
  }

  function nextStation() {
    for (let i = 0; i < stations.length; i++) {
      if (!stations[i].served) return stations[i];
    }
    return null;
  }

  function nextSignalAhead() {
    for (let i = 0; i < signals.length; i++) {
      if (signals[i].pos > train.pos - 1) return signals[i];
    }
    return null;
  }

  function toast(msg, kind) {
    el.toast.textContent = msg;
    el.toast.className = 'toast show ' + (kind || 'info');
    state.toastT = 2.6;
  }

  function roundRect(x, y, w, h, r) {
    const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  /* ---------------- traction model ---------------- */

  // Constant tractive effort below base speed, constant power above it.
  function tractiveEffort(v) {
    if (v < 0.5) return effTE;
    return Math.min(effTE, POWER / v);
  }

  // Davis equation: rolling, flange and aerodynamic resistance.
  function resistance(v) {
    return RES_A + RES_B * v + RES_C * v * v;
  }

  // Route profile in rise/run. Positive is uphill, negative runs away downhill.
  function gradientAt(m) {
    return (Math.sin(m / 900) * 14 + Math.sin(m / 380 + 2.1) * 6) / 1000;
  }

  /* ---------------- departure board ---------------- */

  let boardOpen = false;
  let boardTimer = 0;

  function fmtTime(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function doorsState() {
    const st = nextStation();
    if (st && st.phase === 'close') return 'closing';
    if (st && st.phase === 'open') return 'opening';
    if (train.doorsOpen) return 'open';
    return 'closed';
  }

  function renderBoard() {
    const next = nextStation();
    let html = '';

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      let actual = '--:--';
      let status = '—';
      let cls = 'dim';

      if (st.served && st.arrivedAt !== null) {
        actual = fmtTime(st.arrivedAt);
        const late = st.arrivedAt - st.sched;
        if (late > LATE_GRACE) {
          status = '+' + Math.round(late) + 's';
          cls = 'late';
        } else {
          status = 'On time';
          cls = 'ok';
        }
      } else if (st === next) {
        if (st.phase === 'open') { status = 'Doors open'; cls = 'doors'; }
        else if (st.phase === 'dwell') { status = 'Boarding'; cls = 'doors'; }
        else if (st.phase === 'ready') { status = 'Ready'; cls = 'ready'; }
        else if (st.phase === 'close') { status = 'Closing'; cls = 'doors'; }
        else { status = 'Next'; cls = 'next'; }
      }

      html += '<div class="board-row ' + cls + '">' +
        '<span class="b-station">' + st.name + '</span>' +
        '<span class="b-sched">' + fmtTime(st.sched) + '</span>' +
        '<span class="b-actual">' + actual + '</span>' +
        '<span class="b-status">' + status + '</span>' +
        '</div>';
    }

    el.boardRows.innerHTML = html;
    el.boardClock.textContent = fmtTime(state.time);
    const ds = doorsState();
    el.boardDoors.textContent = ds === 'open' ? 'Doors open'
      : ds === 'opening' ? 'Doors opening'
      : ds === 'closing' ? 'Doors closing'
      : 'Doors closed';
    el.boardDoors.classList.toggle('open', ds === 'open');
    el.boardDoors.classList.toggle('closing', ds === 'closing' || ds === 'opening');

    let foot;
    if (!ai.active) {
      foot = 'Train ahead: terminated';
    } else {
      const ast = stations[ai.targetIdx];
      if (!ast) {
        foot = 'Train ahead: line clear';
      } else if (ai.state === 'dwell') {
        foot = 'Train ahead: at ' + ast.name + ' — doors open';
      } else {
        const d = Math.max(0, Math.round(ast.pos + STOP_OFFSET - ai.pos));
        foot = 'Train ahead: ' + ast.name + ' · ' + d + ' m';
      }
    }
    el.boardFoot.textContent = foot;
  }

  function toggleBoard(force) {
    boardOpen = typeof force === 'boolean' ? force : !boardOpen;
    el.board.hidden = !boardOpen;
    el.boardBtn.classList.toggle('active', boardOpen);
    if (boardOpen) renderBoard();
  }

  /* ---------------- doors prompt ---------------- */

  let stationBtnLabel = '';
  let warnLabel = '';
  let warnKind = '';

  // mirrors the works boards so you get the warning without looking down the line
  function updateHudWarning() {
    let dist = Infinity;
    let kind = '';

    if (state.mode === 'playing' && state.variant !== 'traffic') {
      for (let i = 0; i < possessions.length; i++) {
        const p = possessions[i];

        // crew board: still too fast
        if (!p.crewCleared) {
          const d = p.crewSigPos - train.pos;
          if (d > -5 && d < 250 && train.v > p.limit + 0.2 && d < dist) {
            dist = d;
            kind = 'speed';
          }
        }

        // possession board: still held
        if (!p.released) {
          const d = p.sigPos - train.pos;
          if (d > -5 && d < 250 && d < dist) {
            dist = d;
            kind = 'works';
          }
        }
      }
    }

    let label = '';
    if (kind === 'speed') label = '⚠ Reduce speed · ' + Math.round(dist) + ' m';
    else if (kind === 'works') label = '⚠ Works ahead · ' + Math.round(dist) + ' m';

    warnKind = kind;

    if (label === warnLabel) return;
    warnLabel = label;
    el.hudWarn.textContent = label;
    el.hudWarn.hidden = !label;
    el.hudWarn.classList.toggle('works', kind === 'works');
  }

  function updateStationButton() {
    let label = '';

    if (state.mode === 'playing') {
      const st = nextStation();
      if (st) {
        const marker = st.pos + STOP_OFFSET;
        const stopped = train.v < 0.2 && Math.abs(train.pos - marker) <= STOP_TOLERANCE;
        if (st.phase === 'idle' && stopped) label = 'Open doors';
        else if (st.phase === 'ready') label = 'Close doors';
      }
    }

    if (label === stationBtnLabel) return;
    stationBtnLabel = label;
    el.stationBtn.hidden = !label;
    el.stationBtn.textContent = label;
    el.stationBtn.classList.toggle('close', label === 'Close doors');
  }

  /* ---------------- signals ---------------- */

  // A block runs from one signal to the next. It is occupied when the train
  // ahead overlaps any part of it.
  function blockOccupied(from, to) {
    if (!ai.active) return false;
    const rear = ai.pos - TRAIN_LEN;
    return ai.pos > from && rear < to;
  }

  function updateSignals() {
    const n = signals.length;
    const red = new Array(n);

    for (let i = 0; i < n; i++) {
      const from = signals[i].pos;
      const to = i + 1 < n ? signals[i + 1].pos : Infinity;
      let isRed = blockOccupied(from, to);
      if (signals[i].type === 'starter' && !stations[signals[i].station].served) isRed = true;
      if (signals[i].type === 'works' && !possessions[signals[i].poss].released) isRed = true;
      if (signals[i].type === 'crew' && !possessions[signals[i].poss].crewCleared) isRed = true;
      red[i] = isRed;
    }

    let nextRed = false;
    for (let i = n - 1; i >= 0; i--) {
      if (red[i]) signals[i].state = 'red';
      else signals[i].state = nextRed ? 'yellow' : 'green';
      nextRed = signals[i].state === 'red';
    }
  }

  function checkSpad() {
    for (let i = 0; i < signals.length; i++) {
      const s = signals[i];
      if (s.passed || train.pos < s.pos) continue;
      s.passed = true;
      if (s.state === 'red') {
        state.incidents += 1;
        state.score = Math.max(0, state.score - 50);
        toast('SPAD — signal passed at danger', 'bad');
      }
      // leaving a station's block always clears it, so a missed stop can't stall the run
      if (s.type === 'starter' && !stations[s.station].served) {
        stations[s.station].served = true;
        stations[s.station].phase = 'done';
        train.doorsOpen = false;
        toast(stations[s.station].name + ' skipped', 'bad');
      }
    }
  }

  /* ---------------- the train ahead ---------------- */

  function updateAI(dt) {
    if (!ai.active) return;

    const aiDoorTarget = ai.state === 'dwell' ? 1 : 0;
    const aiDoorRate = 1 / 0.9;
    ai.doorPos += clamp(aiDoorTarget - ai.doorPos, -aiDoorRate * dt, aiDoorRate * dt);

    if (ai.state === 'dwell') {
      ai.v = 0;
      ai.dwellT -= dt;
      if (ai.dwellT <= 0) {
        ai.targetIdx += 1;
        ai.state = 'run';
      }
      return;
    }

    const st = stations[ai.targetIdx];
    if (!st) {
      ai.v = Math.min(AI_CRUISE, ai.v + AI_ACCEL * dt);
      ai.pos += ai.v * dt;
      if (ai.pos > stations[stations.length - 1].pos + RUN_END_PAD + 260) ai.active = false;
      return;
    }

    const marker = st.pos + STOP_OFFSET;
    const remaining = marker - ai.pos;
    const brakeDist = (ai.v * ai.v) / (2 * AI_BRAKE) + 8;

    if (remaining <= 1.5) {
      ai.pos = marker;
      ai.v = 0;
      ai.state = 'dwell';
      ai.dwellT = AI_DWELL;
      return;
    }

    if (remaining < brakeDist) ai.v = Math.max(0, ai.v - AI_BRAKE * dt);
    else ai.v = Math.min(AI_CRUISE, ai.v + AI_ACCEL * dt);

    ai.pos += ai.v * dt;
    if (ai.pos > marker) { ai.pos = marker; ai.v = 0; ai.state = 'dwell'; ai.dwellT = AI_DWELL; }
  }

  function checkCollision() {
    if (!ai.active) return false;
    if (train.pos <= ai.pos - TRAIN_LEN + 2) return false;

    state.incidents += 1;
    state.score = Math.max(0, state.score - 200);
    train.v = 0;
    train.powerNotch = 0;
    train.brakeNotch = NOTCHES;
    train.brakePipe = 1;
    ai.v = 0;
    state.endReason = 'collision';
    toast('COLLISION with the train ahead', 'bad');
    finishRun();
    return true;
  }

  /* ---------------- station duties ---------------- */

  function pickDest(from) {
    const options = [];
    for (let i = from + 1; i < stations.length; i++) options.push(i);
    if (!options.length) return from;
    return options[Math.floor(Math.random() * options.length)];
  }

  const COATS = ['#e05a5a', '#5aa8e0', '#e0b45a', '#8f7ae0', '#5ae0a0', '#e07ac0', '#d8d8d8'];

  function spawnFigures(n, kind, st) {
    const doorX = train.pos - 20;
    const count = Math.min(n, 8);
    for (let i = 0; i < count; i++) {
      const c = COATS[Math.floor(Math.random() * COATS.length)];
      if (kind === 'alight') {
        figures.push({
          x: doorX, tx: st.pos + 16 + Math.random() * 88,
          a: 1, s: 1.0 + Math.random() * 0.6, c, fade: false,
        });
      } else {
        figures.push({
          x: st.pos + 12 + Math.random() * 92, tx: doorX,
          a: 1, s: 1.0 + Math.random() * 0.6, c, fade: true,
        });
      }
    }
  }

  function alight(st) {
    const n = train.aboard[st.index];
    if (n <= 0) return;
    train.aboard[st.index] = 0;
    state.delivered += n;
    state.score += n * 10;
    st.points.pax = n * 10;
    spawnFigures(n, 'alight', st);
  }

  function boardTick(st, dt) {
    st.boardAcc += dt * 7;
    while (st.boardAcc >= 1 && st.waiting > 0 && totalAboard() < CAPACITY) {
      st.boardAcc -= 1;
      st.waiting -= 1;
      train.aboard[pickDest(st.index)] += 1;
      spawnFigures(1, 'board', st);
    }
    if (st.waiting === 0 || totalAboard() >= CAPACITY) st.boardAcc = 0;
  }

  function closeDoors(st) {
    st.phase = 'close';
    st.timer = 1.2;
    train.doorsOpen = false;

    const isTerminus = st.index === stations.length - 1;
    if (isTerminus) {
      toast('Terminates here — take your belongings', 'info');
    } else {
      toast('Mind the gap', 'info');
    }
  }

  // "This train is for Fairholt, calling at Brookvale, Cedar Hill and Dunmore."
  function callingPattern(st) {
    const rest = [];
    for (let i = st.index + 1; i < stations.length; i++) rest.push(stations[i].name);

    if (!rest.length) return 'This train terminates here.';

    const terminus = rest[rest.length - 1];
    let list;
    if (rest.length === 1) list = terminus;
    else list = rest.slice(0, -1).join(', ') + ' and ' + terminus;

    return 'This train is for ' + terminus + ', calling at ' + list + '.';
  }

  function openDoors(st) {
    st.phase = 'open';
    st.timer = 1.0;
    st.arrivedAt = state.time;
    train.doorsOpen = true;
    alight(st);

    // timetable check on arrival
    const late = state.time - st.sched;
    if (late > LATE_GRACE) {
      const pen = Math.min(LATE_CAP, Math.round(late * LATE_RATE));
      state.score = Math.max(0, state.score - pen);
      state.lateTotal += late;
      st.points.time = -pen;
      toast('Late by ' + Math.round(late) + 's  −' + pen, 'bad');
    } else {
      state.score += 15;
      st.points.time = 15;
      toast(st.name + ' — right time  +15', 'good');
    }
  }

  function updateStation(dt) {
    const st = nextStation();
    if (!st) return;

    const marker = st.pos + STOP_OFFSET;

    // the driver opens the doors from the on-screen prompt (or E)
    if (st.phase === 'idle') return;

    if (train.v > 0.6 && st.phase !== 'close') {
      st.phase = 'idle';
      train.doorsOpen = false;
      toast('Station work aborted', 'bad');
      return;
    }

    st.timer -= dt;

    if (st.phase === 'open') {
      if (st.timer <= 0) { st.phase = 'dwell'; st.timer = 4.5; }
    } else if (st.phase === 'dwell') {
      boardTick(st, dt);
      if (st.timer <= 0) {
        st.phase = 'ready';
        toast(st.name + ' — ready to depart', 'info');
      }
    } else if (st.phase === 'ready') {
      // waiting for the driver to close the doors
    } else if (st.phase === 'close') {
      if (st.timer <= 0) {
        st.phase = 'done';
        st.served = true;
        const off = Math.abs(train.pos - marker);
        state.score += 20;
        st.points.stop += 20;
        if (off <= 3) {
          state.score += 25;
          st.points.stop += 25;
          toast('Perfect stop  +45', 'good');
        } else if (off <= 8) {
          state.score += 10;
          st.points.stop += 10;
          toast('Good stop  +30', 'good');
        } else {
          toast(st.name + ' served  +20', 'info');
        }
        if (st.waiting > 0) {
          const pen = Math.min(40, st.waiting * 5);
          state.score = Math.max(0, state.score - pen);
          st.points.stop -= pen;
          toast(st.waiting + ' left behind  −' + pen, 'bad');
        }

        // the terminus ends the run — no need to drive on past it
        if (st.index === stations.length - 1) {
          setTimeout(() => {
            if (state.mode === 'playing') finishRun();
          }, 1600);
        }
      }
    }
  }

  /* ---------------- update ---------------- */

  function update(dt) {
    state.time += dt;
    state.cycleT += dt * 0.005;
    if (state.variant === 'night') state.cycleT = 0.03;

    if (state.toastT > 0) {
      state.toastT -= dt;
      if (state.toastT <= 0) el.toast.className = 'toast';
    }

    // keep the departure board live
    if (boardOpen) {
      boardTimer -= dt;
      if (boardTimer <= 0) { boardTimer = 0.2; renderBoard(); }
    }

    updateStationButton();
    updateHudWarning();

    // birds drift
    for (const b of birds) {
      b.x -= b.s * dt;
      b.p += dt * 6;
      if (b.x < -30) { b.x = W + 30; b.y = 60 + Math.random() * 110; }
    }

    // figures
    for (let i = figures.length - 1; i >= 0; i--) {
      const f = figures[i];
      const d = f.tx - f.x;
      if (Math.abs(d) > 0.4) {
        f.x += Math.sign(d) * f.s * dt;
      } else if (f.fade) {
        f.a -= dt * 2.4;
      } else {
        f.a -= dt * 0.55;
      }
      if (f.a <= 0) figures.splice(i, 1);
    }

    if (state.mode !== 'playing') return;

    if (state.variant === 'traffic') {
      updateTraffic(dt);
      syncHud();
      return;
    }

    /* --- handle movement --- */

    if (input.emergency) {
      train.powerNotch = 0;
      train.brakeNotch = NOTCHES;
    } else if (input.coast) {
      train.powerNotch = Math.max(0, train.powerNotch - dt * 6);
      train.brakeNotch = Math.max(0, train.brakeNotch - dt * 2);
    } else {
      if (input.powerUp) {
        train.powerNotch = Math.min(NOTCHES, train.powerNotch + dt * 8);
        train.brakeNotch = Math.max(0, train.brakeNotch - dt * 8);
      }
      if (input.brakeUp) {
        train.brakeNotch = Math.min(NOTCHES, train.brakeNotch + dt * 6);
        train.powerNotch = Math.max(0, train.powerNotch - dt * 10);
      }
    }

    /* --- air brake pipe lags behind the handle --- */

    const demand = train.brakeNotch / NOTCHES;
    const pipeRate = demand > train.brakePipe ? PIPE_APPLY : PIPE_RELEASE;
    train.brakePipe += clamp(demand - train.brakePipe, -pipeRate * dt, pipeRate * dt);

    /* --- doors slide rather than snap --- */

    const doorTarget = train.doorsOpen ? 1 : 0;
    const doorRate = 1 / 0.9;
    train.doorPos += clamp(doorTarget - train.doorPos, -doorRate * dt, doorRate * dt);

    /* --- physics: TE - resistance - brake, over the train's mass --- */

    const te = tractiveEffort(train.v) * (train.powerNotch / NOTCHES);
    const res = resistance(train.v);
    const brakeForce = MASS * effBrake * train.brakePipe;
    const gradeForce = MASS * GRAVITY * gradientAt(train.pos);
    const accel = (te - res - brakeForce - gradeForce) / MASS;

    train.v = clamp(train.v + accel * dt, 0, VMAX);
    train.pos += train.v * dt;

    /* --- engineering works --- */

    let limit = LINE_SPEED;
    let inWorks = null;
    for (let i = 0; i < possessions.length; i++) {
      const p = possessions[i];
      if (train.pos >= p.start - 2 && train.pos <= p.end) { inWorks = p; limit = p.limit; break; }
    }
    state.limit = limit;

    if (train.v > limit + 0.5) {
      state.overspeeding = true;
      state.overspeedT += dt;
      if (!state.overspeedWarned) {
        state.overspeedWarned = true;
        toast(inWorks ? 'Overspeed in the works' : 'Overspeed — line speed exceeded', 'bad');
      }
      if (state.overspeedT >= 1) {
        state.overspeedT -= 1;
        state.score = Math.max(0, state.score - 10);
      }
    } else {
      state.overspeeding = false;
      state.overspeedT = 0;
      state.overspeedWarned = false;
    }

    // possession signals clear once the works are released
    for (let i = 0; i < possessions.length; i++) {
      const p = possessions[i];
      if (p.released) continue;
      if (!p.armed && train.pos > p.sigPos - 160) p.armed = true;
      if (p.armed) {
        p.holdT += dt;
        if (p.holdT >= p.hold) {
          p.released = true;
          toast('Works signal cleared', 'good');
        }
      }
    }

    // the second crew only clears once you've proved you're slowing down
    for (let i = 0; i < possessions.length; i++) {
      const p = possessions[i];
      if (p.crewCleared) continue;
      if (train.pos > p.crewSigPos - 80 && train.v <= p.limit + 0.2) {
        p.crewCleared = true;
        toast('Works crew cleared', 'good');
      }
    }

    updateAI(dt);

    if (checkCollision()) return;

    updateSignals();
    checkSpad();
    updateStation(dt);

    // run end
    const last = stations[stations.length - 1];
    if (train.pos > last.pos + RUN_END_PAD) finishRun();

    syncHud();
  }

  function syncHud() {
    if (state.variant === 'traffic' && traffic.trains.length) {
      const t = traffic.trains[traffic.focus];
      el.speed.textContent = String(Math.round(t.v * 3.6));
      el.aboard.textContent = '—';
      el.score.textContent = '—';

      const tsig = nextSignalFor(t.pos);
      if (tsig) {
        el.signalLamp.className = 'lamp ' + tsig.state;
        el.signalText.textContent = tsig.state.toUpperCase();
      } else {
        el.signalLamp.className = 'lamp';
        el.signalText.textContent = '—';
      }

      const tst = stations[t.targetIdx];
      el.nextStop.textContent = tst
        ? tst.name + '  ' + Math.max(0, Math.round(tst.pos + STOP_OFFSET - t.pos)) + ' m'
        : 'Line clear';
      el.schedule.textContent = '—';
      el.schedule.className = 'small';
      el.limit.textContent = String(Math.round(LINE_SPEED * 3.6));
      el.limit.className = '';
      return;
    }

    el.speed.textContent = String(Math.round(train.v * 3.6));
    el.aboard.textContent = String(totalAboard());
    el.score.textContent = String(state.score);

    const sig = nextSignalAhead();
    if (sig) {
      el.signalLamp.className = 'lamp ' + sig.state;
      el.signalText.textContent = sig.state.toUpperCase();
    } else {
      el.signalLamp.className = 'lamp';
      el.signalText.textContent = '—';
    }

    // speed limit, with a cab warning of the next restriction
    let limitKmh = Math.round(state.limit * 3.6);
    let limitCls = '';
    if (state.overspeeding) {
      limitCls = 'over';
    } else if (owned.cab) {
      for (let i = 0; i < possessions.length; i++) {
        const p = possessions[i];
        if (p.start > train.pos && p.start - train.pos < 400) {
          limitKmh = Math.round(p.limit * 3.6);
          limitCls = 'warn';
          break;
        }
      }
    }
    el.limit.textContent = String(limitKmh);
    el.limit.className = limitCls;

    const st = nextStation();
    if (st) {
      const d = Math.max(0, Math.round(st.pos + STOP_OFFSET - train.pos));
      el.nextStop.textContent = st.name + '  ' + d + ' m';

      const delta = st.sched - state.time;
      if (delta >= -LATE_GRACE) {
        el.schedule.textContent = 'On time';
        el.schedule.className = 'small ok';
      } else {
        el.schedule.textContent = Math.round(-delta) + 's late';
        el.schedule.className = 'small late';
      }
    } else {
      el.nextStop.textContent = 'Line clear';
      el.schedule.textContent = '—';
      el.schedule.className = 'small';
    }
  }

  /* ---------------- flow ---------------- */

  function showScreen(name) {
    el.menu.hidden = name !== 'menu';
    el.pause.hidden = name !== 'pause';
    el.complete.hidden = name !== 'complete';
    el.overlay.hidden = name === null;
  }

  function startRun(variant) {
    state.variant = variant || state.variant || 'day';
    resetRun();

    if (state.variant === 'traffic') {
      initTraffic();
      for (let i = 0; i < possessions.length; i++) {
        possessions[i].released = true;
        possessions[i].crewCleared = true;
      }
    }

    state.mode = 'playing';
    showScreen(null);
    syncHud();
    toast(state.variant === 'traffic' ? 'Traffic running' : 'Right away — train ahead', 'good');
  }

  function fmtSigned(n) {
    if (!n) return '—';
    return (n > 0 ? '+' : '') + n;
  }

  function renderBreakdown() {
    let html = '<div class="bd-row bd-head">' +
      '<span class="bd-name">Station</span>' +
      '<span>Sched</span><span>Actual</span><span>Time</span><span>Pax</span><span>Stop</span><span>Total</span>' +
      '</div>';

    let sum = 0;
    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const p = st.points;
      const total = p.time + p.pax + p.stop;
      sum += total;

      const actual = st.arrivedAt !== null ? fmtTime(st.arrivedAt) : '--:--';
      const actCls = st.arrivedAt === null ? 'zero' : (st.arrivedAt - st.sched > LATE_GRACE ? 'neg' : 'pos');

      html += '<div class="bd-row">' +
        '<span class="bd-name">' + st.name + '</span>' +
        '<span class="zero">' + fmtTime(st.sched) + '</span>' +
        '<span class="' + actCls + '">' + actual + '</span>' +
        '<span class="' + (p.time < 0 ? 'neg' : p.time > 0 ? 'pos' : 'zero') + '">' + fmtSigned(p.time) + '</span>' +
        '<span class="' + (p.pax > 0 ? 'pos' : 'zero') + '">' + fmtSigned(p.pax) + '</span>' +
        '<span class="' + (p.stop < 0 ? 'neg' : p.stop > 0 ? 'pos' : 'zero') + '">' + fmtSigned(p.stop) + '</span>' +
        '<span class="bd-total">' + fmtSigned(total) + '</span>' +
        '</div>';
    }

    const other = state.score - sum;
    html += '<div class="bd-row bd-foot">' +
      '<span class="bd-name">Signals &amp; works</span>' +
      '<span></span><span></span><span></span><span></span><span></span>' +
      '<span class="bd-total">' + fmtSigned(other) + '</span>' +
      '</div>';

    html += '<div class="bd-row bd-grand">' +
      '<span class="bd-name">Total</span>' +
      '<span></span><span></span><span></span><span></span><span></span>' +
      '<span class="bd-total">' + state.score + '</span>' +
      '</div>';

    el.breakdown.innerHTML = html;
  }

  function finishRun() {
    state.mode = 'complete';
    train.powerNotch = 0;
    train.brakeNotch = NOTCHES;
    const isBest = state.score > state.best;
    if (isBest) {
      state.best = state.score;
      localStorage.setItem(BEST_KEY, String(state.best));
    }
    el.completeTitle.textContent = state.endReason === 'collision' ? 'Run terminated' : 'Run complete';
    el.finalScore.textContent = String(state.score);
    el.finalDelivered.textContent = String(state.delivered);
    el.finalIncidents.textContent = String(state.incidents);
    el.finalLate.textContent = Math.round(state.lateTotal) + 's';
    el.newBest.hidden = !isBest;

    wallet += state.score;
    saveProgress();
    renderUpgrades();

    renderBreakdown();
    showScreen('complete');
  }

  function togglePause() {
    if (state.mode === 'playing') {
      state.mode = 'paused';
      showScreen('pause');
    } else if (state.mode === 'paused') {
      state.mode = 'playing';
      showScreen(null);
    }
  }

  function toggleDoors() {
    if (state.mode !== 'playing') return;
    const st = nextStation();
    if (!st) return;
    const marker = st.pos + STOP_OFFSET;
    if (Math.abs(train.pos - marker) > STOP_TOLERANCE || train.v > 0.3) {
      toast('Not at a platform', 'bad');
      return;
    }
    if (st.phase === 'idle') openDoors(st);
    else if (st.phase === 'ready') closeDoors(st);
  }

  /* ---------------- input ---------------- */

  const input = { powerUp: false, brakeUp: false, emergency: false, coast: false };

  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'w' || k === 'W' || k === 'ArrowUp') { e.preventDefault(); input.powerUp = true; }
    else if (k === 's' || k === 'S' || k === 'ArrowDown') { e.preventDefault(); input.brakeUp = true; }
    else if (k === 'x' || k === 'X') { e.preventDefault(); input.coast = true; }
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') {
      if (state.variant === 'traffic' && traffic.trains.length) {
        e.preventDefault();
        traffic.focus = (traffic.focus + traffic.trains.length - 1) % traffic.trains.length;
      }
    }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') {
      if (state.variant === 'traffic' && traffic.trains.length) {
        e.preventDefault();
        traffic.focus = (traffic.focus + 1) % traffic.trains.length;
      }
    }
    else if (k === ' ') { e.preventDefault(); input.emergency = true; }
    else if (k === 'e' || k === 'E') { e.preventDefault(); toggleDoors(); }
    else if (k === 'Tab') { e.preventDefault(); toggleBoard(); }
    else if (k === 'p' || k === 'P' || k === 'Escape') { e.preventDefault(); togglePause(); }
    else if (k === 'Enter') {
      e.preventDefault();
      if (state.mode === 'menu' || state.mode === 'complete') startRun();
      else if (state.mode === 'paused') togglePause();
    }
  }, { passive: false });

  window.addEventListener('keyup', (e) => {
    const k = e.key;
    if (k === 'w' || k === 'W' || k === 'ArrowUp') input.powerUp = false;
    else if (k === 's' || k === 'S' || k === 'ArrowDown') input.brakeUp = false;
    else if (k === 'x' || k === 'X') input.coast = false;
    else if (k === ' ') input.emergency = false;
  });

  window.addEventListener('blur', () => {
    input.powerUp = false;
    input.brakeUp = false;
    input.emergency = false;
    input.coast = false;
  });

  document.querySelectorAll('[data-hold]').forEach((btn) => {
    const key = btn.dataset.hold;
    const on = (e) => {
      e.preventDefault();
      input[key] = true;
      btn.classList.add('active');
    };
    const off = () => { input[key] = false; btn.classList.remove('active'); };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
  });

  document.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.action;
      if (a === 'start') startRun();
      else if (a === 'resume') togglePause();
      else if (a === 'doors') toggleDoors();
    });
  });

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => startRun(btn.dataset.mode));
  });

  el.boardBtn.addEventListener('click', () => toggleBoard());
  el.boardClose.addEventListener('click', () => toggleBoard(false));
  el.stationBtn.addEventListener('click', () => toggleDoors());

  el.upList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-up]');
    if (btn) buyUpgrade(btn.dataset.up);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.mode === 'playing') togglePause();
  });

  /* ---------------- drawing ---------------- */

  let curNight = 0;

  const LIVERY_PLAYER = { top: '#f0524a', mid: '#c93a34', bot: '#8f2420', nose: '#a82c27', carTop: '#e8eef8', carMid: '#c3cddb', carBot: '#8f9aab' };
  const LIVERY_AI = { top: '#4aa8f0', mid: '#2f7fc4', bot: '#1f5a8f', nose: '#2a6fa8', carTop: '#dfe9f5', carMid: '#b6c6d8', carBot: '#7f8fa3' };

  function drawSky(p) {
    const g = ctx.createLinearGradient(0, 0, 0, RAIL_Y);
    g.addColorStop(0, p.skyTop);
    g.addColorStop(1, p.skyBot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    const day = 1 - p.night;
    if (day > 0.05) {
      ctx.save();
      ctx.globalAlpha = day;
      ctx.shadowColor = 'rgba(255,220,150,0.9)';
      ctx.shadowBlur = 60;
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath();
      ctx.arc(W * 0.78, 96, 26, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    if (p.night > 0.05) {
      ctx.save();
      ctx.globalAlpha = p.night;
      ctx.shadowColor = 'rgba(200,220,255,0.7)';
      ctx.shadowBlur = 40;
      ctx.fillStyle = '#e8f0ff';
      ctx.beginPath();
      ctx.arc(W * 0.2, 84, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawHills(p, offset, baseY, amp, freq, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, RAIL_Y + 320);
    for (let x = 0; x <= W; x += 10) {
      const y = baseY - Math.sin((x + offset) * freq) * amp - Math.sin((x + offset) * freq * 2.3) * amp * 0.4;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, RAIL_Y + 320);
    ctx.closePath();
    ctx.fill();
  }

  function drawTrees(p, offset) {
    const spacing = 130;
    const start = -((offset % spacing) + spacing);
    for (let x = start; x < W + spacing; x += spacing) {
      const h = 34 + ((Math.floor((x + offset) / spacing) * 37) % 26);
      ctx.fillStyle = p.hillNear;
      ctx.beginPath();
      ctx.moveTo(x, RAIL_Y - 40);
      ctx.lineTo(x + 14, RAIL_Y - 40 - h);
      ctx.lineTo(x + 28, RAIL_Y - 40);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawGround(p) {
    ctx.fillStyle = p.ballast;
    ctx.fillRect(-400, RAIL_Y + 6, W + 800, 26);
    ctx.fillStyle = p.ground;
    ctx.fillRect(-400, RAIL_Y + 32, W + 800, H + 400);
  }

  function drawTrack(p) {
    const camLeft = train.pos - FRONT_X / PPM;
    const camRight = camLeft + W / PPM;

    const gap = 2.5;
    const first = Math.floor(camLeft / gap) * gap;
    ctx.fillStyle = p.sleeper;
    for (let m = first; m < camRight; m += gap) {
      ctx.fillRect(worldToScreen(m), RAIL_Y + 4, 4, 9);
    }

    const rg = ctx.createLinearGradient(0, RAIL_Y - 2, 0, RAIL_Y + 6);
    rg.addColorStop(0, p.rail);
    rg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, RAIL_Y - 2, W, 7);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(0, RAIL_Y - 2, W, 1.5);
  }

  function drawPossessions() {
    for (let i = 0; i < possessions.length; i++) {
      const p = possessions[i];
      const x1 = worldToScreen(p.start);
      const x2 = worldToScreen(p.end);
      if (x2 < -40 || x1 > W + 40) continue;

      ctx.fillStyle = 'rgba(255,140,40,0.10)';
      ctx.fillRect(x1, RAIL_Y + 6, x2 - x1, 26);

      ctx.fillStyle = '#ff8c28';
      for (let m = p.start; m < p.end; m += 8) {
        const cx = worldToScreen(m);
        if (cx < -10 || cx > W + 10) continue;
        ctx.beginPath();
        ctx.moveTo(cx, RAIL_Y - 2);
        ctx.lineTo(cx + 4, RAIL_Y + 8);
        ctx.lineTo(cx - 4, RAIL_Y + 8);
        ctx.closePath();
        ctx.fill();
      }

      const bx = worldToScreen(p.start);
      ctx.fillStyle = '#2a3444';
      ctx.fillRect(bx - 2, RAIL_Y - 46, 4, 46);
      ctx.fillStyle = '#1b2431';
      roundRect(bx - 15, RAIL_Y - 76, 30, 30, 5);
      ctx.fill();
      ctx.strokeStyle = '#ff8c28';
      ctx.lineWidth = 2;
      roundRect(bx - 15, RAIL_Y - 76, 30, 30, 5);
      ctx.stroke();
      ctx.fillStyle = '#ffb020';
      ctx.font = 'bold 12px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(Math.round(p.limit * 3.6)), bx, RAIL_Y - 56);
      ctx.textAlign = 'left';
    }
  }

  function drawStation(st) {
    const x1 = worldToScreen(st.pos);
    const x2 = worldToScreen(st.pos + PLATFORM_LEN);
    if (x2 < -40 || x1 > W + 40) return;

    const topY = RAIL_Y - 26;

    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(x1, topY + 4, x2 - x1, 30);
    ctx.fillStyle = '#5a6270';
    ctx.fillRect(x1, topY, x2 - x1, 30);
    ctx.fillStyle = '#6e7787';
    ctx.fillRect(x1, topY, x2 - x1, 4);

    ctx.fillStyle = 'rgba(255,196,60,0.75)';
    ctx.fillRect(x1, topY + 6, x2 - x1, 2);

    const sx = worldToScreen(st.pos + 34);
    const sw = 46 * PPM * 0.42;
    if (sx + sw > -20 && sx < W + 20) {
      ctx.fillStyle = '#3a4453';
      ctx.fillRect(sx, topY - 44, sw, 44);
      ctx.fillStyle = '#4d5a6b';
      ctx.fillRect(sx - 6, topY - 50, sw + 12, 8);
      ctx.fillStyle = 'rgba(180,220,255,0.35)';
      ctx.fillRect(sx + 6, topY - 36, sw - 12, 18);
    }

    const nx = worldToScreen(st.pos + 78);
    ctx.fillStyle = '#1b2431';
    roundRect(nx, topY - 34, 96, 20, 4);
    ctx.fill();
    ctx.fillStyle = '#e8eef8';
    ctx.font = 'bold 11px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(st.name.toUpperCase(), nx + 48, topY - 20);
    ctx.textAlign = 'left';

    const mx = worldToScreen(st.pos + STOP_OFFSET);
    ctx.fillStyle = '#e8eef8';
    ctx.fillRect(mx - 1, topY - 26, 2, 26);
    ctx.fillStyle = '#ffb020';
    ctx.fillRect(mx - 7, topY - 30, 14, 6);

    if (curNight > 0.35) {
      for (let i = 0; i < 3; i++) {
        const lx = worldToScreen(st.pos + 20 + i * 40);
        if (lx < -20 || lx > W + 20) continue;
        ctx.fillStyle = '#2a3444';
        ctx.fillRect(lx - 1, topY - 40, 2, 40);
        ctx.save();
        ctx.shadowColor = 'rgba(255,220,150,0.9)';
        ctx.shadowBlur = 18;
        ctx.fillStyle = '#ffe9a8';
        ctx.beginPath();
        ctx.arc(lx, topY - 42, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    const shown = Math.min(st.waiting, 14);
    for (let i = 0; i < shown; i++) {
      const px = worldToScreen(st.pos + 14 + i * 7.5);
      if (px < -10 || px > W + 10) continue;
      drawPerson(px, topY, COATS[i % COATS.length], 1);
    }
  }

  function drawPerson(x, baseY, color, alpha) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRect(x - 2.5, baseY - 12, 5, 9, 2);
    ctx.fill();
    ctx.fillStyle = '#e8c9a8';
    ctx.beginPath();
    ctx.arc(x, baseY - 14.5, 2.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawSignal(sig) {
    const x = worldToScreen(sig.pos);
    if (x < -30 || x > W + 30) return;

    ctx.fillStyle = '#2a3444';
    ctx.fillRect(x - 2, RAIL_Y - 58, 4, 58);

    if (sig.type === 'works') {
      ctx.fillStyle = '#ff8c28';
      ctx.fillRect(x - 7, RAIL_Y - 54, 14, 5);
    } else if (sig.type === 'crew') {
      ctx.fillStyle = '#e8eef8';
      ctx.fillRect(x - 7, RAIL_Y - 54, 14, 5);
    }

    ctx.fillStyle = '#1b2431';
    roundRect(x - 8, RAIL_Y - 92, 16, 36, 4);
    ctx.fill();

    const lamps = [
      { y: RAIL_Y - 84, on: sig.state === 'red', color: '#ff3b3b', glow: 'rgba(255,60,60,0.95)' },
      { y: RAIL_Y - 74, on: sig.state === 'yellow', color: '#ffd23f', glow: 'rgba(255,210,63,0.95)' },
      { y: RAIL_Y - 64, on: sig.state === 'green', color: '#35d07f', glow: 'rgba(53,208,127,0.95)' },
    ];

    // the works crew board flashes its red lamp while you're still too fast
    const poss = sig.poss !== undefined ? possessions[sig.poss] : null;
    const flashing = sig.type === 'crew' && sig.state === 'red' && poss &&
      train.v > poss.limit + 0.2 && train.pos > poss.crewSigPos - 250;

    for (const l of lamps) {
      if (l.on) {
        const blink = flashing && l.color === '#ff3b3b';
        const alpha = blink ? (Math.sin(state.time * 14) > 0 ? 1 : 0.2) : 1;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.shadowColor = l.glow;
        ctx.shadowBlur = blink ? 22 : 16;
        ctx.fillStyle = l.color;
        ctx.beginPath();
        ctx.arc(x, l.y, blink ? 5 : 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.beginPath();
        ctx.arc(x, l.y, 4.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  function drawWheels(x1, x2) {
    ctx.fillStyle = '#12181f';
    for (const cx of [x1, x2]) {
      ctx.beginPath();
      ctx.arc(cx, RAIL_Y - 6, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#3a4453';
      ctx.beginPath();
      ctx.arc(cx, RAIL_Y - 6, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#12181f';
    }
  }

  function drawLoco(x, w, lv) {
    const top = RAIL_Y - 56;
    const h = 44;

    drawWheels(x + w * 0.28, x + w * 0.72);

    const body = ctx.createLinearGradient(0, top, 0, top + h);
    body.addColorStop(0, lv.top);
    body.addColorStop(0.5, lv.mid);
    body.addColorStop(1, lv.bot);
    ctx.fillStyle = body;
    roundRect(x, top, w, h, 5);
    ctx.fill();

    ctx.fillStyle = lv.nose;
    ctx.beginPath();
    ctx.moveTo(x + w - 8, top);
    ctx.lineTo(x + w, top + 8);
    ctx.lineTo(x + w, top + h);
    ctx.lineTo(x + w - 8, top + h);
    ctx.closePath();
    ctx.fill();

    // cab window
    ctx.fillStyle = '#0f1a2b';
    roundRect(x + w * 0.62, top + 7, w * 0.28, 15, 3);
    ctx.fill();
    ctx.fillStyle = 'rgba(150,205,255,0.5)';
    roundRect(x + w * 0.64, top + 9, w * 0.24, 11, 2);
    ctx.fill();

    // side windows
    ctx.fillStyle = '#0f1a2b';
    roundRect(x + w * 0.10, top + 9, w * 0.18, 11, 2);
    ctx.fill();
    roundRect(x + w * 0.34, top + 9, w * 0.18, 11, 2);
    ctx.fill();

    ctx.fillStyle = '#ffb020';
    ctx.fillRect(x, top + h - 13, w, 4);

    // chimney
    ctx.fillStyle = '#2a3444';
    ctx.fillRect(x + w * 0.22, top - 8, 8, 9);
    ctx.fillStyle = '#3d4a5e';
    ctx.fillRect(x + w * 0.22 - 2, top - 11, 12, 4);

    // headlight
    ctx.save();
    ctx.shadowColor = 'rgba(255,236,170,0.95)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fff4c9';
    ctx.beginPath();
    ctx.arc(x + w - 4, top + 25, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const beam = ctx.createLinearGradient(x + w, 0, x + w + 150, 0);
    beam.addColorStop(0, 'rgba(255,236,170,' + (0.10 + curNight * 0.30).toFixed(3) + ')');
    beam.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x + w, top + 19);
    ctx.lineTo(x + w + 150, top - 10);
    ctx.lineTo(x + w + 150, top + 58);
    ctx.lineTo(x + w, top + 33);
    ctx.closePath();
    ctx.fill();
  }

  function drawCar(x, w, doorPos, lv) {
    const top = RAIL_Y - 52;
    const h = 40;

    drawWheels(x + w * 0.22, x + w * 0.78);

    const body = ctx.createLinearGradient(0, top, 0, top + h);
    body.addColorStop(0, lv.carTop);
    body.addColorStop(0.45, lv.carMid);
    body.addColorStop(1, lv.carBot);
    ctx.fillStyle = body;
    roundRect(x, top, w, h, 4);
    ctx.fill();

    ctx.fillStyle = '#0f1a2b';
    const winW = w * 0.16;
    for (let i = 0; i < 4; i++) {
      const wx = x + w * 0.06 + i * (winW + w * 0.05);
      if (wx + winW > x + w * 0.72) break;
      roundRect(wx, top + 8, winW, 12, 2);
      ctx.fill();
    }

    const doorW = w * 0.2;
    const dx = x + w - doorW - w * 0.06;
    const doorTop = top + 4;
    const doorH = h - 10;

    // dark interior revealed as the leaves slide apart
    ctx.fillStyle = '#0a0f16';
    ctx.fillRect(dx, doorTop, doorW, doorH);

    const leaf = (doorW / 2) * (1 - clamp(doorPos, 0, 1));
    if (leaf > 0.4) {
      ctx.fillStyle = lv.carBot;
      ctx.fillRect(dx, doorTop, leaf, doorH);
      ctx.fillRect(dx + doorW - leaf, doorTop, leaf, doorH);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(dx + leaf - 0.5, doorTop, 1, doorH);
      ctx.fillRect(dx + doorW - leaf - 0.5, doorTop, 1, doorH);
    }

    ctx.fillStyle = '#ffb020';
    ctx.fillRect(x, top + h - 11, w, 3);
  }

  function drawTrainAt(frontX, lv, doorPos) {
    const locoW = LOCO_LEN * PPM;
    const carW = CAR_LEN * PPM;
    const car1X = frontX - locoW - carW;
    const car2X = car1X - carW;

    if (car2X > W + 40 || frontX < -40) return;

    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(car2X, RAIL_Y + 2, locoW + carW * 2, 5);

    drawCar(car2X, carW, doorPos, lv);
    drawCar(car1X, carW, doorPos, lv);
    drawLoco(frontX - locoW, locoW, lv);
  }

  function drawFigures() {
    for (const f of figures) {
      const x = worldToScreen(f.x);
      if (x < -20 || x > W + 20) continue;
      drawPerson(x, RAIL_Y - 26, f.c, Math.max(0, f.a));
    }
  }

  function drawBirds(p) {
    if (p.night > 0.6) return;
    ctx.strokeStyle = 'rgba(30,40,55,' + (0.55 * (1 - p.night)).toFixed(2) + ')';
    ctx.lineWidth = 1.6;
    for (const b of birds) {
      const flap = Math.sin(b.p) * 3;
      ctx.beginPath();
      ctx.moveTo(b.x - 6, b.y + flap);
      ctx.quadraticCurveTo(b.x - 3, b.y - 2, b.x, b.y);
      ctx.quadraticCurveTo(b.x + 3, b.y - 2, b.x + 6, b.y + flap);
      ctx.stroke();
    }
  }

  // cab desk: notched power and brake handles plus the brake pipe
  function drawGauges() {
    const x = 22;
    const y = H - 106;

    ctx.fillStyle = 'rgba(6,10,18,0.62)';
    roundRect(x - 8, y - 12, 176, 96, 8);
    ctx.fill();

    ctx.font = 'bold 9px ui-sans-serif, system-ui, sans-serif';

    // power notches
    ctx.fillStyle = 'rgba(200,215,235,0.75)';
    ctx.fillText('POWER', x, y + 2);
    for (let i = 0; i < NOTCHES; i++) {
      const on = train.powerNotch > i + 0.05;
      ctx.fillStyle = on ? '#35d07f' : 'rgba(255,255,255,0.10)';
      roundRect(x + 48 + i * 13, y - 7, 10, 9, 2);
      ctx.fill();
    }

    // brake notches
    ctx.fillStyle = 'rgba(200,215,235,0.75)';
    ctx.fillText('BRAKE', x, y + 24);
    for (let i = 0; i < NOTCHES; i++) {
      const on = train.brakeNotch > i + 0.05;
      ctx.fillStyle = on ? '#ff4d4d' : 'rgba(255,255,255,0.10)';
      roundRect(x + 48 + i * 13, y + 15, 10, 9, 2);
      ctx.fill();
    }

    // brake pipe pressure
    ctx.fillStyle = 'rgba(200,215,235,0.75)';
    ctx.fillText('PIPE', x, y + 46);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    roundRect(x + 48, y + 38, 102, 7, 3.5);
    ctx.fill();
    ctx.fillStyle = '#ffb020';
    roundRect(x + 48, y + 38, Math.max(1, 102 * train.brakePipe), 7, 3.5);
    ctx.fill();

    // gradient
    const g = gradientAt(train.pos) * 1000;
    let gradTxt;
    if (Math.abs(g) < 1.5) gradTxt = 'LEVEL';
    else gradTxt = (g > 0 ? '↑ 1 in ' : '↓ 1 in ') + Math.round(1000 / Math.abs(g));

    ctx.fillStyle = 'rgba(200,215,235,0.75)';
    ctx.fillText('GRAD', x, y + 68);
    ctx.fillStyle = g < -1.5 ? '#ff9b9b' : g > 1.5 ? '#7ee2a8' : 'rgba(200,215,235,0.55)';
    ctx.fillText(gradTxt, x + 48, y + 68);
  }

  function drawProgress() {
    const x0 = 210;
    const x1 = W - 40;
    const y = H - 26;
    const last = stations[stations.length - 1];
    const total = last.pos + RUN_END_PAD;

    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();

    for (const st of stations) {
      const px = x0 + (st.pos / total) * (x1 - x0);
      ctx.fillStyle = st.served ? '#35d07f' : 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.arc(px, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (ai.active) {
      const ax = x0 + clamp(ai.pos / total, 0, 1) * (x1 - x0);
      ctx.fillStyle = '#4aa8f0';
      ctx.beginPath();
      ctx.arc(ax, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const tx = x0 + clamp(train.pos / total, 0, 1) * (x1 - x0);
    ctx.fillStyle = '#ffb020';
    ctx.beginPath();
    ctx.arc(tx, y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  function draw() {
    const p = paletteAt(state.cycleT);
    curNight = p.night;

    state.camPos = (state.variant === 'traffic' && traffic.trains.length)
      ? traffic.trains[traffic.focus].pos
      : train.pos;

    const camOffset = state.camPos * PPM;

    drawSky(p);
    drawHills(p, camOffset * 0.12, RAIL_Y - 70, 26, 0.0042, p.hillFar);
    drawHills(p, camOffset * 0.24, RAIL_Y - 34, 18, 0.0068, p.hillNear);
    drawTrees(p, camOffset * 0.45);
    drawBirds(p);

    // the world tilts with the gradient, pivoting on the train's wheels
    const tilt = -Math.atan(gradientAt(train.pos) * 4);
    ctx.save();
    ctx.translate(FRONT_X, RAIL_Y);
    ctx.rotate(tilt);
    ctx.translate(-FRONT_X, -RAIL_Y);

    drawGround(p);
    drawTrack(p);
    drawPossessions();

    for (const st of stations) drawStation(st);
    for (const s of signals) drawSignal(s);

    if (state.variant === 'traffic') {
      for (let i = 0; i < traffic.trains.length; i++) {
        const t = traffic.trains[i];
        drawTrainAt(worldToScreen(t.pos), t.livery, t.doorPos);
      }
    } else {
      if (ai.active) drawTrainAt(worldToScreen(ai.pos), LIVERY_AI, ai.doorPos);
      drawTrainAt(FRONT_X, LIVERY_PLAYER, train.doorPos);
    }

    drawFigures();

    ctx.restore();

    if (p.night > 0.02) {
      ctx.fillStyle = 'rgba(6,12,26,' + (p.night * 0.22).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);

    if (state.variant === 'traffic') {
      drawTrafficPanel();
    } else {
      drawGauges();
    }
    drawProgress();
  }

  function drawTrafficPanel() {
    const x = 18;
    const y = 18;
    const w = 218;
    const rowH = 20;
    const h = 26 + traffic.trains.length * rowH;

    ctx.fillStyle = 'rgba(6,10,18,0.74)';
    roundRect(x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)';
    ctx.lineWidth = 1;
    roundRect(x, y, w, h, 10);
    ctx.stroke();

    ctx.font = 'bold 9px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,176,32,0.9)';
    ctx.fillText('TRAFFIC', x + 12, y + 17);

    for (let i = 0; i < traffic.trains.length; i++) {
      const t = traffic.trains[i];
      const ry = y + 26 + i * rowH;
      const focused = i === traffic.focus;

      if (focused) {
        ctx.fillStyle = 'rgba(255,176,32,0.14)';
        roundRect(x + 6, ry - 10, w - 12, rowH - 4, 5);
        ctx.fill();
      }

      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillStyle = focused ? '#ffd894' : '#cfe0f5';
      ctx.fillText(t.name, x + 12, ry + 2);

      ctx.fillStyle = 'rgba(200,215,235,0.7)';
      ctx.fillText(String(Math.round(t.v * 3.6)).padStart(3, ' ') + ' km/h', x + 72, ry + 2);

      const st = stations[t.targetIdx];
      ctx.fillStyle = 'rgba(200,215,235,0.5)';
      ctx.fillText(st ? st.name.slice(0, 9) : 'clear', x + 142, ry + 2);
    }
  }

  /* ---------------- loop ---------------- */

  let last = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  /* ---------------- boot ---------------- */

  applyUpgrades();
  renderUpgrades();
  resetRun();
  syncHud();
  showScreen('menu');
  resize();
  requestAnimationFrame(frame);
})();
