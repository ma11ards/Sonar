/* Physics models for the sonar explainer.
   Pure functions, no DOM: the page uses them, and test/physics.test.js checks them in Node.
   These are simplified, textbook-style models for teaching, not a sonar performance predictor. */
(function (root) {
  'use strict';

  const D2R = Math.PI / 180;
  const C0 = 1500; // nominal speed of sound in seawater, m/s

  // ---------- Sound-speed profiles: [depth m, speed m/s] knots, linear between them ----------
  // Summer: warm, shallow mixed layer over a sharp seasonal thermocline.
  // Winter: cold, deep mixed layer and a weak thermocline.
  // Both share a deep sound channel axis near 1,000 m and a 5,000 m deep bottom.
  const PROFILES = {
    summer: { label: 'Summer', layer: 40,
      knots: [[0, 1525], [40, 1525.7], [120, 1516], [1000, 1490], [5000, 1556]] },
    winter: { label: 'Winter', layer: 150,
      knots: [[0, 1500], [150, 1502.5], [1000, 1490], [5000, 1556]] }
  };
  const BOTTOM = 5000;

  function segIndex(k, z) {
    let i = 0;
    while (i < k.length - 2 && z >= k[i + 1][0]) i++;
    return i;
  }
  function speedAt(p, z) {
    const k = p.knots, i = segIndex(k, z);
    return k[i][1] + (k[i + 1][1] - k[i][1]) * (z - k[i][0]) / (k[i + 1][0] - k[i][0]);
  }
  function gradAt(p, z) {
    const k = p.knots, i = segIndex(k, z);
    return (k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]);
  }

  // Fold an "unfolded" depth (surface and bottom reflections replaced by mirror images) back into the water.
  function fold(u, B) {
    const m = ((u % (2 * B)) + 2 * B) % (2 * B);
    return m > B ? 2 * B - m : m;
  }

  // ---------- Ray tracing with ray tubes ----------
  // Rays are traced through the profile (Snell's law: they bend toward slower water).
  // Neighbouring rays form tubes; a tube's power spread over its height gives intensity,
  // so shadow zones (where no tube goes) come out empty and focusing (convergence zones) comes out bright.
  // Returns transmission loss TL (dB re 1 m) on a range-depth grid; Infinity = no ray path.
  function traceField(o) {
    const p = o.profile, nr = o.nr, nz = o.nz, B = o.bottom || BOTTOM;
    const dr = o.maxRange / nr, dz = o.maxDepth / nz, ds = o.ds;
    const nR = o.nRays, a0 = o.minAngle, a1 = o.maxAngle;
    const dth = (a1 - a0) * D2R / nR;
    const surfAmp = Math.pow(10, -(o.surfLossDb || 0) / 10);
    const botAmp = Math.pow(10, -(o.botLossDb == null ? 10 : o.botLossDb) / 10);
    const U = new Float32Array(nR * nr).fill(NaN); // unfolded depth of each ray at each range column
    const W = new Float32Array(nR * nr);           // ray weight (launch power and reflection losses)
    const paths = [];
    const keepEvery = o.keep ? Math.max(1, Math.round(nR / o.keep)) : 0;
    const pathStep = o.maxRange / 240;

    for (let n = 0; n < nR; n++) {
      const a = (a0 + (a1 - a0) * (n + 0.5) / nR) * D2R;
      let th = a, r = 0, z = o.srcDepth, u = z, s = 1, w = Math.cos(a), col = 0, nextPath = 0;
      const path = keepEvery && n % keepEvery === (keepEvery >> 1) ? [] : null;
      while (col < nr && w > 1e-6) {
        const c = speedAt(p, z), g = gradAt(p, z);
        const thm = th - 0.5 * ds * g / c * Math.cos(th);           // midpoint (RK2) step
        const zm = z + 0.5 * ds * Math.sin(th);
        const cm = speedAt(p, zm), gm = gradAt(p, zm);
        const r1 = r + ds * Math.cos(thm), dzs = ds * Math.sin(thm);
        let z1 = z + dzs;
        const u1 = u + s * dzs;
        th -= ds * gm / cm * Math.cos(thm);
        if (z1 < 0) { z1 = -z1; th = -th; s = -s; w *= surfAmp; }
        else if (z1 > B) { z1 = 2 * B - z1; th = -th; s = -s; w *= botAmp; }
        while (col < nr && (col + 0.5) * dr <= r1) {                  // record at column centres
          const f = ((col + 0.5) * dr - r) / (r1 - r);
          U[n * nr + col] = u + f * (u1 - u);
          W[n * nr + col] = w;
          col++;
        }
        if (path && r1 >= nextPath) { path.push(r1, z1); nextPath += pathStep; }
        r = r1; z = z1; u = u1;
      }
      if (path) paths.push(path);
    }

    // Deposit each tube's intensity into the grid.
    const I = new Float64Array(nr * nz);
    for (let j = 0; j < nr; j++) {
      const rr = (j + 0.5) * dr;
      const maxW = 25 * rr * dth + 3 * dz;   // a tube far wider than its neighbours is a split, not a path
      for (let n = 0; n < nR - 1; n++) {
        const ua = U[n * nr + j], ub = U[(n + 1) * nr + j];
        if (ua !== ua || ub !== ub) continue; // NaN: ray ended
        const lo = Math.min(ua, ub), hi = Math.max(ua, ub), h = hi - lo;
        if (h > maxW) continue;
        const pw = 0.5 * (W[n * nr + j] + W[(n + 1) * nr + j]) * dth;
        const inten = pw / (Math.max(h, dz) * rr);
        // walk the folded images of [lo, hi]
        const k0 = Math.floor(lo / B), k1 = Math.floor(hi / B);
        for (let k = k0; k <= k1; k++) {
          const a = Math.max(lo, k * B), b = Math.min(hi, (k + 1) * B);
          let pa, pb;
          if ((k & 1) === 0) { pa = a - k * B; pb = b - k * B; } else { pa = (k + 1) * B - b; pb = (k + 1) * B - a; }
          if (h < dz) { const mid = 0.5 * (pa + pb); pa = mid - dz / 2; pb = mid + dz / 2; }
          pa = Math.max(pa, 0); pb = Math.min(pb, o.maxDepth);
          if (pb <= pa) continue;
          const i0 = Math.floor(pa / dz), i1 = Math.min(nz - 1, Math.floor(pb / dz));
          for (let i = i0; i <= i1; i++) {
            const ov = Math.min(pb, (i + 1) * dz) - Math.max(pa, i * dz);
            if (ov > 0) I[i * nr + j] += inten * ov / dz;
          }
        }
      }
    }
    const alpha = o.alphaDbPerKm || 0;
    const tl = new Float32Array(nr * nz);
    for (let i = 0; i < nz; i++) for (let j = 0; j < nr; j++) {
      const v = I[i * nr + j];
      tl[i * nr + j] = v > 0 ? -10 * Math.log10(v) + alpha * (j + 0.5) * dr / 1000 : Infinity;
    }
    return { tl, paths, nr, nz, dr, dz, maxRange: o.maxRange, maxDepth: o.maxDepth };
  }

  // Preset views used by the page.
  const VIEWS = {
    near: { maxRange: 20000, maxDepth: 500, nr: 400, nz: 125, ds: 10, minAngle: -30, maxAngle: 30, nRays: 1200 },
    far: { maxRange: 120000, maxDepth: 5000, nr: 480, nz: 125, ds: 40, minAngle: -30, maxAngle: 30, nRays: 1200 }
  };
  // Surface loss stands in for a rough sea and for leakage out of the surface duct; bottom loss for soft sediment.
  function field(season, view, srcDepth) {
    const v = VIEWS[view];
    return traceField(Object.assign({}, v, {
      profile: PROFILES[season], srcDepth, bottom: BOTTOM, surfLossDb: 1.5, botLossDb: 12, keep: 36
    }));
  }
  // TL at a point; takes the best (lowest) of the neighbouring cells so a point on a sharp edge isn't unlucky.
  function tlAt(f, range, depth) {
    const j = Math.min(f.nr - 1, Math.max(0, Math.floor(range / f.dr)));
    const i = Math.min(f.nz - 1, Math.max(0, Math.floor(depth / f.dz)));
    let best = Infinity;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= f.nz || jj >= f.nr) continue;
      best = Math.min(best, f.tl[ii * f.nr + jj]);
    }
    return best;
  }
  // Range of the strongest near-surface arrival between two ranges (used to label the convergence zone).
  function czRange(f, fromM, toM, maxDepthM) {
    let best = Infinity, at = NaN;
    const iz = Math.max(1, Math.floor(maxDepthM / f.dz));
    for (let j = Math.floor(fromM / f.dr); j < Math.min(f.nr, Math.floor(toM / f.dr)); j++) {
      for (let i = 0; i < iz; i++) {
        const v = f.tl[i * f.nr + j];
        if (v < best) { best = v; at = (j + 0.5) * f.dr; }
      }
    }
    return { range: at, tl: best };
  }

  // ---------- Active sonar budget (sonar equation, open water, spherical spreading) ----------
  // Illustrative numbers: a powerful hull sonar (~235 dB re 1 µPa at 1 m, a publicly quoted figure
  // for large mid-frequency sonars), a submarine target strength of 15 dB, absorption at ~3.5 kHz.
  const PING = { SL: 235, TS: 15, alpha: 0.26, echoThreshold: 64, interceptThreshold: 90 };
  function tlSpherical(rM, alpha) { const r = Math.max(rM, 1); return 20 * Math.log10(r) + alpha * r / 1000; }
  function pingBudget(rM, P) {
    P = P || PING;
    const tl = tlSpherical(rM, P.alpha);
    const echo = P.SL - 2 * tl + P.TS, atSub = P.SL - tl;
    return { tl, echo, echoExcess: echo - P.echoThreshold, atSub,
      interceptExcess: atSub - P.interceptThreshold, time: 2 * rM / C0 };
  }
  function solveDecreasing(fn) { // largest r with fn(r) > 0, for fn decreasing in r
    let lo = 1, hi = 3e6;
    for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (fn(m) > 0) lo = m; else hi = m; }
    return lo;
  }
  function pingRanges(P) {
    P = P || PING;
    return { echo: solveDecreasing(r => pingBudget(r, P).echoExcess),
      intercept: solveDecreasing(r => pingBudget(r, P).interceptExcess) };
  }

  // ---------- Passive noise model for the waterfall ----------
  // Own-ship self-noise rises steeply with speed (flow noise over the dome, machinery, propeller).
  function selfNoise(kts) { return 40 + 50 * Math.log10(Math.max(kts, 3) / 5); }
  function noiseFloor(kts, ambient) {
    return 10 * Math.log10(Math.pow(10, ambient / 10) + Math.pow(10, selfNoise(kts) / 10));
  }

  // ---------- Bearings-only target motion analysis ----------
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
  function gauss(r) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }
  function wrap180(d) { return ((d + 540) % 360) - 180; }
  function brg(dx, dy) { return (Math.atan2(dx, dy) / D2R + 360) % 360; }

  const KM_PER_MIN_PER_KT = 1.852 / 60;
  // Own ship: leg 1 north, then a 100-degree turn to starboard that puts the target on the other bow. Target: 15 km away on bearing 050, heading 200 at 7 kt.
  function tmaScenario(seed) {
    const r = rng(seed == null ? 7 : seed);
    const own = { speed: 10, legs: [{ course: 0, from: 0, to: 12 }, { course: 100, from: 12, to: 24 }] };
    const truth = { range0: 15, brg0: 50, course: 200, speed: 7 };
    const tx0 = truth.range0 * Math.sin(truth.brg0 * D2R), ty0 = truth.range0 * Math.cos(truth.brg0 * D2R);
    const tv = truth.speed * KM_PER_MIN_PER_KT;
    const tvx = tv * Math.sin(truth.course * D2R), tvy = tv * Math.cos(truth.course * D2R);
    const ov = own.speed * KM_PER_MIN_PER_KT;
    const obs = [];
    let ox = 0, oy = 0;
    for (let t = 0; t <= 24; t++) {
      const leg = t < 12 ? own.legs[0] : own.legs[1];
      if (t > 0) {
        const prevLeg = t - 1 < 12 ? own.legs[0] : own.legs[1];
        ox += ov * Math.sin(prevLeg.course * D2R); oy += ov * Math.cos(prevLeg.course * D2R);
      }
      const tx = tx0 + tvx * t, ty = ty0 + tvy * t;
      obs.push({ t, x: ox, y: oy, leg: t <= 12 ? 1 : 2, course: leg.course,
        b: (brg(tx - ox, ty - oy) + 0.5 * gauss(r) + 360) % 360, trueB: brg(tx - ox, ty - oy) });
    }
    return { own, truth: Object.assign(truth, { x0: tx0, y0: ty0, vx: tvx, vy: tvy }), obs };
  }

  // Best constant-velocity target track whose start lies at range R along the first measured bearing.
  // Pseudo-linear least squares (distance from each bearing line), reweighted toward angular error.
  function fitAtRange(obs, R) {
    const o0 = obs[0], b0 = o0.b * D2R;
    const x0 = o0.x + R * Math.sin(b0), y0 = o0.y + R * Math.cos(b0);
    let vx = 0, vy = 0;
    const wts = obs.map(() => 1);
    for (let pass = 0; pass < 3; pass++) {
      let saa = 0, sab = 0, sbb = 0, sad = 0, sbd = 0;
      obs.forEach((o, i) => {
        if (o.t === 0) return;
        const cb = Math.cos(o.b * D2R), sb = Math.sin(o.b * D2R);
        const a = o.t * cb, b = -o.t * sb, d = -cb * (x0 - o.x) + sb * (y0 - o.y), w = wts[i];
        saa += w * a * a; sab += w * a * b; sbb += w * b * b; sad += w * a * d; sbd += w * b * d;
      });
      const det = saa * sbb - sab * sab;
      if (Math.abs(det) < 1e-12) break;
      vx = (sad * sbb - sbd * sab) / det;
      vy = (saa * sbd - sab * sad) / det;
      obs.forEach((o, i) => {
        const dx = x0 + vx * o.t - o.x, dy = y0 + vy * o.t - o.y;
        wts[i] = 1 / Math.max(dx * dx + dy * dy, 0.25);
      });
    }
    let ss = 0, n = 0;
    obs.forEach(o => {
      const e = wrap180(brg(x0 + vx * o.t - o.x, y0 + vy * o.t - o.y) - o.b);
      ss += e * e; n++;
    });
    const spd = Math.hypot(vx, vy) / KM_PER_MIN_PER_KT;
    return { R, x0, y0, vx, vy, rms: Math.sqrt(ss / n), course: brg(vx, vy), speed: spd };
  }
  function errorCurve(obs, from, to, step) {
    const out = [];
    for (let R = from; R <= to + 1e-9; R += step) out.push(fitAtRange(obs, R));
    return out;
  }
  // Ekelund range: own speed across the line of sight on each leg, divided by the change in bearing rate.
  function ekelund(obs, turnT, span, ownSpeedKt, c1, c2) {
    const rate = list => { // least-squares slope of unwrapped bearing (rad/min) and value at turnT
      const ref = list[0].b;
      let st = 0, sb = 0, stt = 0, stb = 0;
      list.forEach(o => { const b = wrap180(o.b - ref) * D2R; st += o.t; sb += b; stt += o.t * o.t; stb += o.t * b; });
      const n = list.length, slope = (n * stb - st * sb) / (n * stt - st * st), icpt = (sb - slope * st) / n;
      return { slope, at: ref + (icpt + slope * turnT) / D2R };
    };
    const l1 = rate(obs.filter(o => o.t <= turnT && o.t >= turnT - span));
    const l2 = rate(obs.filter(o => o.t >= turnT && o.t <= turnT + span));
    const b = ((l1.at + l2.at) / 2) * D2R, v = ownSpeedKt * KM_PER_MIN_PER_KT;
    return v * (Math.sin(c2 * D2R - b) - Math.sin(c1 * D2R - b)) / (l1.slope - l2.slope);
  }

  const api = { C0, D2R, PROFILES, BOTTOM, VIEWS, speedAt, gradAt, fold, traceField, field, tlAt, czRange,
    PING, tlSpherical, pingBudget, pingRanges, selfNoise, noiseFloor,
    rng, gauss, wrap180, brg, KM_PER_MIN_PER_KT, tmaScenario, fitAtRange, errorCurve, ekelund };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SonarPhysics = api;
})(this);
