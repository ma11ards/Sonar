/* Interactive parts of the sonar explainer. Physics lives in physics.js. */
{
  const P = window.SonarPhysics;
  const $ = id => document.getElementById(id);
  const D2R = Math.PI / 180;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const css = getComputedStyle(document.documentElement);
  const V = n => css.getPropertyValue(n).trim();
  const COL = { ink: V('--ink'), mute: V('--mute'), foam: V('--foam'), red: V('--red'), haze: V('--haze') };
  const FONT = '600 13px Barlow, system-ui, sans-serif';
  const pad3 = n => String(Math.round(n) % 360).padStart(3, '0');

  // Everything a visitor sets, kept across page reloads where the host supports it.
  const state = {
    sensor: 'bow', pingR: 20,
    season: 'winter', view: 'near', src: 7, rays: true, sub: { near: [10000, 250], far: [55000, 60] },
    spd: 16, sea: 53, beam: 38, found: { m: 1 }, cls: {},
    leg: 1, tmaR: 8, truth: false,
    quiz: {}
  };

  // ---------- helpers ----------
  function fit(cv) {
    const r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    return { g, w: r.width, h: r.height };
  }
  function label(g, s, x, y, align, color, font) {
    g.font = font || FONT; g.textAlign = align || 'left'; g.textBaseline = 'alphabetic';
    g.lineJoin = 'round'; g.lineWidth = 3.5; g.strokeStyle = 'rgba(3,22,29,.9)';
    g.strokeText(s, x, y); g.fillStyle = color || COL.ink; g.fillText(s, x, y);
  }
  function pressSeg(box, v) {
    box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
  }
  function onSeg(box, fn) {
    box.addEventListener('click', e => { const b = e.target.closest('button'); if (b && box.contains(b)) fn(b.dataset.v); });
  }
  function makeLut(stops) {
    const out = [];
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let k = 0;
      while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
      const [t0, c0] = stops[k], [t1, c1] = stops[k + 1], f = (t - t0) / (t1 - t0);
      out.push(c0.map((c, j) => Math.round(c + (c1[j] - c) * f)));
    }
    return out;
  }
  const LUT = makeLut([[0, [4, 22, 29]], [0.35, [16, 78, 94]], [0.7, [82, 180, 197]], [1, [238, 252, 255]]]);
  const SHADOW = [1, 8, 11];

  // ---------- hero: sensor picker ----------
  // Where each sensor's part of the scene is, in the drawing's 1000-unit width.
  const SENSOR_X = { bow: 760, vds: 570, tow: 300, dip: 800 };
  function setSensor(k, smooth) {
    state.sensor = k;
    $('hero').setAttribute('data-sensor', k);
    pressSeg($('sensorBtns'), k);
    // On a phone the scene scrolls sideways: bring the chosen sensor into view.
    const sc = $('hero').parentElement;
    if (sc.scrollWidth > sc.clientWidth + 1) {
      const x = SENSOR_X[k] * $('hero').getBoundingClientRect().width / 1000;
      sc.scrollTo({ left: x - sc.clientWidth / 2, behavior: smooth && !reduce ? 'smooth' : 'auto' });
    }
  }
  onSeg($('sensorBtns'), k => setSensor(k, true));

  // ---------- 1. active vs passive ----------
  const ping = { mode: 'idle', start: 0, raf: 0, done: false, phase: '' };
  const SPEEDUP = 12, PING_BRG = 70;
  const ranges = P.pingRanges();
  function ring(g, x, y, r) { g.beginPath(); g.arc(x, y, Math.max(r, 0), 0, Math.PI * 2); g.stroke(); }
  function pingLog(phase, html) {
    if (ping.phase === phase) return;
    ping.phase = phase;
    $('pingLog').innerHTML = html;
  }
  function drawPing(now) {
    const { g, w, h } = fit($('pingCv'));
    const s = (w - 36) / 46, ox = 20 + 1.5 * s, oy = h * 0.74;
    const R = state.pingR, b = PING_BRG * D2R;
    const sx = ox + Math.sin(b) * R * s, sy = oy - Math.cos(b) * R * s;
    g.clearRect(0, 0, w, h);
    g.lineWidth = 1; g.strokeStyle = 'rgba(163,188,195,.18)';
    for (let k = 10; k <= 40; k += 10) {
      ring(g, ox, oy, k * s);
      label(g, k + ' km', ox + k * s, oy + 18, 'center', COL.mute);
    }
    label(g, 'N', ox, 16, 'center', COL.mute);
    // own ship, seen from above, heading north
    g.fillStyle = COL.haze;
    g.beginPath(); g.moveTo(ox, oy - 14); g.quadraticCurveTo(ox + 6, oy - 4, ox + 4, oy + 10);
    g.lineTo(ox - 4, oy + 10); g.quadraticCurveTo(ox - 6, oy - 4, ox, oy - 14); g.fill();
    label(g, 'you', ox + 10, oy - 6, 'left', COL.ink);
    // submarine
    g.fillStyle = '#0d171b'; g.strokeStyle = COL.red; g.lineWidth = 2;
    g.beginPath(); g.ellipse(sx, sy, 11, 4, -0.35, 0, Math.PI * 2); g.fill(); g.stroke();

    if (ping.mode === 'ping') {
      const t = Math.max(0, ((now || performance.now()) - ping.start) / 1000 * SPEEDUP);
      const tHit = R / 1.5, tEcho = 2 * tHit, bud = P.pingBudget(R * 1000), heard = bud.echoExcess >= 0;
      const r1 = 1.5 * t;
      if (r1 < 80) { g.strokeStyle = `rgba(223,247,251,${Math.max(0.15, 0.95 - r1 / 80)})`; g.lineWidth = 2; ring(g, ox, oy, r1 * s); }
      if (t > tHit && t < tEcho) {
        g.strokeStyle = heard ? 'rgba(242,96,63,.95)' : 'rgba(242,96,63,.4)'; g.lineWidth = 2;
        g.setLineDash(heard ? [] : [4, 5]); ring(g, sx, sy, 1.5 * (t - tHit) * s); g.setLineDash([]);
      }
      if (t >= tHit) label(g, 'heard your ping', sx, sy - 12, 'center', COL.red);
      if (t >= tEcho && heard) {
        g.strokeStyle = COL.foam; g.lineWidth = 2; g.strokeRect(sx - 9, sy - 9, 18, 18);
        label(g, R.toFixed(1) + ' km', sx, sy + 24, 'center', COL.foam);
      }
      label(g, `t = ${Math.min(t, tEcho).toFixed(1)} s`, 12, 20, 'left', COL.ink, '600 15px Barlow, system-ui, sans-serif');
      if (t < tHit) pingLog('out', 'Ping sent. Sound covers 1.5 km every second…');
      else if (t < tEcho) pingLog('hit', `The submarine heard your ping after <b>${tHit.toFixed(1)} s</b>. It now knows a warship is hunting, and on what bearing. Your echo is still on its way back…`);
      else {
        pingLog('done', heard
          ? `Echo after <b>${tEcho.toFixed(1)} s</b>. Range = 1,500 × ${tEcho.toFixed(1)} ÷ 2 = <b>${R.toFixed(1)} km</b>.`
          : `<span class="bad">Nothing came back above the noise.</span> The echo was ${(-bud.echoExcess).toFixed(0)} dB too weak, but the submarine heard your ping ${bud.interceptExcess.toFixed(0)} dB above what it needed.`);
        if (t > tEcho + 1) ping.done = true;
      }
    } else if (ping.mode === 'listen') {
      const far = 70;
      g.strokeStyle = 'rgba(223,247,251,.85)'; g.lineWidth = 2; g.setLineDash([7, 6]);
      g.beginPath(); g.moveTo(ox, oy); g.lineTo(ox + Math.sin(b) * far * s, oy - Math.cos(b) * far * s); g.stroke(); g.setLineDash([]);
      for (let k = 5; k <= 45; k += 10) label(g, '?', ox + Math.sin(b) * k * s - 8, oy - Math.cos(b) * k * s - 8, 'center', COL.foam, '700 16px Barlow, system-ui, sans-serif');
    }
  }
  function pingLoop(now) {
    drawPing(now);
    if (ping.mode === 'ping' && !ping.done) ping.raf = requestAnimationFrame(pingLoop);
  }
  function pingMeters() {
    const bud = P.pingBudget(state.pingR * 1000), T = P.PING;
    const pct = v => Math.max(0, Math.min(100, (v - 40) / 120 * 100)) + '%';
    $('mEcho').style.width = pct(bud.echo); $('kEcho').style.left = pct(T.echoThreshold);
    $('mSub').style.width = pct(bud.atSub); $('kSub').style.left = pct(T.interceptThreshold);
    const ex = bud.echoExcess;
    $('vEcho').textContent = `${bud.echo.toFixed(0)} dB: ${Math.abs(ex).toFixed(0)} dB ${ex >= 0 ? 'above' : 'below'} what you need`;
    $('vSub').textContent = `${bud.atSub.toFixed(0)} dB: ${Math.abs(bud.interceptExcess).toFixed(0)} dB ${bud.interceptExcess >= 0 ? 'above' : 'below'} what it needs`;
    $('pingROut').textContent = state.pingR + ' km';
  }
  $('rEcho').style.width = (ranges.echo / ranges.intercept * 100) + '%';
  $('rEchoV').textContent = Math.round(ranges.echo / 1000) + ' km';
  $('rInt').style.width = '100%';
  $('rIntV').textContent = Math.round(ranges.intercept / 1000) + ' km';
  $('pingR').addEventListener('input', e => {
    state.pingR = +e.target.value;
    if (ping.mode === 'ping') { cancelAnimationFrame(ping.raf); ping.mode = 'idle'; pingLog('idle', 'Press Ping to send a pulse.'); }
    pingMeters(); drawPing();
  });
  $('pingBtn').addEventListener('click', () => {
    cancelAnimationFrame(ping.raf);
    ping.mode = 'ping'; ping.done = false; ping.phase = '';
    ping.start = performance.now();
    if (reduce) ping.start -= (2 * state.pingR / 1.5 + 1.5) / SPEEDUP * 1000;
    ping.raf = requestAnimationFrame(pingLoop);
  });
  $('listenBtn').addEventListener('click', () => {
    cancelAnimationFrame(ping.raf);
    ping.mode = 'listen';
    pingLog('listen', `Passive: something is making noise on bearing <b>${pad3(PING_BRG)}°</b>. How far away? Anywhere along this line. And the submarine has no idea you are listening.`);
    drawPing();
  });

  // ---------- 2. layers: ray-traced sound field ----------
  const ray = { cache: new Map(), f: null, img: null, L: null, drag: false, timer: 0 };
  function fieldImage(f) {
    const cv = document.createElement('canvas');
    cv.width = f.nr; cv.height = f.nz;
    const g = cv.getContext('2d'), im = g.createImageData(f.nr, f.nz), d = im.data;
    const lo = f.maxRange > 50000 ? 66 : 55, hi = f.maxRange > 50000 ? 120 : 112;
    for (let i = 0; i < f.tl.length; i++) {
      const v = f.tl[i];
      const c = isFinite(v) ? LUT[Math.max(0, Math.min(255, Math.round((1 - (v - lo) / (hi - lo)) * 255)))] : SHADOW;
      d[i * 4] = c[0]; d[i * 4 + 1] = c[1]; d[i * 4 + 2] = c[2]; d[i * 4 + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    return cv;
  }
  function computeRay() {
    const key = state.season + '|' + state.view + '|' + state.src;
    let f = ray.cache.get(key);
    if (!f) {
      f = P.field(state.season, state.view, state.src);
      f.cz = P.czRange(f, 30000, 95000, 200);
      f.img = fieldImage(f);
      ray.cache.set(key, f);
      if (ray.cache.size > 16) ray.cache.delete(ray.cache.keys().next().value);
    }
    ray.f = f;
    drawRay();
  }
  function scheduleRay() {
    $('rayOut').textContent = 'Computing the sound field…';
    clearTimeout(ray.timer);
    ray.timer = setTimeout(computeRay, 30);
  }
  function drawRay() {
    const f = ray.f;
    if (!f) return;
    const { g, w, h } = fit($('rayCv'));
    const inset = w < 520 ? 56 : 86;
    const L = ray.L = { x0: inset + 8, x1: w - 10, y0: 26, y1: h - 26 };
    const X = r => L.x0 + r / f.maxRange * (L.x1 - L.x0), Y = z => L.y0 + z / f.maxDepth * (L.y1 - L.y0);
    const prof = P.PROFILES[state.season], near = state.view === 'near';
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = true;
    g.drawImage(f.img, L.x0, L.y0, L.x1 - L.x0, L.y1 - L.y0);
    g.save();
    g.beginPath(); g.rect(L.x0, L.y0, L.x1 - L.x0, L.y1 - L.y0); g.clip();
    if (state.rays) {
      g.strokeStyle = 'rgba(238,252,255,.3)'; g.lineWidth = 1;
      f.paths.forEach(p => {
        g.beginPath(); g.moveTo(X(0), Y(state.src));
        for (let i = 0; i < p.length; i += 2) g.lineTo(X(p[i]), Y(p[i + 1]));
        g.stroke();
      });
    }
    g.setLineDash([6, 6]); g.lineWidth = 1.5; g.strokeStyle = 'rgba(223,247,251,.75)';
    g.beginPath(); g.moveTo(L.x0, Y(prof.layer)); g.lineTo(L.x1, Y(prof.layer)); g.stroke();
    if (!near) { g.strokeStyle = 'rgba(223,247,251,.35)'; g.beginPath(); g.moveTo(L.x0, Y(1000)); g.lineTo(L.x1, Y(1000)); g.stroke(); }
    g.setLineDash([]);
    g.restore();
    label(g, `layer ${prof.layer} m`, L.x1 - 4, Y(prof.layer) - 5, 'right', COL.foam);
    if (!near) label(g, 'sound channel axis', L.x1 - 4, Y(1000) - 5, 'right', COL.mute);
    // axes
    const rStep = near ? 5000 : 20000, zStep = near ? 100 : 1000;
    for (let r = 0; r <= f.maxRange; r += rStep) label(g, (r / 1000) + (r === f.maxRange ? ' km' : ''), Math.min(X(r), L.x1 - 14), h - 8, 'center', COL.mute);
    for (let z = zStep; z < f.maxDepth; z += zStep) label(g, near ? z + ' m' : (z / 1000) + ' km', L.x0 + 4, Y(z) + 4, 'left', COL.mute);
    // sound-speed profile inset
    let cmin = Infinity, cmax = -Infinity;
    const pts = [];
    for (let i = 0; i <= 200; i++) { const z = f.maxDepth * i / 200, c = P.speedAt(prof, z); pts.push([z, c]); cmin = Math.min(cmin, c); cmax = Math.max(cmax, c); }
    g.fillStyle = '#062a35'; g.fillRect(4, L.y0, inset - 4, L.y1 - L.y0);
    g.strokeStyle = COL.foam; g.lineWidth = 2; g.beginPath();
    pts.forEach(([z, c], i) => { const x = 10 + (c - cmin) / (cmax - cmin) * (inset - 20), y = Y(z); i ? g.lineTo(x, y) : g.moveTo(x, y); });
    g.stroke();
    label(g, 'speed →', 6, L.y0 - 8, 'left', COL.mute);
    if (inset > 70) { label(g, Math.round(cmin) + '', 8, L.y1 + 18, 'left', COL.mute); label(g, Math.round(cmax) + '', inset, L.y1 + 18, 'right', COL.mute); }
    // ship and sensor
    g.fillStyle = COL.haze;
    g.beginPath(); g.moveTo(L.x0 - 2, L.y0 - 2); g.lineTo(L.x0 + 26, L.y0 - 2); g.lineTo(L.x0 + 30, L.y0 - 9); g.lineTo(L.x0 + 2, L.y0 - 7); g.closePath(); g.fill();
    g.fillStyle = '#fff'; g.strokeStyle = '#03161d'; g.lineWidth = 2;
    g.beginPath(); g.arc(X(0) + 3, Y(state.src), 5, 0, Math.PI * 2); g.fill(); g.stroke();
    if (!near && isFinite(f.cz.range)) {
      const cx = X(f.cz.range);
      g.fillStyle = COL.foam; g.beginPath(); g.moveTo(cx - 6, L.y0 - 10); g.lineTo(cx + 6, L.y0 - 10); g.lineTo(cx, L.y0 - 2); g.fill();
      label(g, `convergence zone ≈ ${Math.round(f.cz.range / 1000)} km`, Math.min(cx, w - 120), L.y0 - 13, 'center', COL.foam);
    }
    // submarine
    const [sr, sz] = state.sub[state.view];
    const px = X(sr), py = Y(sz), tl = P.tlAt(f, sr, sz), shadow = !isFinite(tl) || tl > 115;
    g.fillStyle = '#0d171b'; g.strokeStyle = COL.red; g.lineWidth = 2.5;
    g.beginPath(); g.ellipse(px, py, 13, 5, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    const txt = shadow ? 'shadow' : tl.toFixed(0) + ' dB';
    const right = px < L.x1 - 90;
    label(g, txt, px + (right ? 18 : -18), py + 5, right ? 'left' : 'right', shadow ? COL.red : COL.foam, '700 15px Barlow, system-ui, sans-serif');
    rayReadout(sr, sz, tl);
  }
  function rayReadout(r, z, tl) {
    const where = `Submarine at <b>${Math.round(z)} m</b>, <b>${(r / 1000).toFixed(1)} km</b>. `;
    let msg;
    if (!isFinite(tl) || tl > 115) msg = '<span class="bad">Shadow zone:</span> no sound path from the sensor reaches it in this model. Pinging harder won\'t help.';
    else if (tl <= 93) msg = `In the sound: about <b>${tl.toFixed(0)} dB</b> weaker than 1 m from the sensor. Out and back is ${(2 * tl).toFixed(0)} dB, inside the 186 dB an echo can afford in the ping model.`;
    else msg = `Faint: about <b>${tl.toFixed(0)} dB</b> of loss, too much for an echo (out and back: ${(2 * tl).toFixed(0)} dB). A noisy submarine might still be heard.`;
    $('rayOut').innerHTML = where + msg;
  }
  function setSrc(v) {
    state.src = v;
    $('srcD').value = v; $('srcDOut').textContent = v + ' m';
    pressSeg($('srcBtns'), v);
  }
  onSeg($('seasonBtns'), v => { state.season = v; pressSeg($('seasonBtns'), v); scheduleRay(); });
  onSeg($('viewBtns'), v => { state.view = v; pressSeg($('viewBtns'), v); scheduleRay(); });
  onSeg($('srcBtns'), v => { setSrc(+v); scheduleRay(); });
  $('srcD').addEventListener('input', e => { $('srcDOut').textContent = e.target.value + ' m'; });
  $('srcD').addEventListener('change', e => { setSrc(+e.target.value); scheduleRay(); });
  $('showRays').addEventListener('change', e => { state.rays = e.target.checked; drawRay(); });
  const rcv = $('rayCv');
  function subFromEvent(e) {
    const f = ray.f, L = ray.L;
    if (!f || !L) return;
    const b = rcv.getBoundingClientRect();
    const r = Math.max(0, Math.min(f.maxRange, (e.clientX - b.left - L.x0) / (L.x1 - L.x0) * f.maxRange));
    const z = Math.max(0, Math.min(f.maxDepth, (e.clientY - b.top - L.y0) / (L.y1 - L.y0) * f.maxDepth));
    state.sub[state.view] = [r, z];
    drawRay();
  }
  rcv.addEventListener('pointerdown', e => { ray.drag = true; rcv.setPointerCapture(e.pointerId); subFromEvent(e); });
  rcv.addEventListener('pointermove', e => { if (ray.drag) subFromEvent(e); });
  ['pointerup', 'pointercancel'].forEach(t => rcv.addEventListener(t, () => { ray.drag = false; }));
  rcv.addEventListener('keydown', e => {
    const f = ray.f;
    const k = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!f || !k) return;
    e.preventDefault();
    const s = state.sub[state.view];
    s[0] = Math.max(0, Math.min(f.maxRange, s[0] + k[0] * f.maxRange / 80));
    s[1] = Math.max(0, Math.min(f.maxDepth, s[1] + k[1] * f.maxDepth / 50));
    drawRay();
  });

  // ---------- 3. operator screens: waterfall and gram ----------
  const ROWS = 150, BINS = 360, FB = 200;
  const WF = { dt: 4, t: 0, timer: 0, running: false, visible: true, head: 0, L: null };
  const wfBuf = new Float32Array(ROWS * BINS), lofBuf = new Float32Array(ROWS * FB);
  const wfImg = document.createElement('canvas'), lofImg = document.createElement('canvas');
  wfImg.width = BINS; wfImg.height = ROWS; lofImg.width = FB; lofImg.height = ROWS;
  // Sample contacts. level: broadband level at the array (dB); lines: [Hz, dB relative].
  const CONTACTS = [
    { id: 'm', kind: 'merchant', b0: 38, rate: 0.004, level: 72, width: 1.6, lines: [[8, 0], [16, -2], [24, -4], [32, -6], [40, -8], [60, -2]] },
    { id: 't', kind: 'trawler', b0: 128, rate: -0.006, level: 66, width: 2.2, lines: [[18, 0], [36, -3], [54, -6], [23, -1], [46, -4], [69, -7]] },
    { id: 'w', kind: 'biologic', b0: 236, rate: 0.002, level: 66, width: 2, pulse: true, lines: [[20, 3]] },
    { id: 's', kind: 'sub', b0: 302, rate: -0.003, level: 59, width: 1.4, lines: [[50, -2], [100, -6]] }
  ];
  const KINDS = [['merchant', 'Merchant ship'], ['trawler', 'Fishing boat'], ['biologic', 'Biologic'], ['sub', 'Possible submarine']];
  const FEEDBACK = {
    merchant: 'Right. Loud and steady, with a ladder of evenly spaced lines from a big, slow propeller (8, 16, 24 Hz…) plus a generator line. A classic merchant ship.',
    trawler: 'Right. Fairly loud and close (its bearing moves fastest), with a quicker propeller ladder (18, 36, 54 Hz) and a fast diesel\'s engine lines. A fishing boat.',
    biologic: 'Right. No steady machinery at all, just pulses near 20 Hz every few seconds: a fin whale. Sonar teams log thousands of these.',
    sub: 'Right: possible submarine. Barely-there broadband and no propeller ladder, but steady machinery tones at 50 and 100 Hz that never switch off. Next the team would listen, run DEMON, check the library and start TMA.'
  };
  const HINT = {
    merchant: 'Look again: an evenly spaced ladder of lines means a propeller, and this contact is loud and steady.',
    trawler: 'Look again: propeller and engine lines mean machinery, and this contact is loud and moving across your bearings quickly.',
    biologic: 'Look again: there are no steady machinery lines here, only a pulse that comes and goes.',
    sub: 'Look again: no propeller ladder and very faint, but those steady tones are machinery that never switches off.'
  };
  const cBrg = (c, t) => (c.b0 + 25 * Math.sin(c.rate * t / 25) + 360) % 360;
  const pulseOn = t => Math.round(t / WF.dt) % 3 === 0;
  const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  const expo = () => -Math.log(1 - Math.random());
  function addLine(out, f0, a) {
    for (let f = Math.floor(f0 - 2); f <= Math.ceil(f0 + 2); f++) {
      if (f < 0 || f >= FB) continue;
      const d = (f - f0) / 0.55;
      out[f] += a * Math.exp(-0.5 * d * d);
    }
  }
  function wfRow(t, out) {
    const nf = P.noiseFloor(state.spd, state.sea);
    const baf = Math.pow(10, (P.selfNoise(state.spd) - 50) / 10);
    for (let b = 0; b < BINS; b++) {
      const d = angDiff(b, 180) / 18;
      out[b] = (expo() + expo() + expo() + expo()) / 4 * (1 + baf * Math.exp(-0.5 * d * d));
    }
    CONTACTS.forEach(c => {
      if (c.pulse && !pulseOn(t)) return;
      const a = Math.pow(10, (c.level - nf) / 10), cb = cBrg(c, t);
      for (let k = -8; k <= 8; k++) {
        const b = Math.round(cb) + k, d = (b - cb) / c.width;
        out[(b + 360) % 360] += a * Math.exp(-0.5 * d * d);
      }
    });
  }
  function lofRow(t, out, beam) {
    const nf = P.noiseFloor(state.spd, state.sea);
    for (let f = 0; f < FB; f++) out[f] = (expo() + expo()) / 2;
    addLine(out, 60, 3.2); // own ship's generators, on every beam
    CONTACTS.forEach(c => {
      if (c.pulse && !pulseOn(t)) return;
      const d = angDiff(cBrg(c, t), beam) / 3, resp = Math.exp(-0.5 * d * d);
      if (resp < 0.01) return;
      c.lines.forEach(([f, off]) => addLine(out, f + (c.pulse ? (Math.random() - 0.5) * 2 : 0), resp * Math.pow(10, (c.level - nf + 12 + off) / 10)));
    });
  }
  function paint(buf, n, img, lo, span) {
    const g = img.getContext('2d'), im = g.createImageData(n, ROWS), d = im.data;
    for (let i = 0; i < ROWS; i++) {
      const src = ((WF.head - i + ROWS) % ROWS) * n;
      for (let j = 0; j < n; j++) {
        const c = LUT[Math.max(0, Math.min(255, Math.round((10 * Math.log10(buf[src + j]) + lo) / span * 255))) || 0];
        const o = (i * n + j) * 4;
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
  }
  const rowOf = (buf, n, i) => buf.subarray(i * n, i * n + n);
  function regenLof() {
    for (let i = 0; i < ROWS; i++) { const idx = (WF.head - i + ROWS) % ROWS; lofRow(WF.t - i * WF.dt, rowOf(lofBuf, FB, idx), state.beam); }
    paint(lofBuf, FB, lofImg, 2, 14);
  }
  function prefill() {
    for (let i = ROWS - 1; i >= 0; i--) {
      WF.head = (WF.head + 1) % ROWS;
      wfRow(-i * WF.dt, rowOf(wfBuf, BINS, WF.head));
      lofRow(-i * WF.dt, rowOf(lofBuf, FB, WF.head), state.beam);
    }
    WF.t = 0;
    paint(wfBuf, BINS, wfImg, 3, 15); paint(lofBuf, FB, lofImg, 2, 14);
  }
  function tick(force) {
    if (!WF.visible && !force) return;
    WF.t += WF.dt;
    WF.head = (WF.head + 1) % ROWS;
    wfRow(WF.t, rowOf(wfBuf, BINS, WF.head));
    lofRow(WF.t, rowOf(lofBuf, FB, WF.head), state.beam);
    paint(wfBuf, BINS, wfImg, 3, 15); paint(lofBuf, FB, lofImg, 2, 14);
    drawWf(); drawLof();
  }
  function drawWf() {
    const { g, w, h } = fit($('wfCv'));
    const L = WF.L = { x0: 34, x1: w - 8, y0: 24, y1: h - 6 };
    const X = b => L.x0 + b / 360 * (L.x1 - L.x0);
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = true;
    g.drawImage(wfImg, L.x0, L.y0, L.x1 - L.x0, L.y1 - L.y0);
    for (let b = 0; b < 360; b += 90) label(g, pad3(b), X(b) + (b ? 0 : 12), 16, 'center', COL.mute);
    label(g, 'now', 30, L.y0 + 12, 'right', COL.mute);
    label(g, '−5', 30, (L.y0 + L.y1) / 2 + 4, 'right', COL.mute);
    label(g, '−10', 30, L.y1 - 2, 'right', COL.mute);
    const bx = X(state.beam);
    g.strokeStyle = 'rgba(242,96,63,.9)'; g.lineWidth = 1.5; g.setLineDash([5, 5]);
    g.beginPath(); g.moveTo(bx, L.y0); g.lineTo(bx, L.y1); g.stroke(); g.setLineDash([]);
    g.fillStyle = COL.red; g.beginPath(); g.moveTo(bx - 6, L.y0 - 6); g.lineTo(bx + 6, L.y0 - 6); g.lineTo(bx, L.y0 + 2); g.fill();
    Object.keys(state.found).forEach(id => {
      const c = CONTACTS.find(k => k.id === id);
      if (c) label(g, 'S' + state.found[id], X(cBrg(c, WF.t)), L.y0 + 30, 'center', COL.foam, '700 14px Barlow, system-ui, sans-serif');
    });
  }
  function drawLof() {
    const { g, w, h } = fit($('lofCv'));
    const L = { x0: 8, x1: w - 8, y0: 24, y1: h - 6 };
    const X = f => L.x0 + f / FB * (L.x1 - L.x0);
    g.clearRect(0, 0, w, h);
    g.imageSmoothingEnabled = true;
    g.drawImage(lofImg, L.x0, L.y0, L.x1 - L.x0, L.y1 - L.y0);
    [0, 50, 100, 150].forEach(f => label(g, String(f), X(f) + (f ? 0 : 6), 16, 'center', COL.mute));
    label(g, '200 Hz', L.x1, 16, 'right', COL.mute);
  }
  function msg(html) { $('wfMsg').innerHTML = html; }
  function steer(beam, tryDesignate) {
    state.beam = (Math.round(beam) + 360) % 360;
    regenLof();
    $('beamOut').textContent = `Narrowband gram, beam ${pad3(state.beam)}°`;
    if (tryDesignate) designate();
    drawWf(); drawLof();
  }
  function designate() {
    const nf = P.noiseFloor(state.spd, state.sea);
    const near = CONTACTS.filter(c => angDiff(cBrg(c, WF.t), state.beam) <= 4)
      .sort((a, b) => angDiff(cBrg(a, WF.t), state.beam) - angDiff(cBrg(b, WF.t), state.beam));
    const c = near[0];
    if (!c) { msg(`Beam ${pad3(state.beam)}°: just noise, plus your own 60 Hz line.`); return; }
    const best = Math.max(c.level - nf, c.level - nf + 12 + Math.max(...c.lines.map(l => l[1])) - 6);
    if (best < 0) { msg(`Beam ${pad3(state.beam)}°: something might be there, but at ${state.spd} knots you can't hold it. Try slowing down.`); return; }
    if (!state.found[c.id]) { state.found[c.id] = Object.keys(state.found).length + 1; renderContacts(); }
    msg(`<b>S${state.found[c.id]}</b> on bearing ${pad3(cBrg(c, WF.t))}°. Read its gram, then classify it below.`);
  }
  function renderContacts() {
    const ids = Object.keys(state.found).filter(id => CONTACTS.some(c => c.id === id)).sort((a, b) => state.found[a] - state.found[b]);
    $('found').textContent = `(${ids.length} of 4 found)`;
    $('cList').innerHTML = ids.map(id => {
      const c = CONTACTS.find(k => k.id === id), pick = state.cls[id];
      const fb = pick ? (pick === c.kind ? `<p class="ok">${FEEDBACK[c.kind]}</p>` : `<p class="bad">${HINT[c.kind]}</p>`) : '';
      return `<li><strong>S${state.found[id]}</strong>, bearing about ${pad3(cBrg(c, WF.t))}° <button data-id="${id}" data-look="1">Steer beam here</button>`
        + `<div class="seg" role="group" aria-label="Classify S${state.found[id]}">${KINDS.map(([k, n]) => `<button data-id="${id}" data-k="${k}" aria-pressed="${pick === k}">${n}</button>`).join('')}</div>${fb}</li>`;
    }).join('');
  }
  $('cList').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const id = b.dataset.id, c = CONTACTS.find(k => k.id === id);
    if (!c) return;
    if (b.dataset.k) { state.cls[id] = b.dataset.k; renderContacts(); return; }
    steer(cBrg(c, WF.t), false);
    msg(`Beam on <b>S${state.found[id]}</b>.`);
  });
  $('wfCv').addEventListener('click', e => {
    const L = WF.L, r = $('wfCv').getBoundingClientRect(), x = e.clientX - r.left;
    if (!L || x < L.x0 || x > L.x1) return;
    steer((x - L.x0) / (L.x1 - L.x0) * 360, true);
  });
  $('wfCv').addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); steer(state.beam + (e.key === 'ArrowLeft' ? -1 : 1), false); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); designate(); drawWf(); }
  });
  $('beamL').addEventListener('click', () => steer(state.beam - 1, false));
  $('beamR').addEventListener('click', () => steer(state.beam + 1, false));
  function setRun(on) {
    WF.running = on;
    $('wfRun').textContent = on ? 'Pause' : 'Run';
    clearInterval(WF.timer);
    if (on) WF.timer = setInterval(tick, 250);
  }
  $('wfRun').addEventListener('click', () => setRun(!WF.running));
  function catchUp() { if (!WF.running) for (let i = 0; i < 15; i++) tick(true); }
  $('spd').addEventListener('input', e => { state.spd = +e.target.value; $('spdOut').textContent = state.spd + ' knots'; catchUp(); });
  onSeg($('seaBtns'), v => { state.sea = +v; pressSeg($('seaBtns'), v); catchUp(); });
  const wfSeen = new IntersectionObserver(es => { WF.visible = es[0].isIntersecting; });
  wfSeen.observe($('wfCv'));

  // ---------- 4. range from bearings (TMA) ----------
  const tma = { sc: P.tmaScenario(7), curve: [] };
  tma.ek = P.ekelund(tma.sc.obs, 12, 6, tma.sc.own.speed, 0, 100);
  const tmaObs = () => (state.leg === 1 ? tma.sc.obs.filter(o => o.t <= 12) : tma.sc.obs);
  function tmaCurve() { tma.curve = P.errorCurve(tmaObs(), 3, 30, 0.25); }
  function drawTma() {
    const { g, w, h } = fit($('tmaCv'));
    const obs = tmaObs(), sol = P.fitAtRange(obs, state.tmaR), T = obs[obs.length - 1].t;
    const bx0 = -4, bx1 = 27, by0 = -5, by1 = 24;
    const s = Math.min((w - 24) / (bx1 - bx0), (h - 24) / (by1 - by0));
    const ox = (w - s * (bx1 - bx0)) / 2 - bx0 * s, oy = (h + s * (by1 - by0)) / 2 + by0 * s;
    const X = x => ox + x * s, Y = y => oy - y * s;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(163,188,195,.12)'; g.lineWidth = 1;
    for (let x = 0; x <= 25; x += 5) { g.beginPath(); g.moveTo(X(x), Y(by0)); g.lineTo(X(x), Y(by1)); g.stroke(); }
    for (let y = -5; y <= 20; y += 5) { g.beginPath(); g.moveTo(X(bx0), Y(y)); g.lineTo(X(bx1), Y(y)); g.stroke(); }
    // bearing lines, red where your solution misses them
    obs.forEach(o => {
      const px = sol.x0 + sol.vx * o.t, py = sol.y0 + sol.vy * o.t;
      const miss = Math.abs(P.wrap180(P.brg(px - o.x, py - o.y) - o.b));
      g.strokeStyle = miss < 1.5 ? (o.leg === 1 ? 'rgba(223,247,251,.32)' : 'rgba(169,181,186,.45)') : 'rgba(242,96,63,.6)';
      g.lineWidth = miss < 1.5 ? 1 : 1.5;
      g.beginPath(); g.moveTo(X(o.x), Y(o.y));
      g.lineTo(X(o.x + 45 * Math.sin(o.b * D2R)), Y(o.y + 45 * Math.cos(o.b * D2R))); g.stroke();
    });
    // own track
    g.strokeStyle = COL.haze; g.lineWidth = 3;
    g.beginPath(); obs.forEach((o, i) => (i ? g.lineTo(X(o.x), Y(o.y)) : g.moveTo(X(o.x), Y(o.y)))); g.stroke();
    const last = obs[obs.length - 1];
    g.fillStyle = COL.haze; g.beginPath(); g.arc(X(last.x), Y(last.y), 6, 0, Math.PI * 2); g.fill();
    label(g, 'you', X(last.x) - 10, Y(last.y) + 20, 'center', COL.ink);
    if (state.leg === 2) label(g, 'turn', X(obs[12].x) - 8, Y(obs[12].y) - 8, 'right', COL.ink);
    // real track
    if (state.truth) {
      const tr = tma.sc.truth;
      g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([6, 5]);
      g.beginPath(); g.moveTo(X(tr.x0), Y(tr.y0)); g.lineTo(X(tr.x0 + tr.vx * T), Y(tr.y0 + tr.vy * T)); g.stroke(); g.setLineDash([]);
      label(g, 'real track', X(tr.x0) + 10, Y(tr.y0) - 8, 'left', '#fff');
    }
    // your solution
    const ex = sol.x0 + sol.vx * T, ey = sol.y0 + sol.vy * T;
    g.strokeStyle = COL.red; g.lineWidth = 3;
    g.beginPath(); g.moveTo(X(sol.x0), Y(sol.y0)); g.lineTo(X(ex), Y(ey)); g.stroke();
    g.fillStyle = COL.red;
    obs.forEach(o => { g.beginPath(); g.arc(X(sol.x0 + sol.vx * o.t), Y(sol.y0 + sol.vy * o.t), 2.5, 0, Math.PI * 2); g.fill(); });
    const ang = Math.atan2(Y(ey) - Y(sol.y0), X(ex) - X(sol.x0));
    g.beginPath(); g.moveTo(X(ex), Y(ey));
    g.lineTo(X(ex) - 11 * Math.cos(ang - 0.45), Y(ey) - 11 * Math.sin(ang - 0.45));
    g.lineTo(X(ex) - 11 * Math.cos(ang + 0.45), Y(ey) - 11 * Math.sin(ang + 0.45)); g.fill();
    label(g, 'your solution', X(sol.x0) + 10, Y(sol.y0) + 4, 'left', COL.red, '700 14px Barlow, system-ui, sans-serif');
    label(g, 'N ↑', w - 12, 20, 'right', COL.mute);
    g.strokeStyle = COL.mute; g.lineWidth = 2;
    g.beginPath(); g.moveTo(14, h - 14); g.lineTo(14 + 5 * s, h - 14); g.stroke();
    label(g, '5 km', 14 + 2.5 * s, h - 20, 'center', COL.mute);
  }
  function drawErr() {
    const { g, w, h } = fit($('tmaErr'));
    const L = { x0: 40, x1: w - 10, y0: 10, y1: h - 26 };
    const X = R => L.x0 + (R - 3) / 27 * (L.x1 - L.x0), Y = e => L.y1 - Math.min(e, 5) / 5 * (L.y1 - L.y0);
    g.clearRect(0, 0, w, h);
    g.strokeStyle = 'rgba(163,188,195,.3)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(L.x0, L.y0); g.lineTo(L.x0, L.y1); g.lineTo(L.x1, L.y1); g.stroke();
    label(g, '5°', L.x0 - 6, L.y0 + 10, 'right', COL.mute);
    label(g, '0°', L.x0 - 6, L.y1, 'right', COL.mute);
    [3, 10, 20, 30].forEach(R => label(g, R + (R === 30 ? ' km' : ''), Math.min(X(R), L.x1 - 14), h - 6, 'center', COL.mute));
    label(g, 'miss vs. range guess', L.x0 + 8, L.y0 + 12, 'left', COL.mute);
    g.strokeStyle = COL.foam; g.lineWidth = 2; g.beginPath();
    tma.curve.forEach((f, i) => (i ? g.lineTo(X(f.R), Y(f.rms)) : g.moveTo(X(f.R), Y(f.rms))));
    g.stroke();
    const cur = P.fitAtRange(tmaObs(), state.tmaR);
    g.fillStyle = COL.red; g.beginPath(); g.arc(X(state.tmaR), Y(cur.rms), 6, 0, Math.PI * 2); g.fill();
  }
  function tmaText() {
    const f = P.fitAtRange(tmaObs(), state.tmaR);
    $('tmaROut').textContent = state.tmaR.toFixed(1) + ' km';
    let s = `Your solution: <b>${f.R.toFixed(1)} km</b> at the first bearing, heading <b>${pad3(f.course)}°</b> at <b>${f.speed.toFixed(1)} knots</b>. `;
    s += f.rms < 1.2 ? `It fits the bearings to within ${f.rms.toFixed(1)}° on average.` : `<span class="bad">It misses the bearings by ${f.rms.toFixed(1)}° on average.</span>`;
    s += state.leg === 1 ? ' On one leg, every guess from 3 to 30 km fits equally well. Only the implied course and speed change.'
      : ` Ekelund's quick estimate from the bearing rates before and after the turn: about ${tma.ek.toFixed(0)} km.`;
    $('tmaOut').innerHTML = s;
  }
  function tmaAll() { drawTma(); drawErr(); tmaText(); }
  onSeg($('legBtns'), v => { state.leg = +v; pressSeg($('legBtns'), v); tmaCurve(); tmaAll(); });
  $('tmaR').addEventListener('input', e => { state.tmaR = +e.target.value; tmaAll(); });
  $('tmaBest').addEventListener('click', () => {
    const best = tma.curve.reduce((a, b) => (b.rms < a.rms ? b : a));
    const fine = P.errorCurve(tmaObs(), Math.max(3, best.R - 0.5), Math.min(30, best.R + 0.5), 0.1).reduce((a, b) => (b.rms < a.rms ? b : a));
    state.tmaR = Math.round(fine.R * 10) / 10; $('tmaR').value = state.tmaR; tmaAll();
  });
  $('tmaTruth').addEventListener('change', e => { state.truth = e.target.checked; drawTma(); });

  // ---------- quiz ----------
  const quizItems = [...document.querySelectorAll('#quizList > li')];
  function showQuiz() {
    let n = 0, right = 0;
    quizItems.forEach((li, i) => {
      const pick = state.quiz[i], btns = [...li.querySelectorAll('.opts button')];
      btns.forEach((b, j) => {
        b.classList.toggle('right', pick != null && b.hasAttribute('data-c'));
        b.classList.toggle('wrong', pick === j && !b.hasAttribute('data-c'));
        b.disabled = pick != null;
      });
      const why = li.querySelector('.why');
      why.hidden = pick == null;
      if (pick != null) {
        n++;
        const ok = !!btns[pick] && btns[pick].hasAttribute('data-c');
        if (ok) right++;
        why.dataset.v = ok ? 'Right. ' : 'Not quite. ';
      }
    });
    $('quizScore').textContent = n ? `${right} of ${n} right${n === quizItems.length ? '. That is all eight.' : ''}` : '';
  }
  $('quizList').addEventListener('click', e => {
    const b = e.target.closest('.opts button');
    if (!b || b.disabled) return;
    const li = b.closest('li'), i = quizItems.indexOf(li);
    state.quiz[i] = [...li.querySelectorAll('.opts button')].indexOf(b);
    showQuiz();
  });
  $('quizReset').addEventListener('click', () => { state.quiz = {}; showQuiz(); });

  // ---------- start ----------
  const draws = new Map([[$('pingCv'), () => drawPing()], [$('rayCv'), drawRay], [$('wfCv'), drawWf], [$('lofCv'), drawLof], [$('tmaCv'), drawTma], [$('tmaErr'), drawErr]]);
  function redrawAll() { draws.forEach(fn => fn()); }
  function merge(d) {
    if (!d || typeof d !== 'object') return;
    Object.keys(state).forEach(k => {
      if (d[k] == null || typeof d[k] !== typeof state[k]) return;
      state[k] = typeof state[k] === 'object' ? Object.assign({}, state[k], d[k]) : d[k];
    });
  }
  function start(d) {
    merge(d);
    setSensor(state.sensor);
    $('pingR').value = state.pingR; pingMeters();
    pressSeg($('seasonBtns'), state.season); pressSeg($('viewBtns'), state.view); setSrc(state.src);
    $('showRays').checked = state.rays;
    $('spd').value = state.spd; $('spdOut').textContent = state.spd + ' knots'; pressSeg($('seaBtns'), state.sea);
    pressSeg($('legBtns'), state.leg); $('tmaR').value = state.tmaR; $('tmaTruth').checked = state.truth;
    showQuiz();
    prefill(); steer(state.beam, false); renderContacts();
    msg(`Beam on <b>S1</b>. Its gram is on the right: classify it below, then tap other lines to find more contacts.`);
    setRun(!reduce);
    tmaCurve(); tmaAll();
    drawPing();
    const ro = new ResizeObserver(es => es.forEach(e => { const fn = draws.get(e.target); if (fn) fn(); }));
    draws.forEach((fn, cv) => ro.observe(cv));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(redrawAll);
    setTimeout(computeRay, 60);
  }
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => state);
  if (hot && hot.ready) hot.ready(start); else start(hot && hot.data ? hot.data : {});
}
