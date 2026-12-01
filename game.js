/* Rail Rush — a small canvas train game. No dependencies. */
(() => {
  'use strict';

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const W = 480;
  const H = 720;
  const LANES = [W * 0.2, W * 0.5, W * 0.8];
  const TRAIN_Y = H - 150;
  const HIT_W = 21;
  const HIT_H = 46;
  const BEST_KEY = 'railrush.best';
  const BOOST_TIME = 3.2;

  const el = {
    score: document.getElementById('score'),
    best: document.getElementById('best'),
    speed: document.getElementById('speed'),
    overlay: document.getElementById('overlay'),
    menu: document.getElementById('screen-menu'),
    over: document.getElementById('screen-over'),
    pause: document.getElementById('screen-pause'),
    finalScore: document.getElementById('final-score'),
    finalCargo: document.getElementById('final-cargo'),
    finalBest: document.getElementById('final-best'),
    newBest: document.getElementById('new-best'),
    mute: document.getElementById('mute'),
    muteIcon: document.getElementById('mute-icon'),
    stage: document.getElementById('stage'),
  };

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

  let audioCtx = null;
  let muted = localStorage.getItem('railrush.muted') === '1';

  function syncMuteIcon() {
    el.muteIcon.textContent = muted ? '🔇' : '🔊';
    el.mute.setAttribute('aria-pressed', String(muted));
  }

  function beep(freq, dur, type, gain) {
    if (muted) return;
    try {
      if (!audioCtx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        audioCtx = new AC();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const amp = audioCtx.createGain();
      osc.type = type || 'square';
      osc.frequency.value = freq;
      const t = audioCtx.currentTime;
      amp.gain.setValueAtTime(gain || 0.05, t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(amp);
      amp.connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (_) { /* audio is a nice-to-have */ }
  }

  const S = {
    mode: 'menu',
    score: 0,
    cargo: 0,
    best: Number(localStorage.getItem(BEST_KEY) || 0) || 0,
    speed: 250,
    distance: 0,
    lane: 1,
    trainX: LANES[1],
    scroll: 0,
    entities: [],
    particles: [],
    spawnTimer: 0.8,
    smokeTimer: 0,
    shake: 0,
    flash: 0,
    boost: 0,
    cycleT: 0.02,
    time: 0,
  };

  el.best.textContent = String(S.best);

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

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

  function puff(x, y, opts) {
    const o = opts || {};
    S.particles.push({
      x, y,
      vx: o.vx !== undefined ? o.vx : rand(-14, 14),
      vy: o.vy !== undefined ? o.vy : rand(-46, -18),
      r: o.r !== undefined ? o.r : rand(3, 7),
      grow: o.grow !== undefined ? o.grow : rand(6, 16),
      life: 0,
      max: o.max !== undefined ? o.max : rand(0.5, 1.1),
      color: o.color || 'rgba(210,224,244,',
      gravity: o.gravity || 0,
    });
  }

  const CYCLE = [
    { at: 0.00, top: '#050a14', mid: '#0a1322', bot: '#0e1a2b', sleeper: '#1e2836', rail: '#5d6d85', vignette: 0.60, night: 1.00 },
    { at: 0.25, top: '#241a33', mid: '#5b3a4a', bot: '#8c5c4c', sleeper: '#3a2f3a', rail: '#8d8292', vignette: 0.44, night: 0.45 },
    { at: 0.50, top: '#1b3a5c', mid: '#2f6d9e', bot: '#4a93c4', sleeper: '#3b4a5c', rail: '#b8c6d6', vignette: 0.24, night: 0.00 },
    { at: 0.75, top: '#2b1b3a', mid: '#7a3a52', bot: '#c05a3a', sleeper: '#3a2a38', rail: '#9a8a9a', vignette: 0.46, night: 0.40 },
    { at: 1.00, top: '#050a14', mid: '#0a1322', bot: '#0e1a2b', sleeper: '#1e2836', rail: '#5d6d85', vignette: 0.60, night: 1.00 },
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
      top: mixHex(a.top, b.top, k),
      mid: mixHex(a.mid, b.mid, k),
      bot: mixHex(a.bot, b.bot, k),
      sleeper: mixHex(a.sleeper, b.sleeper, k),
      rail: mixHex(a.rail, b.rail, k),
      vignette: a.vignette + (b.vignette - a.vignette) * k,
      night: a.night + (b.night - a.night) * k,
    };
  }

  const SIZES = {
    crate: { w: 36, h: 36 },
    boost: { w: 34, h: 34 },
    barrier: { w: 50, h: 24 },
    rock: { w: 42, h: 36 },
    cow: { w: 46, h: 34 },
    signal: { w: 26, h: 42 },
  };

  const OBSTACLES = ['barrier', 'rock', 'cow', 'signal'];

  function spawnRow() {
    const lanes = [0, 1, 2];
    for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = lanes[i]; lanes[i] = lanes[j]; lanes[j] = tmp;
    }

    const meters = S.distance / 100;
    const blockedCount = meters > 120 && Math.random() < 0.34 ? 2 : 1;
    const blocked = lanes.slice(0, blockedCount);
    const y = -130;

    for (const lane of lanes) {
      if (blocked.includes(lane)) {
        S.entities.push({
          type: OBSTACLES[Math.floor(Math.random() * OBSTACLES.length)],
          lane, y: y + rand(-10, 10), hit: false,
        });
      } else if (Math.random() < 0.6) {
        const isBoost = Math.random() < 0.09;
        S.entities.push({
          type: isBoost ? 'boost' : 'crate',
          lane, y: y + rand(-16, 16), hit: false,
        });
      }
    }
  }

  function showScreen(name) {
    el.menu.hidden = name !== 'menu';
    el.over.hidden = name !== 'over';
    el.pause.hidden = name !== 'pause';
    el.overlay.hidden = name === null;
  }

  function startGame() {
    S.mode = 'playing';
    S.score = 0;
    S.cargo = 0;
    S.speed = 250;
    S.distance = 0;
    S.lane = 1;
    S.trainX = LANES[1];
    S.entities.length = 0;
    S.particles.length = 0;
    S.spawnTimer = 0.9;
    S.shake = 0;
    S.flash = 0;
    S.boost = 0;
    showScreen(null);
    syncHud();
    beep(520, 0.09, 'triangle', 0.05);
    setTimeout(() => beep(760, 0.12, 'triangle', 0.045), 90);
  }

  function gameOver() {
    S.mode = 'over';
    S.shake = 1;
    S.flash = 1;
    S.boost = 0;
    beep(150, 0.35, 'sawtooth', 0.09);

    for (let i = 0; i < 26; i++) {
      puff(S.trainX + rand(-24, 24), TRAIN_Y + rand(-40, 40), {
        vx: rand(-190, 190),
        vy: rand(-230, 90),
        r: rand(2, 6),
        grow: rand(-2, 4),
        max: rand(0.45, 1.0),
        color: Math.random() < 0.4 ? 'rgba(255,150,60,' : 'rgba(190,205,225,',
        gravity: 420,
      });
    }

    const isBest = S.score > S.best;
    if (isBest) {
      S.best = S.score;
      localStorage.setItem(BEST_KEY, String(S.best));
      el.best.textContent = String(S.best);
    }

    el.finalScore.textContent = String(S.score);
    el.finalCargo.textContent = String(S.cargo);
    el.finalBest.textContent = String(S.best);
    el.newBest.hidden = !isBest;

    setTimeout(() => {
      if (S.mode === 'over') showScreen('over');
    }, 480);
  }

  function togglePause() {
    if (S.mode === 'playing') {
      S.mode = 'paused';
      showScreen('pause');
    } else if (S.mode === 'paused') {
      S.mode = 'playing';
      showScreen(null);
    }
  }

  function move(dir) {
    if (S.mode !== 'playing') return;
    const next = clamp(S.lane + dir, 0, 2);
    if (next === S.lane) return;
    S.lane = next;
    beep(340, 0.05, 'square', 0.035);
  }

  function syncHud() {
    el.score.textContent = String(S.score);
    el.speed.textContent = String(Math.round(S.speed / 4));
  }

  function grabBoost(ex, ey) {
    S.boost = BOOST_TIME;
    beep(620, 0.07, 'triangle', 0.05);
    setTimeout(() => beep(880, 0.07, 'triangle', 0.05), 70);
    setTimeout(() => beep(1180, 0.12, 'triangle', 0.05), 140);
    for (let k = 0; k < 14; k++) {
      puff(ex, ey, {
        vx: rand(-160, 160), vy: rand(-180, 60),
        r: rand(2, 5), grow: -1, max: rand(0.35, 0.7),
        color: 'rgba(120,230,255,', gravity: 120,
      });
    }
  }

  function update(dt) {
    S.time += dt;
    S.cycleT += dt * 0.02;

    if (S.boost > 0) S.boost = Math.max(0, S.boost - dt);
    const boosting = S.boost > 0;

    let spd = 0;

    if (S.mode === 'playing') {
      const meters = S.distance / 100;
      S.speed = 250 + Math.min(470, meters * 0.55);
      spd = S.speed * (boosting ? 1.4 : 1);
      S.distance += spd * dt;
      S.score = S.cargo * 10 + Math.floor(S.distance / 100);

      S.spawnTimer -= dt;
      if (S.spawnTimer <= 0) {
        spawnRow();
        S.spawnTimer = Math.max(0.42, 1.0 - meters * 0.0007) + rand(-0.1, 0.14);
      }
    }

    const scrollSpeed = S.mode === 'playing' ? spd : S.mode === 'menu' ? 130 : 0;
    S.scroll += scrollSpeed * dt;

    const targetX = LANES[S.lane];
    S.trainX += (targetX - S.trainX) * Math.min(1, dt * 14);

    for (let i = S.entities.length - 1; i >= 0; i--) {
      const e = S.entities[i];
      if (S.mode === 'playing') e.y += spd * dt;

      if (S.mode === 'playing' && !e.hit) {
        const size = SIZES[e.type];
        const ex = LANES[e.lane];
        const overlapX = Math.abs(ex - S.trainX) < HIT_W + size.w / 2 - 6;
        const overlapY = Math.abs(e.y - TRAIN_Y) < HIT_H + size.h / 2 - 4;

        if (overlapX && overlapY) {
          e.hit = true;

          if (e.type === 'crate') {
            S.cargo += 1;
            beep(880 + Math.min(360, S.cargo * 6), 0.08, 'triangle', 0.045);
            for (let k = 0; k < 9; k++) {
              puff(ex, e.y, {
                vx: rand(-120, 120), vy: rand(-150, 40),
                r: rand(2, 4), grow: -1, max: rand(0.3, 0.6),
                color: 'rgba(255,196,77,', gravity: 260,
              });
            }
            S.entities.splice(i, 1);
            continue;
          }

          if (e.type === 'boost') {
            grabBoost(ex, e.y);
            S.entities.splice(i, 1);
            continue;
          }

          if (boosting) {
            S.score += 5;
            S.shake = Math.max(S.shake, 0.35);
            beep(200, 0.1, 'sawtooth', 0.05);
            for (let k = 0; k < 12; k++) {
              puff(ex, e.y, {
                vx: rand(-200, 200), vy: rand(-160, 120),
                r: rand(2, 6), grow: -1, max: rand(0.3, 0.65),
                color: 'rgba(255,140,90,', gravity: 380,
              });
            }
            S.entities.splice(i, 1);
            continue;
          }

          gameOver();
        }
      }

      if (e.y > H + 140) S.entities.splice(i, 1);
    }

    S.smokeTimer -= dt;
    if (S.smokeTimer <= 0 && S.mode !== 'paused') {
      S.smokeTimer = 0.085;
      puff(S.trainX + rand(-3, 3), TRAIN_Y - 60, {
        vx: rand(-26, 4), vy: rand(-70, -40),
        r: rand(3, 6), grow: rand(10, 22), max: rand(0.7, 1.3),
      });
    }

    for (let i = S.particles.length - 1; i >= 0; i--) {
      const p = S.particles[i];
      p.life += dt;
      if (p.life >= p.max) { S.particles.splice(i, 1); continue; }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r += p.grow * dt;
    }

    if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 2.2);
    if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 2.6);

    if (S.mode === 'playing') syncHud();
  }

  function drawBackground(p) {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, p.top);
    g.addColorStop(0.55, p.mid);
    g.addColorStop(1, p.bot);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.014)';
    const off = S.scroll * 0.35 % 90;
    for (let y = -90 + off; y < H + 90; y += 90) {
      ctx.fillRect(0, y, W, 2);
    }

    if (p.night > 0.01) {
      ctx.fillStyle = 'rgba(6,12,26,' + (p.night * 0.20).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawTracks(p) {
    const spacing = 46;
    const off = S.scroll % spacing;

    for (let i = 0; i < LANES.length; i++) {
      const x = LANES[i];

      const bg = ctx.createLinearGradient(x - 50, 0, x + 50, 0);
      bg.addColorStop(0, 'rgba(255,255,255,0)');
      bg.addColorStop(0.5, 'rgba(255,255,255,0.045)');
      bg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = bg;
      ctx.fillRect(x - 50, 0, 100, H);

      ctx.fillStyle = p.sleeper;
      for (let y = -spacing + off; y < H + spacing; y += spacing) {
        ctx.fillRect(x - 38, y, 76, 9);
      }

      ctx.fillStyle = p.rail;
      ctx.fillRect(x - 23, 0, 5, H);
      ctx.fillRect(x + 18, 0, 5, H);
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillRect(x - 23, 0, 2, H);
      ctx.fillRect(x + 18, 0, 2, H);
    }
  }

  function drawCrate(x, y) {
    const s = 36;
    ctx.save();
    ctx.shadowColor = 'rgba(255,176,32,0.65)';
    ctx.shadowBlur = 18;
    const g = ctx.createLinearGradient(x - s / 2, y - s / 2, x + s / 2, y + s / 2);
    g.addColorStop(0, '#ffd166');
    g.addColorStop(1, '#e08c00');
    ctx.fillStyle = g;
    roundRect(x - s / 2, y - s / 2, s, s, 6);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = 'rgba(90,52,0,0.55)';
    ctx.lineWidth = 2.5;
    roundRect(x - s / 2 + 1, y - s / 2 + 1, s - 2, s - 2, 6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - s / 2 + 5, y - s / 2 + 5);
    ctx.lineTo(x + s / 2 - 5, y + s / 2 - 5);
    ctx.moveTo(x + s / 2 - 5, y - s / 2 + 5);
    ctx.lineTo(x - s / 2 + 5, y + s / 2 - 5);
    ctx.stroke();
  }

  function drawBoost(x, y) {
    const s = 34;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.PI / 4);
    ctx.shadowColor = 'rgba(90,220,255,0.9)';
    ctx.shadowBlur = 22;
    const g = ctx.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2);
    g.addColorStop(0, '#b6f4ff');
    g.addColorStop(1, '#12a8d8');
    ctx.fillStyle = g;
    roundRect(-s / 2, -s / 2, s, s, 6);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#06303f';
    ctx.beginPath();
    ctx.moveTo(2, -11);
    ctx.lineTo(-8, 2);
    ctx.lineTo(-1, 2);
    ctx.lineTo(-3, 11);
    ctx.lineTo(8, -2);
    ctx.lineTo(1, -2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawBarrier(x, y) {
    const w = 50, h = 24;
    ctx.save();
    ctx.shadowColor = 'rgba(255,70,70,0.5)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#e63946';
    roundRect(x - w / 2, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    roundRect(x - w / 2, y - h / 2, w, h, 4);
    ctx.clip();
    ctx.fillStyle = '#f7f7f7';
    for (let i = -h; i < w; i += 16) {
      ctx.beginPath();
      ctx.moveTo(x - w / 2 + i, y + h / 2);
      ctx.lineTo(x - w / 2 + i + 8, y + h / 2);
      ctx.lineTo(x - w / 2 + i + 8 + h, y - h / 2);
      ctx.lineTo(x - w / 2 + i + h, y - h / 2);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.fillStyle = '#8b1e28';
    ctx.fillRect(x - w / 2 - 3, y - h / 2 - 4, 6, h + 8);
    ctx.fillRect(x + w / 2 - 3, y - h / 2 - 4, 6, h + 8);
  }

  function drawRock(x, y) {
    const w = 42, h = 36;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    const g = ctx.createLinearGradient(x, y - h / 2, x, y + h / 2);
    g.addColorStop(0, '#8b97a8');
    g.addColorStop(1, '#4c5666');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y + h / 2 - 4);
    ctx.lineTo(x - w / 2 + 8, y - h / 2 + 6);
    ctx.lineTo(x - 2, y - h / 2);
    ctx.lineTo(x + w / 2 - 6, y - h / 2 + 10);
    ctx.lineTo(x + w / 2, y + h / 2 - 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + 8, y - h / 2 + 6);
    ctx.lineTo(x - 2, y - h / 2);
    ctx.lineTo(x - 4, y - 2);
    ctx.closePath();
    ctx.fill();
  }

  function drawCow(x, y) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 4;

    ctx.fillStyle = '#3a2b22';
    ctx.fillRect(x - 15, y + 4, 5, 13);
    ctx.fillRect(x + 10, y + 4, 5, 13);

    ctx.fillStyle = '#f2ece2';
    ctx.beginPath();
    ctx.ellipse(x - 2, y - 2, 21, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f2ece2';
    ctx.beginPath();
    ctx.ellipse(x + 18, y - 8, 9, 7, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#d9cfc0';
    ctx.beginPath();
    ctx.ellipse(x + 12, y - 15, 4, 2.5, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 24, y - 15, 4, 2.5, 0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#e2a3a3';
    ctx.beginPath();
    ctx.ellipse(x + 24, y - 5, 4.5, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#3a2b22';
    ctx.beginPath();
    ctx.ellipse(x - 10, y - 5, 6, 5, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x + 4, y + 1, 4.5, 4, -0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1b1410';
    ctx.beginPath();
    ctx.arc(x + 20, y - 10, 1.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawSignal(x, y) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#2a3444';
    roundRect(x - 3, y - 4, 6, 26, 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#1b2431';
    roundRect(x - 11, y - 22, 22, 22, 5);
    ctx.fill();

    ctx.save();
    ctx.shadowColor = 'rgba(255,60,60,0.95)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#ff3b3b';
    ctx.beginPath();
    ctx.arc(x, y - 12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.arc(x - 1.5, y - 13.5, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTrain(x, y, p) {
    const boosting = S.boost > 0;

    const beamAlpha = 0.10 + p.night * 0.24;
    const beam = ctx.createLinearGradient(0, y - 52, 0, y - 300);
    beam.addColorStop(0, 'rgba(255,236,170,' + beamAlpha.toFixed(3) + ')');
    beam.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x - 15, y - 50);
    ctx.lineTo(x + 15, y - 50);
    ctx.lineTo(x + 74, y - 300);
    ctx.lineTo(x - 74, y - 300);
    ctx.closePath();
    ctx.fill();

    if (boosting) {
      const pulse = 0.55 + 0.45 * Math.sin(S.time * 18);
      ctx.save();
      ctx.shadowColor = 'rgba(90,220,255,0.95)';
      ctx.shadowBlur = 34 * pulse;
      ctx.strokeStyle = 'rgba(120,235,255,' + (0.35 + 0.35 * pulse).toFixed(3) + ')';
      ctx.lineWidth = 3;
      roundRect(x - 33, y - 58, 66, 116, 16);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y + 52, 32, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#1b2431';
    roundRect(x - 30, y - 34, 8, 74, 3); ctx.fill();
    roundRect(x + 22, y - 34, 8, 74, 3); ctx.fill();

    const body = ctx.createLinearGradient(x - 27, 0, x + 27, 0);
    body.addColorStop(0, '#b8342f');
    body.addColorStop(0.42, '#f0524a');
    body.addColorStop(1, '#8f2420');
    ctx.fillStyle = body;
    roundRect(x - 27, y - 52, 54, 104, 12);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    roundRect(x - 20, y - 48, 12, 96, 6);
    ctx.fill();

    ctx.fillStyle = boosting ? '#7ce8ff' : '#ffb020';
    ctx.fillRect(x - 27, y + 6, 54, 7);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x - 27, y + 13, 54, 2);

    ctx.fillStyle = '#0f1a2b';
    roundRect(x - 17, y - 40, 34, 30, 7);
    ctx.fill();
    const glass = ctx.createLinearGradient(x - 17, y - 40, x + 17, y - 10);
    glass.addColorStop(0, 'rgba(150,205,255,0.55)');
    glass.addColorStop(1, 'rgba(90,150,220,0.15)');
    ctx.fillStyle = glass;
    roundRect(x - 15, y - 38, 30, 26, 6);
    ctx.fill();

    ctx.fillStyle = '#2a3444';
    roundRect(x - 9, y - 62, 18, 14, 4);
    ctx.fill();
    ctx.fillStyle = '#3d4a5e';
    roundRect(x - 11, y - 66, 22, 6, 3);
    ctx.fill();

    ctx.save();
    ctx.shadowColor = 'rgba(255,236,170,0.95)';
    ctx.shadowBlur = 20;
    ctx.fillStyle = '#fff4c9';
    ctx.beginPath();
    ctx.arc(x, y - 46, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#2a3444';
    roundRect(x - 8, y + 50, 16, 8, 3);
    ctx.fill();

    if (boosting) {
      const w = 62;
      const k = S.boost / BOOST_TIME;
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      roundRect(x - w / 2, y - 92, w, 7, 3.5);
      ctx.fill();
      ctx.fillStyle = '#7ce8ff';
      roundRect(x - w / 2 + 1, y - 91, Math.max(2, (w - 2) * k), 5, 2.5);
      ctx.fill();
    }
  }

  function drawParticles() {
    for (const p of S.particles) {
      const t = p.life / p.max;
      const alpha = (1 - t) * 0.55;
      ctx.fillStyle = p.color + alpha.toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(0.5, p.r), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function draw() {
    const p = paletteAt(S.cycleT);

    ctx.save();

    if (S.shake > 0) {
      const m = S.shake * 9;
      ctx.translate(rand(-m, m), rand(-m, m));
    }

    drawBackground(p);
    drawTracks(p);

    for (const e of S.entities) {
      const x = LANES[e.lane];
      if (e.type === 'crate') drawCrate(x, e.y);
      else if (e.type === 'boost') drawBoost(x, e.y);
      else if (e.type === 'barrier') drawBarrier(x, e.y);
      else if (e.type === 'cow') drawCow(x, e.y);
      else if (e.type === 'signal') drawSignal(x, e.y);
      else drawRock(x, e.y);
    }

    drawTrain(S.trainX, TRAIN_Y, p);
    drawParticles();

    const streakFrom = S.boost > 0 ? 300 : 430;
    if (S.mode === 'playing' && S.speed > streakFrom) {
      const a = Math.min(0.18, (S.speed - streakFrom) / 1600);
      ctx.strokeStyle = 'rgba(180,210,255,' + a.toFixed(3) + ')';
      ctx.lineWidth = 2;
      const off = S.scroll * 1.6 % 120;
      for (let y = -120 + off; y < H; y += 120) {
        ctx.beginPath();
        ctx.moveTo(6, y);
        ctx.lineTo(6, y + 42);
        ctx.moveTo(W - 6, y + 60);
        ctx.lineTo(W - 6, y + 102);
        ctx.stroke();
      }
    }

    ctx.restore();

    if (S.flash > 0) {
      ctx.fillStyle = 'rgba(255,90,90,' + (S.flash * 0.32).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
    }

    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.32, W / 2, H / 2, H * 0.78);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,' + p.vignette.toFixed(2) + ')');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);
  }

  let last = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  window.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { e.preventDefault(); move(-1); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { e.preventDefault(); move(1); }
    else if (k === ' ' || k === 'Enter') {
      e.preventDefault();
      if (S.mode === 'menu' || S.mode === 'over') startGame();
      else if (S.mode === 'paused') togglePause();
    } else if (k === 'Escape' || k === 'p' || k === 'P') {
      e.preventDefault();
      togglePause();
    }
  }, { passive: false });

  let touchStart = null;

  canvas.addEventListener('pointerdown', (e) => {
    touchStart = { x: e.clientX, y: e.clientY, t: performance.now() };
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!touchStart) return;
    const dx = e.clientX - touchStart.x;
    const dy = e.clientY - touchStart.y;
    const dt = performance.now() - touchStart.t;
    touchStart = null;

    if (S.mode !== 'playing') return;

    if (Math.abs(dx) > 24 && Math.abs(dx) > Math.abs(dy)) {
      move(dx > 0 ? 1 : -1);
    } else if (dt < 260 && Math.abs(dx) < 24 && Math.abs(dy) < 24) {
      const rect = canvas.getBoundingClientRect();
      move(e.clientX - rect.left < rect.width / 2 ? -1 : 1);
    }
  });

  document.querySelectorAll('[data-move]').forEach((btn) => {
    btn.addEventListener('click', () => move(Number(btn.dataset.move)));
  });

  document.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.action;
      if (a === 'start') startGame();
      else if (a === 'resume' || a === 'pause') togglePause();
    });
  });

  el.mute.addEventListener('click', () => {
    muted = !muted;
    localStorage.setItem('railrush.muted', muted ? '1' : '0');
    syncMuteIcon();
    if (!muted) beep(660, 0.07, 'triangle', 0.04);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && S.mode === 'playing') togglePause();
  });

  syncMuteIcon();
  showScreen('menu');
  resize();
  requestAnimationFrame(frame);
})();
