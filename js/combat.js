/* Ship-versus-submarine engagement model for the sonar explainer.
   Pure functions, no DOM: the page plays a fight back, and test/combat.test.js checks the model in Node.
   A teaching toy. Every number is invented but chosen to be plausible, the ocean is uniform
   (no layers or convergence zones), and each side follows simple, fixed tactics. */
(function (root) {
  'use strict';

  const KT = 1852 / 3600; // metres per second in one knot
  const D2R = Math.PI / 180;
  const lg = Math.log10;

  // ---------- randomness ----------
  function rng(seed) { // mulberry32
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

  // ---------- hearing: the passive sonar equation as a figure of merit ----------
  // A sound is heard when the transmission loss TL(r) is no more than SL - NL + DI - DT.
  // TL = 20 log r (spherical spreading) + absorption. NL = ambient noise plus the listener's own noise.
  const ALPHA = 0.5; // absorption, dB per km
  const AMB = 60;    // ambient sea noise in the sensors' band, dB
  const DT = 5;      // detection threshold, dB
  const powsum = (a, b) => 10 * lg(Math.pow(10, a / 10) + Math.pow(10, b / 10));
  const tl = r => 20 * lg(Math.max(r, 1)) + ALPHA * r / 1000;
  function rangeFor(fom) {
    if (!(fom > 0)) return 0;
    let lo = 1, hi = 300000;
    if (tl(hi) <= fom) return hi;
    for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (tl(m) <= fom) lo = m; else hi = m; }
    return lo;
  }
  // Radiated noise, dB re 1 µPa at 1 m in the sensors' band, by speed in knots.
  const SL = {
    ship: v => 133 + 50 * lg(Math.max(v, 4) / 10),
    ssk: v => 110 + 40 * lg(Math.max(v, 2) / 4),
    ssn: v => 113 + 40 * lg(Math.max(v, 3) / 5),
    torpQuiet: 122, // a heavyweight on its slow, quiet run-in
    torpFast: 145,  // the same torpedo sprinting
    decoy: 150      // a towed decoy is meant to sound louder than the ship
  };
  // Listeners: directivity index (how much a big array rejects noise from other directions),
  // and self-noise by own speed in knots.
  const RX = {
    hull: { di: 20, self: v => 50 + 50 * lg(Math.max(v, 3) / 5) }, // bow sonar, right next to the ship's own noise
    tow: { di: 25, self: v => 38 + 50 * lg(Math.max(v, 3) / 5) },  // towed array, a kilometre astern
    sub: { di: 20, self: v => 45 + 60 * lg(Math.max(v, 3) / 8) }   // a submarine's arrays
  };
  const fom = (sl, rx, own) => sl - powsum(AMB, rx.self(own)) + rx.di - DT;
  const hearRange = (sl, rx, own) => rangeFor(fom(sl, rx, own));
  const shipHears = (sl, own) => Math.max(fom(sl, RX.tow, own), fom(sl, RX.hull, own));

  // ---------- the two submarines ----------
  // Speeds in knots. A diesel-electric boat on battery is very quiet but slow, and sprinting drains it.
  const SUBS = {
    ssk: { label: 'diesel-electric submarine', patrol: 3, creep: 4, quiet: 6, max: 18, sprintAbove: 22000, battery: 2400, fireRange: 9000, sl: SL.ssk },
    ssn: { label: 'nuclear submarine', patrol: 5, creep: 7, quiet: 12, max: 28, sprintAbove: 30000, battery: Infinity, fireRange: 12000, sl: SL.ssn }
  };

  // ---------- everything else, in metres, seconds and knots ----------
  const P = {
    dt: 5, frame: 15, tMax: 3.5 * 3600,
    ship: { max: 30, turn: 1.5, accel: 0.15, decel: 0.1 },
    tubes: { range: 8000, rounds: 6, reload: 180 },
    vds: { range: 12000, maxSpd: 18, p: 0.4, heard: 50000, every: 60 },
    helo: { spd: 120, dipRange: 6000, dipP: 0.3, dip: 300, torps: 2, launch: 600, rearm: 900 },
    heavy: { quiet: 35, fast: 50, rangeQuiet: 50000, rangeFast: 30000, seek: 2000, seekDecoy: 2500, cone: 40, turn: 6, seduce: 0.6, armAfter: 2000, wakeWidth: 150, wakeAge: 900, wakeLoss: 0.85 },
    light: { spd: 45, range: 10000, seek: 1500, cone: 60, turn: 15, seduce: 0.4 },
    decoy: { astern: 400, count: 2 },
    solve: 480, solvePinged: 240, lose: 240, localize: 300, dropContact: 360, threatHear: 5000, evade: 240
  };

  const DEFAULTS = { spd: 12, search: 'passive', helo: 'deck', decoy: true, sub: 'ssk', torp: 'acoustic' };

  // ---------- geometry ----------
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const brg = (a, b) => (Math.atan2(b.x - a.x, b.y - a.y) / D2R + 360) % 360; // degrees true, from a to b
  const wrap = d => ((d % 360) + 540) % 360 - 180;
  function turnToward(o, want, maxStep) {
    const e = wrap(want - o.hdg);
    o.hdg = (o.hdg + Math.max(-maxStep, Math.min(maxStep, e)) + 360) % 360;
  }
  const inCone = (w, p, cone) => Math.abs(wrap(brg(w, p) - w.hdg)) <= cone;
  // Where a pursuer at vP knots must aim to meet a target holding course and speed; null if it can't.
  function intercept(p, tgt, vP) {
    const dx = tgt.x - p.x, dy = tgt.y - p.y;
    const tvx = tgt.spd * KT * Math.sin(tgt.hdg * D2R), tvy = tgt.spd * KT * Math.cos(tgt.hdg * D2R);
    const v = vP * KT;
    const a = tvx * tvx + tvy * tvy - v * v, b = 2 * (dx * tvx + dy * tvy), c = dx * dx + dy * dy;
    let tau;
    if (Math.abs(a) < 1e-9) tau = b < 0 ? -c / b : -1;
    else {
      const disc = b * b - 4 * a * c;
      if (disc < 0) return null;
      const s = Math.sqrt(disc), t1 = (-b - s) / (2 * a), t2 = (-b + s) / (2 * a);
      tau = Math.min(t1 > 0 ? t1 : Infinity, t2 > 0 ? t2 : Infinity);
    }
    if (!(tau > 0) || !isFinite(tau)) return null;
    return { x: tgt.x + tvx * tau, y: tgt.y + tvy * tau };
  }
  // True when the distance between a and b is growing.
  function opening(a, b) {
    const vx = b.spd * Math.sin(b.hdg * D2R) - a.spd * Math.sin(a.hdg * D2R);
    const vy = b.spd * Math.cos(b.hdg * D2R) - a.spd * Math.cos(a.hdg * D2R);
    return (b.x - a.x) * vx + (b.y - a.y) * vy > 0;
  }
  const km = d => (d / 1000).toFixed(d < 9950 ? 1 : 0) + ' km';
  const pad3 = b => String(Math.round(b) % 360).padStart(3, '0') + '°';

  // ---------- one fight ----------
  // opt: { spd, search: 'passive'|'active', helo: 'none'|'deck'|'air', decoy, sub: 'ssk'|'ssn', torp: 'acoustic'|'wake' }
  // With record set, the result carries frames every 15 s and weapon tracks for playback.
  function simulate(opt, seed, record) {
    const o = Object.assign({}, DEFAULTS, opt);
    const S = SUBS[o.sub] || SUBS.ssk;
    const r = rng(((seed >>> 0) * 2654435761 + 12345) >>> 0);
    const H = P.heavy, L = P.light;
    let t = 0, outcome = null, shipHit = false;
    const events = [], weapons = [], dips = [], frames = [];
    const stats = { shots: 0, alarms: 0, decoyed: 0, outrun: 0, detectedFirst: false, everHeard: false };
    const say = (who, text) => events.push({ t, who, text });

    // The frigate steams north from the origin.
    const ship = { x: 0, y: 0, hdg: 0, spd: o.spd, wantHdg: 0, wantSpd: o.spd, evading: false,
      decoyOn: false, decoys: o.decoy ? P.decoy.count : 0, wake: [], tubes: P.tubes.rounds, tubeReady: 0 };
    // The submarine waits somewhere ahead of it.
    const b0 = (r() * 120 - 60) * D2R, r0 = 15000 + r() * 25000;
    const sub = { x: r0 * Math.sin(b0), y: r0 * Math.cos(b0), hdg: r() * 360, spd: S.patrol, wantHdg: 0, wantSpd: S.patrol,
      alive: true, battery: S.battery, hears: false, lastHeard: -1e9, hold: 0, know: null, pinged: -1e9,
      state: 'patrol', fired: 0, lastShot: -1e9, wire: null, evadeUntil: -1, evadeFrom: null, gaveUp: -1, nextTurn: 0 };
    sub.wantHdg = sub.hdg;
    // What the frigate knows about the submarine.
    const asw = { held: false, last: -1e9, track: 0, localized: false, est: null, lostAt: 0, datum: null };
    const helo = o.helo === 'none' ? null : { x: 0, y: 0, hdg: 0, state: 'deck', task: null, readyAt: 0, torps: P.helo.torps,
      dipEnd: 0, side: 1, contactAt: -1e9, lastDrop: -1e9 };

    say('ship', `The frigate steams north at ${o.spd} knots, ${o.search === 'active' ? 'pinging with its variable-depth sonar' : 'listening on its towed array'}. A ${S.label} waits somewhere ahead.`);
    if (helo && o.helo === 'air') { helo.state = 'fly'; helo.task = screenPoint(); say('ship', 'Its helicopter flies ahead to dip its sonar.'); }
    if (o.search === 'active' && o.spd > P.vds.maxSpd) say('ship', `At ${o.spd} knots the variable-depth sonar can't be towed, so the frigate only listens.`);

    function decoyPos() {
      return { x: ship.x - P.decoy.astern * Math.sin(ship.hdg * D2R), y: ship.y - P.decoy.astern * Math.cos(ship.hdg * D2R) };
    }
    function screenPoint() { // the next dipping position ahead of the frigate, alternating sides
      helo.side = -helo.side;
      return { x: ship.x + helo.side * 8000, y: ship.y + 18000, kind: 'screen' };
    }
    const canSprint = () => S.battery === Infinity || sub.battery > 0.25 * S.battery;
    function kill(w, end) {
      w.alive = false; w.end = end; w.t1 = t;
      if (record) w.path.push([t, w.x, w.y]);
      if (sub.wire === w) sub.wire = null;
    }

    // ----- what the frigate learns -----
    function gain(src, d) {
      const first = !asw.held;
      if (!first && t - asw.last <= 120) asw.track += t - asw.last;
      asw.last = t;
      if (first) {
        asw.held = true; asw.track = 0;
        if (!sub.fired) stats.detectedFirst = true;
        say('ship', src === 'tow' ? `The towed array picks up a faint contact, bearing ${pad3(brg(ship, sub))}. Range unknown.`
          : src === 'vds' ? `An echo on the variable-depth sonar: a submarine, ${km(d)} away.`
          : "The helicopter's dipping sonar finds the submarine.");
      } else if (src === 'helo' && t - helo.contactAt > 120) say('ship', "The helicopter's dipping sonar has the submarine.");
      const precise = src !== 'tow';
      if (precise || asw.track >= P.localize) {
        const err = src === 'helo' ? 150 : src === 'vds' ? 300 : 1000;
        if (!asw.localized && !precise) say('ship', `After five minutes of bearings, target motion analysis puts the contact about ${km(d)} away.`);
        asw.localized = true;
        asw.est = { x: sub.x + gauss(r) * err, y: sub.y + gauss(r) * err, t };
      }
    }
    function torpedoAlarm(w, d) {
      w.heard = true; stats.alarms++;
      say('torp', `“Torpedo, torpedo, torpedo!” The frigate hears it ${km(d)} away, bearing ${pad3(brg(ship, w))}.`);
      if (!ship.evading) { ship.evading = true; say('ship', 'The frigate turns to put the torpedo astern and goes to full speed.'); }
      if (ship.decoys > 0 && !ship.decoyOn) { ship.decoyOn = true; say('ship', 'Its towed decoy starts making ship-like noise.'); }
      if (!asw.datum && sub.alive) {
        // The torpedo's bearing points back at the submarine; its range is a guess.
        asw.datum = asw.localized ? { x: asw.est.x, y: asw.est.y } : { x: sub.x + gauss(r) * 2000, y: sub.y + gauss(r) * 2000 };
        if (helo) heloTask({ x: asw.datum.x, y: asw.datum.y, kind: 'datum' });
        if (ship.tubes > 0 && dist(ship, asw.datum) <= P.tubes.range) fireTube(asw.datum, true);
      }
    }

    // ----- weapons -----
    function fireHeavy() {
      const d = dist(sub, ship);
      const w = { kind: 'heavy', by: 'sub', homing: o.torp, x: sub.x, y: sub.y, hdg: brg(sub, ship), spd: H.quiet, fuel: 1, run: 0,
        alive: true, t0: t, t1: null, end: null, path: record ? [[t, sub.x, sub.y]] : null,
        mode: o.torp === 'wake' ? 'free' : 'wire', heard: false, target: null, decided: false, aim: null, lastAim: null };
      if (o.torp === 'wake') {
        // Aim to cross just astern of where the frigate will be, so the torpedo meets its wake.
        const p = intercept(sub, ship, H.quiet) || { x: ship.x, y: ship.y };
        w.aim = { x: p.x - 600 * Math.sin(ship.hdg * D2R), y: p.y - 600 * Math.cos(ship.hdg * D2R) };
        w.hdg = brg(sub, w.aim);
      }
      weapons.push(w); stats.shots++;
      sub.fired++; sub.lastShot = t; sub.state = 'guide';
      if (o.torp !== 'wake') sub.wire = w;
      say('sub', o.torp === 'wake'
        ? `The submarine fires a wake-homing torpedo from ${km(d)}, aimed to cross the frigate's wake.`
        : `The submarine fires a wire-guided homing torpedo from ${km(d)}. It runs slow and quiet at first.`);
    }
    function dropLight(at, onDatum) {
      helo.torps--; helo.lastDrop = t;
      weapons.push({ kind: 'light', by: 'helo', x: at.x, y: at.y, hdg: r() * 360, spd: L.spd, fuel: L.range, mode: 'search',
        alive: true, t0: t, t1: null, end: null, path: record ? [[t, at.x, at.y]] : null, checked: false });
      say('ship', onDatum ? 'The helicopter drops a torpedo on the datum, the spot the torpedo came from.' : 'The helicopter drops a lightweight torpedo on the submarine.');
    }
    function fireTube(at, counter) {
      ship.tubes--; ship.tubeReady = t + P.tubes.reload;
      weapons.push({ kind: 'light', by: 'ship', x: ship.x, y: ship.y, hdg: brg(ship, at), spd: L.spd, fuel: L.range, mode: 'run',
        aim: { x: at.x, y: at.y }, alive: true, t0: t, t1: null, end: null, path: record ? [[t, ship.x, ship.y]] : null, checked: false });
      say('ship', counter ? 'The frigate fires a torpedo from its deck tubes down the bearing.' : `The frigate fires a lightweight torpedo from its deck tubes at the contact, ${km(dist(ship, at))} away.`);
    }
    function heavyStep(w) {
      const dShip = dist(w, ship);
      const fast = w.mode === 'home' || dShip < 5000 || ship.spd > 20;
      w.spd = fast ? H.fast : H.quiet;
      let aim = null;
      if (w.mode === 'wire') { aim = intercept(w, ship, w.spd) || ship; w.lastAim = { x: aim.x, y: aim.y }; }
      else if (w.mode === 'free') { aim = w.aim; if (dist(w, aim) < 300) { w.mode = 'search'; w.searchHdg = w.hdg; w.searchT0 = t; } }
      if (w.mode === 'search') {
        const h = w.searchHdg + 35 * Math.sin(2 * Math.PI * (t - w.searchT0) / 60);
        aim = { x: w.x + 1000 * Math.sin(h * D2R), y: w.y + 1000 * Math.cos(h * D2R) };
      } else if (w.mode === 'home') aim = w.target === 'decoy' ? decoyPos() : ship;
      turnToward(w, brg(w, aim), H.turn * P.dt);
      const step = w.spd * KT * P.dt * (w.mode === 'home' && w.homing === 'wake' ? H.wakeLoss : 1);
      w.x += step * Math.sin(w.hdg * D2R); w.y += step * Math.cos(w.hdg * D2R);
      w.run += step;
      w.fuel -= w.spd * KT * P.dt / (fast ? H.rangeFast : H.rangeQuiet);
      // The seeker.
      if (w.run > H.armAfter && w.homing === 'wake') {
        if (w.mode !== 'home' && ship.wake.some(p => t - p.t >= 30 && t - p.t <= H.wakeAge && dist(w, p) <= H.wakeWidth)) {
          w.mode = 'home'; w.target = 'ship';
          say('torp', "The torpedo finds the frigate's wake and weaves along it toward the stern. Noise decoys mean nothing to it.");
        }
      } else if (w.run > H.armAfter) {
        const dp = decoyPos();
        const seeDecoy = ship.decoyOn && dist(w, dp) <= H.seekDecoy && inCone(w, dp, H.cone);
        if (seeDecoy && !w.decided && w.target !== 'decoy') {
          w.decided = true;
          if (r() < H.seduce) { w.mode = 'home'; w.target = 'decoy'; say('torp', 'The torpedo hears the decoy, louder than the frigate, and goes for it.'); }
          else say('torp', "The torpedo ignores the decoy: it doesn't sound enough like a ship.");
        }
        if (w.mode !== 'home' && dShip <= H.seek && inCone(w, ship, H.cone)) {
          w.mode = 'home'; w.target = 'ship';
          say('torp', "The torpedo's own sonar locks on to the frigate.");
        }
      }
      // How it ends.
      if (w.mode === 'home' && w.target === 'ship' && dist(w, ship) < 30) {
        kill(w, 'hit'); shipHit = true;
        say('end', "The torpedo explodes under the frigate's keel. The bubble breaks its back.");
      } else if (w.mode === 'home' && w.target === 'decoy' && dist(w, decoyPos()) < 30) {
        kill(w, 'decoy'); stats.decoyed++; ship.decoys--;
        if (ship.decoys > 0) say('torp', 'It explodes on the decoy. The frigate streams its spare.');
        else { ship.decoyOn = false; say('torp', "It explodes on the decoy, the frigate's last one."); }
      } else if (w.fuel <= 0) {
        kill(w, 'fuel'); if (w.heard) stats.outrun++;
        say('torp', `The torpedo runs out of fuel after ${km(w.run)}.`);
      }
    }
    function lightStep(w) {
      let aim = null;
      if (w.mode === 'run') { aim = w.aim; if (dist(w, aim) < 200) w.mode = 'search'; }
      if (w.mode === 'search') w.hdg = (w.hdg + L.spd * KT * P.dt / 400 / D2R) % 360; // circle, 400 m radius
      else if (w.mode === 'home') aim = sub;
      else if (w.mode === 'lured') aim = w.lure;
      if (aim) turnToward(w, brg(w, aim), L.turn * P.dt);
      const step = L.spd * KT * P.dt;
      w.x += step * Math.sin(w.hdg * D2R); w.y += step * Math.cos(w.hdg * D2R);
      w.fuel -= step;
      if (sub.alive && (w.mode === 'run' || w.mode === 'search') && dist(w, sub) <= L.seek && (w.mode === 'search' || inCone(w, sub, L.cone))) {
        if (!w.checked && r() < L.seduce) {
          w.mode = 'lured'; w.lure = { x: sub.x + gauss(r) * 300, y: sub.y + gauss(r) * 300 };
          say('sub', 'The submarine launches a noisemaker decoy, and the torpedo goes for it.');
        } else {
          w.mode = 'home';
          say('torp', `The ${w.by === 'helo' ? "helicopter's" : "frigate's"} torpedo locks on to the submarine.`);
        }
        w.checked = true;
      }
      if (w.mode === 'lured' && dist(w, w.lure) < 40) kill(w, 'decoy');
      else if (w.mode === 'home' && sub.alive && dist(w, sub) < 25) {
        kill(w, 'hit'); sub.alive = false; sub.spd = 0;
        say('end', 'The lightweight torpedo hits. The submarine is sunk.');
        if (sub.wire && sub.wire.alive) { sub.wire.mode = 'free'; sub.wire.aim = sub.wire.lastAim || { x: ship.x, y: ship.y }; }
      } else if (w.mode === 'home' && !sub.alive) kill(w, 'fuel');
      else if (w.fuel <= 0) {
        kill(w, 'fuel');
        if (sub.alive) say('torp', `The ${w.by === 'helo' ? "helicopter's" : "frigate's"} torpedo runs out of fuel without finding the submarine.`);
      }
    }

    // ----- senses: every 10 s, and on every ping -----
    function senses(check, pingNow) {
      if (sub.alive) {
        const d = dist(sub, ship);
        let heard = pingNow && d <= P.vds.heard;
        if (heard) sub.pinged = t;
        if (!heard && check) {
          const sl = ship.decoyOn ? Math.max(SL.ship(ship.spd), SL.decoy) : SL.ship(ship.spd);
          heard = tl(d) <= fom(sl, RX.sub, sub.spd) + 2 * gauss(r);
        }
        if (heard) {
          if (!sub.hears && !sub.fired) {
            say('sub', sub.know ? `The submarine hears the frigate again, ${km(d)} away.`
              : pingNow ? `The submarine hears the frigate's sonar pinging, ${km(d)} away.`
              : `The submarine hears the frigate, ${km(d)} away.${asw.held ? '' : " The frigate doesn't know it's there."}`);
          }
          if (sub.hears && t - sub.lastHeard <= 120) sub.hold += t - sub.lastHeard;
          sub.hears = true; sub.lastHeard = t; stats.everHeard = true;
          sub.know = { x: ship.x, y: ship.y, hdg: ship.hdg, spd: ship.spd, t };
        } else if (sub.hears && t - sub.lastHeard > P.lose) {
          sub.hears = false; sub.hold = Math.max(0, sub.hold - 240);
          if (!sub.fired && sub.state === 'approach') say('sub', 'The submarine loses the frigate and slows down to listen.');
        }
        // The frigate listens and pings.
        if (check && tl(dist(ship, sub)) <= shipHears(S.sl(sub.spd), ship.spd) + 2 * gauss(r)) gain('tow', dist(ship, sub));
        if (pingNow && dist(ship, sub) <= P.vds.range && r() < P.vds.p) gain('vds', dist(ship, sub));
      }
      if (check) for (const w of weapons) {
        if (!w.alive || w.kind !== 'heavy' || w.heard) continue;
        const d = dist(ship, w);
        if (tl(d) <= shipHears(w.spd > 40 ? SL.torpFast : SL.torpQuiet, ship.spd) + 2 * gauss(r)) torpedoAlarm(w, d);
      }
      if (asw.held && t - asw.last > P.dropContact) {
        asw.held = false; asw.localized = false; asw.lostAt = t;
        if (sub.alive) say('ship', 'The frigate loses the contact.');
      }
    }

    // ----- decisions -----
    function subThink() {
      if (!sub.alive) return;
      const threat = weapons.find(w => w.alive && w.kind === 'light' && dist(w, sub) <= P.threatHear) ||
        (helo && helo.state === 'dip' && dist(helo, sub) <= 4000 ? helo : null);
      if (threat && t >= sub.evadeUntil) {
        sub.evadeUntil = t + P.evade; sub.state = 'evade'; sub.hold = 0; sub.evadeFrom = { x: threat.x, y: threat.y };
        let msg = threat === helo ? 'The submarine hears the dipping sonar close by and runs' : 'The submarine hears a torpedo in the water and runs';
        if (sub.wire && sub.wire.alive && sub.wire.mode === 'wire') {
          sub.wire.mode = 'free'; sub.wire.aim = sub.wire.lastAim || { x: ship.x, y: ship.y };
          msg += ", cutting its own torpedo's guidance wire";
        }
        say('sub', msg + '.');
      }
      if (sub.state === 'evade') {
        if (t < sub.evadeUntil) { sub.wantHdg = brg(sub.evadeFrom, sub); sub.wantSpd = canSprint() ? S.max : S.quiet; return; }
        sub.state = sub.fired ? (weapons.some(w => w.alive && w.kind === 'heavy') ? 'guide' : 'withdraw') : 'approach';
      }
      if (sub.state === 'patrol') {
        sub.wantSpd = S.patrol;
        if (t >= sub.nextTurn) { sub.wantHdg = (sub.hdg + (r() - 0.5) * 120 + 360) % 360; sub.nextTurn = t + 600; }
        if (sub.hears) sub.state = 'approach';
      }
      if (sub.state === 'approach') {
        if (!sub.hears && t - sub.lastHeard > 1800) { sub.state = 'patrol'; return; }
        const k = sub.know, age = t - (k ? k.t : t);
        const tgt = sub.hears ? ship : { x: k.x + k.spd * KT * age * Math.sin(k.hdg * D2R), y: k.y + k.spd * KT * age * Math.cos(k.hdg * D2R), hdg: k.hdg, spd: k.spd };
        const d = dist(sub, tgt);
        // Slowest speed that still gets it onto the frigate's track: creep close in, sprint only far out.
        const ladder = !sub.hears ? [S.quiet] : d > S.sprintAbove ? (canSprint() ? [S.max, S.quiet] : [S.quiet])
          : d > 14000 ? [S.quiet, S.creep].concat(canSprint() ? [S.max] : []) : [S.creep, S.quiet].concat(canSprint() ? [S.max] : []);
        // It only needs to come alongside the frigate's track within torpedo range, not to ram it.
        const ux = Math.sin(tgt.hdg * D2R), uy = Math.cos(tgt.hdg * D2R);
        const lat = (sub.x - tgt.x) * uy - (sub.y - tgt.y) * ux;
        const off = Math.sign(lat) * Math.min(Math.abs(lat), 0.6 * S.fireRange);
        const spot = { x: tgt.x + off * uy, y: tgt.y - off * ux, hdg: tgt.hdg, spd: tgt.spd };
        let aim = null, v = ladder[0];
        for (const s of ladder) { aim = intercept(sub, spot, s); v = s; if (aim) break; }
        if (!aim) {
          if (sub.hears && opening(sub, ship) && d > S.fireRange + 4000) {
            sub.state = 'withdraw'; sub.gaveUp = t;
            say('sub', 'The frigate is too fast to catch from here. The submarine gives up.');
            return;
          }
          aim = tgt; // chase anyway
        }
        sub.wantHdg = brg(sub, aim); sub.wantSpd = v;
        const need = t - sub.pinged < 120 ? P.solvePinged : P.solve;
        if (sub.hears && sub.hold >= need && dist(sub, ship) <= S.fireRange) fireHeavy();
      } else if (sub.state === 'guide') {
        // Creep while steering the torpedo down the wire, keeping the frigate abeam.
        sub.wantSpd = S.creep; sub.wantHdg = (brg(sub, ship) + 90) % 360;
        if (!weapons.some(w => w.alive && w.kind === 'heavy')) {
          if (sub.fired < 2 && sub.hears && !shipHit && dist(sub, ship) <= S.fireRange && sub.hold >= P.solvePinged && t - sub.lastShot >= 180) {
            say('sub', 'The first torpedo has failed. The submarine fires a second.');
            fireHeavy();
          } else if (t - sub.lastShot >= 180) sub.state = 'withdraw';
        }
      } else if (sub.state === 'withdraw') {
        sub.wantSpd = S.creep; sub.wantHdg = brg(ship, sub); // creep away from the frigate
      }
    }
    function heloTask(task) {
      if (!helo) return;
      if (helo.state === 'deck') {
        helo.state = 'launch'; helo.readyAt = t + P.helo.launch; helo.task = task;
        say('ship', 'The helicopter is scrambled. It will be airborne in 10 minutes.');
        return;
      }
      if (helo.state === 'launch') { if (task) helo.task = task; return; }
      if (helo.state === 'rearm' || helo.state === 'rtb' || !task) return;
      if (task.kind !== 'datum' && t - helo.contactAt < 120) return; // already working a fresh contact
      helo.task = task; helo.state = 'fly';
    }
    function heloThink() {
      if (!helo) return;
      if (helo.state === 'deck' || helo.state === 'rearm' || helo.state === 'launch') {
        helo.x = ship.x; helo.y = ship.y;
        if (helo.state === 'rearm' && t >= helo.readyAt) { helo.state = 'deck'; helo.torps = P.helo.torps; }
        if (helo.state === 'launch' && t >= helo.readyAt) {
          helo.state = 'fly'; if (!helo.task) helo.task = screenPoint();
          say('ship', 'The helicopter is airborne.');
        }
        return;
      }
      if (helo.state === 'fly' || helo.state === 'rtb') {
        const goal = helo.state === 'rtb' ? ship : helo.task;
        const d = dist(helo, goal), step = P.helo.spd * KT * P.dt;
        if (d > step) {
          helo.hdg = brg(helo, goal);
          helo.x += (goal.x - helo.x) / d * step; helo.y += (goal.y - helo.y) / d * step;
          return;
        }
        helo.x = goal.x; helo.y = goal.y;
        if (helo.state === 'rtb') { helo.state = 'rearm'; helo.readyAt = t + P.helo.rearm; say('ship', 'The helicopter lands to rearm.'); return; }
        if (helo.task.kind === 'datum' && helo.torps > 0 && sub.alive) dropLight(helo.task, true);
        helo.task = Object.assign({}, helo.task, { kind: helo.task.kind === 'datum' ? 'contact' : helo.task.kind });
        helo.state = 'dip'; helo.dipEnd = t + P.helo.dip;
        dips.push({ t0: t, t1: t + P.helo.dip, x: helo.x, y: helo.y });
        return;
      }
      if (helo.state === 'dip') {
        if (sub.alive && t % 60 === 0 && dist(helo, sub) <= P.helo.dipRange && r() < P.helo.dipP) {
          gain('helo', dist(ship, sub)); helo.contactAt = t;
        }
        if (sub.alive && t - helo.contactAt <= 60 && helo.torps > 0 && t - helo.lastDrop >= 300) {
          dropLight({ x: sub.x + gauss(r) * 150, y: sub.y + gauss(r) * 150 }, false);
        }
        if (t < helo.dipEnd) return;
        if (helo.torps === 0) { helo.state = 'rtb'; say('ship', 'The helicopter is out of torpedoes and heads back to the frigate.'); return; }
        if (sub.alive && asw.localized && asw.est && dist(helo, asw.est) > 1500) helo.task = { x: asw.est.x, y: asw.est.y, kind: 'contact' };
        else if (!(sub.alive && t - helo.contactAt <= 120)) helo.task = screenPoint();
        helo.state = 'fly';
      }
    }
    function shipThink() {
      const threats = weapons.filter(w => w.alive && w.kind === 'heavy' && w.heard);
      if (threats.length) {
        const w = threats.reduce((a, b) => dist(a, ship) < dist(b, ship) ? a : b);
        ship.wantHdg = brg(w, ship); ship.wantSpd = P.ship.max;
      } else if (ship.evading) {
        ship.evading = false; ship.wantHdg = 0; ship.wantSpd = o.spd; ship.decoyOn = false;
        if (!shipHit) say('ship', 'No torpedo left in the water. The frigate turns back to its course.');
      }
      if (!sub.alive) return;
      if (asw.held && helo && helo.state === 'deck') heloTask(asw.localized ? { x: asw.est.x, y: asw.est.y, kind: 'contact' } : null);
      if (asw.localized && helo && (helo.state === 'fly' || helo.state === 'dip') && t - helo.contactAt > 120 && helo.task && helo.task.kind === 'screen') {
        heloTask({ x: asw.est.x, y: asw.est.y, kind: 'contact' });
      }
      if (asw.localized && ship.tubes > 0 && t >= ship.tubeReady && t - asw.est.t <= 60 && dist(ship, asw.est) <= P.tubes.range) fireTube(asw.est, false);
    }

    // ----- motion -----
    function moveAll() {
      turnToward(ship, ship.wantHdg, P.ship.turn * P.dt);
      ship.spd = ship.spd < ship.wantSpd ? Math.min(ship.wantSpd, ship.spd + P.ship.accel * P.dt) : Math.max(ship.wantSpd, ship.spd - P.ship.decel * P.dt);
      ship.x += ship.spd * KT * P.dt * Math.sin(ship.hdg * D2R); ship.y += ship.spd * KT * P.dt * Math.cos(ship.hdg * D2R);
      if (t % 15 === 0) { ship.wake.push({ x: ship.x, y: ship.y, t }); if (ship.wake.length > 70) ship.wake.shift(); }
      if (!sub.alive) return;
      turnToward(sub, sub.wantHdg, 3 * P.dt);
      sub.spd = sub.spd < sub.wantSpd ? Math.min(sub.wantSpd, sub.spd + 0.1 * P.dt) : Math.max(sub.wantSpd, sub.spd - 0.1 * P.dt);
      sub.x += sub.spd * KT * P.dt * Math.sin(sub.hdg * D2R); sub.y += sub.spd * KT * P.dt * Math.cos(sub.hdg * D2R);
      if (S.battery !== Infinity) sub.battery = Math.max(0, sub.battery - P.dt * Math.pow(sub.spd / S.max, 3));
    }
    function frame() {
      frames.push({ t, ship: [ship.x, ship.y, ship.hdg, ship.spd], sub: [sub.x, sub.y, sub.hdg, sub.alive ? 1 : 0],
        helo: helo ? [helo.x, helo.y, helo.state === 'fly' || helo.state === 'rtb' ? 1 : helo.state === 'dip' ? 2 : 0] : null,
        decoy: ship.decoyOn ? 1 : 0, subHears: sub.alive && sub.hears ? 1 : 0, shipHolds: sub.alive && asw.held ? 1 : 0 });
      for (const w of weapons) if (w.alive) w.path.push([t, w.x, w.y]);
    }
    function finish(kind, text) { outcome = kind; if (text) say('end', text); }
    function endCheck() {
      const live = weapons.some(w => w.alive), heavyLive = weapons.some(w => w.alive && w.kind === 'heavy');
      if (shipHit) return finish(sub.alive ? 'shipHit' : 'both');
      if (!sub.alive) { if (!heavyLive) finish('subSunk', sub.fired ? '' : 'The submarine never got to fire.'); return; }
      if (sub.fired) {
        if (!live && sub.state === 'withdraw' && !asw.held && t - Math.max(asw.lostAt, sub.lastShot) > 1200) {
          finish('bothSurvive', 'The submarine creeps away and the frigate never finds it again. Both survive.');
        }
      } else if (!live && sub.state === 'withdraw' && t - sub.gaveUp > 600) {
        finish('noShot', 'The frigate gets past. The submarine never had a shot.');
      } else if (!live && !asw.held && ship.y > sub.y + 15000 && dist(ship, sub) > 25000) {
        finish('noShot', stats.everHeard ? 'The frigate gets past. The submarine never had a shot.' : 'The frigate passes by. The submarine never even heard it.');
      }
      if (!outcome && t >= P.tMax) finish(sub.fired ? 'bothSurvive' : 'noShot', 'Time is up. Both sides are still out there.');
    }

    // ----- the clock -----
    const steps = Math.round(P.tMax / P.dt);
    for (let k = 0; k <= steps && !outcome; k++) {
      t = k * P.dt;
      const check = k % 2 === 0;
      const pingNow = o.search === 'active' && ship.spd <= P.vds.maxSpd && t % P.vds.every === 0;
      if (check || pingNow) senses(check, pingNow);
      subThink(); heloThink(); shipThink();
      moveAll();
      for (const w of weapons) if (w.alive) (w.kind === 'heavy' ? heavyStep : lightStep)(w);
      endCheck();
      if (record && (t % P.frame === 0 || outcome)) frame();
    }
    return {
      opt: o, seed, outcome, end: t, events, frames, dips, stats,
      weapons: weapons.map(w => ({ kind: w.kind, by: w.by, homing: w.homing || null, t0: w.t0, t1: w.t1 == null ? t : w.t1, end: w.end, path: w.path }))
    };
  }

  // ---------- many fights ----------
  const OUTCOMES = ['shipHit', 'both', 'bothSurvive', 'subSunk', 'noShot'];
  function tally(opt, n, seed0) {
    const counts = { shipHit: 0, both: 0, bothSurvive: 0, subSunk: 0, noShot: 0 };
    const agg = { shots: 0, alarms: 0, decoyed: 0, outrun: 0, detectedFirst: 0, fights: n };
    for (let i = 0; i < n; i++) {
      const s = simulate(opt, (seed0 || 1) + i, false);
      counts[s.outcome]++;
      agg.shots += s.stats.shots; agg.alarms += s.stats.alarms; agg.decoyed += s.stats.decoyed;
      agg.outrun += s.stats.outrun; agg.detectedFirst += s.stats.detectedFirst ? 1 : 0;
    }
    return { n, counts, agg };
  }

  // ---------- who hears whom, for the settings panel ----------
  function hearing(opt) {
    const o = Object.assign({}, DEFAULTS, opt), S = SUBS[o.sub] || SUBS.ssk;
    const pinging = o.search === 'active' && o.spd <= P.vds.maxSpd;
    return {
      subHearsShip: pinging ? P.vds.heard : hearRange(SL.ship(o.spd), RX.sub, S.creep),
      pinging,
      shipHearsCreep: rangeFor(shipHears(S.sl(S.creep), o.spd)),
      shipHearsSprint: rangeFor(shipHears(S.sl(S.max), o.spd)),
      vds: o.search === 'active' ? (pinging ? P.vds.range : 0) : null,
      dip: o.helo === 'none' ? null : P.helo.dipRange,
      torpedo: rangeFor(shipHears(SL.torpQuiet, o.spd)),
      fireRange: S.fireRange, sub: S
    };
  }

  const api = { KT, SL, RX, SUBS, P, DEFAULTS, OUTCOMES, tl, rangeFor, hearRange, intercept, simulate, tally, hearing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SonarCombat = api;
})(typeof window !== 'undefined' ? window : globalThis);
