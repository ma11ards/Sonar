// Checks that the ship-versus-submarine model still teaches what the page says it does. Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const C = require('../js/combat.js');

const N = 300;
const hits = t => t.counts.shipHit + t.counts.both;
const kills = t => t.counts.subSunk + t.counts.both;

test('a fight replays the same way from the same seed', () => {
  const a = C.simulate({}, 7, true), b = C.simulate({}, 7, true);
  assert.strictEqual(a.outcome, b.outcome);
  assert.deepStrictEqual(a.events, b.events);
  assert.strictEqual(a.frames.length, b.frames.length);
});

test('every fight ends in a known way, in time order, with a playable record', () => {
  for (const opt of [{}, { search: 'active' }, { helo: 'air', sub: 'ssn' }, { torp: 'wake', spd: 26 }]) {
    for (let seed = 1; seed <= 25; seed++) {
      const s = C.simulate(opt, seed, true);
      assert.ok(C.OUTCOMES.includes(s.outcome), `unknown outcome ${s.outcome}`);
      assert.ok(s.end <= C.P.tMax);
      for (let i = 1; i < s.events.length; i++) assert.ok(s.events[i].t >= s.events[i - 1].t, 'events out of order');
      assert.strictEqual(s.frames[s.frames.length - 1].t, s.end, 'the last frame should be the end');
      for (const w of s.weapons) assert.ok(w.path.length >= 1 && w.t1 >= w.t0);
    }
  }
});

test('intercept: both arrive at the meeting point together', () => {
  const p = { x: 0, y: 0 }, tgt = { x: 4000, y: 0, hdg: 0, spd: 10 };
  const m = C.intercept(p, tgt, 20);
  assert.ok(m, 'a faster pursuer can always intercept');
  const tP = Math.hypot(m.x, m.y) / (20 * C.KT), tT = (m.y - tgt.y) / (10 * C.KT);
  assert.ok(Math.abs(tP - tT) < 0.01, `pursuer ${tP.toFixed(2)} s vs target ${tT.toFixed(2)} s`);
  assert.ok(Math.abs(m.x - 4000) < 1e-6, 'the target holds its course');
  // A slow pursuer behind a fast target that is running away can't catch it.
  assert.strictEqual(C.intercept({ x: 0, y: -5000 }, { x: 0, y: 0, hdg: 0, spd: 25 }, 6), null);
});

test('hearing: speed makes the frigate louder and deafer', () => {
  const slow = C.hearing({ spd: 10 }), fast = C.hearing({ spd: 26 });
  assert.ok(fast.subHearsShip > slow.subHearsShip, 'a fast frigate is heard farther away');
  assert.ok(fast.shipHearsCreep < slow.shipHearsCreep, 'a fast frigate hears a creeping submarine less far');
  assert.ok(slow.subHearsShip > slow.shipHearsCreep, 'the quiet submarine hears the frigate first');
  assert.ok(C.hearing({ search: 'active', spd: 12 }).subHearsShip > slow.subHearsShip, 'pinging is heard farthest of all');
});

test('towed decoys save the frigate from acoustic homing torpedoes', () => {
  const on = C.tally({ decoy: true }, N, 1), off = C.tally({ decoy: false }, N, 1);
  assert.ok(hits(off) > hits(on) + N * 0.1, `hits with decoys ${hits(on)}, without ${hits(off)}`);
  assert.ok(on.agg.decoyed > 0);
});

test('a wake-homing torpedo ignores decoys', () => {
  const t = C.tally({ torp: 'wake' }, N, 1);
  assert.strictEqual(t.agg.decoyed, 0);
});

test('an airborne helicopter is the frigate\'s best weapon', () => {
  const deck = C.tally({ helo: 'deck' }, N, 1), air = C.tally({ helo: 'air' }, N, 1), none = C.tally({ helo: 'none' }, N, 1);
  assert.ok(kills(air) > kills(deck), `kills airborne ${kills(air)}, on deck ${kills(deck)}`);
  assert.ok(kills(deck) > kills(none), `kills on deck ${kills(deck)}, no helicopter ${kills(none)}`);
  assert.ok(hits(air) < hits(deck), `ship hits airborne ${hits(air)}, on deck ${hits(deck)}`);
});

test('pinging finds the submarine more often, but almost always gives it a shot', () => {
  const quiet = C.tally({ search: 'passive' }, N, 1), loud = C.tally({ search: 'active' }, N, 1);
  assert.ok(kills(loud) > kills(quiet), `kills pinging ${kills(loud)}, listening ${kills(quiet)}`);
  assert.ok(loud.counts.noShot < quiet.counts.noShot, `no-shot pinging ${loud.counts.noShot}, listening ${quiet.counts.noShot}`);
});

test('a nuclear submarine gets a shot at a fast frigate more often than a diesel boat', () => {
  const ssk = C.tally({ spd: 26, sub: 'ssk' }, N, 1), ssn = C.tally({ spd: 26, sub: 'ssn' }, N, 1);
  assert.ok(ssn.counts.noShot < ssk.counts.noShot, `no-shot SSN ${ssn.counts.noShot}, SSK ${ssk.counts.noShot}`);
});
