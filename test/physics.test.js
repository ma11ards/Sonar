// Checks that the models still show what the page says they show. Run: node --test
const test = require('node:test');
const assert = require('node:assert');
const P = require('../js/physics.js');

const shadow = tl => !isFinite(tl) || tl > 115;

test('folding unfolded depths back into the water', () => {
  assert.strictEqual(P.fold(30, 5000), 30);
  assert.strictEqual(P.fold(-30, 5000), 30);
  assert.strictEqual(P.fold(5030, 5000), 4970);
  assert.strictEqual(P.fold(10030, 5000), 30);
});

test('winter: the submarine at 250 m, 10 km is in the bow sonar shadow but reached from 200 m', () => {
  const bow = P.field('winter', 'near', 7), vds = P.field('winter', 'near', 200);
  assert.ok(shadow(P.tlAt(bow, 10000, 250)), 'bow sonar should not reach it');
  assert.ok(P.tlAt(vds, 10000, 250) <= 93, 'a sensor below the layer should reach it');
  assert.ok(P.tlAt(bow, 15000, 20) <= 93, 'the surface duct should carry sound near the surface');
});

test('summer: a sharp shallow layer shortens everyone\'s reach below it', () => {
  const bow = P.field('summer', 'near', 7);
  assert.ok(P.tlAt(bow, 3000, 150) <= 93);
  assert.ok(shadow(P.tlAt(bow, 8000, 150)));
});

test('summer deep water: a convergence zone around 50-60 km, louder than the gap before it', () => {
  const f = P.field('summer', 'far', 7);
  const cz = P.czRange(f, 30000, 95000, 200);
  assert.ok(cz.range > 45000 && cz.range < 65000, `CZ at ${cz.range}`);
  assert.ok(cz.tl <= 93);
  assert.ok(P.tlAt(f, 30000, 300) > cz.tl + 10);
});

test('ping budget: the submarine hears the ping about seven times farther than the echo carries', () => {
  const r = P.pingRanges();
  assert.ok(r.echo > 21000 && r.echo < 24500, `echo ${r.echo}`);
  assert.ok(r.intercept > 150000 && r.intercept < 165000, `intercept ${r.intercept}`);
  assert.ok(Math.abs(P.pingBudget(20000).time - 26.667) < 0.01);
});

test('self-noise rises with speed', () => {
  assert.ok(P.noiseFloor(25, 53) > P.noiseFloor(10, 53) + 10);
  assert.ok(P.noiseFloor(5, 53) < 54);
});

test('TMA: one leg fits every range; after the turn only the true range fits', () => {
  const sc = P.tmaScenario(7);
  const leg1 = P.errorCurve(sc.obs.filter(o => o.t <= 12), 3, 30, 0.5).map(f => f.rms);
  assert.ok(Math.max(...leg1) - Math.min(...leg1) < 0.05, 'single leg should be flat');
  const both = P.errorCurve(sc.obs, 3, 30, 0.1);
  const best = both.reduce((a, b) => (b.rms < a.rms ? b : a));
  assert.ok(Math.abs(best.R - sc.truth.range0) < 1.5, `best range ${best.R}`);
  const ek = P.ekelund(sc.obs, 12, 6, sc.own.speed, 0, 100);
  assert.ok(ek > 10 && ek < 18, `Ekelund ${ek}`);
});
