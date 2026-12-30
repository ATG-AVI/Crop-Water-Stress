// Run with: node --test tests/
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../app/pipeline.js'), S = require('../app/simulate.js');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} got ${a}, expected ${b} ± ${tol}`);

test('VPD matches the published saturation value at 30 °C', () => near(P.vpd(30, 0), 4.243, 0.01));
test('homography recovers a known camera pose', () => {
  const from = [[0, 0], [400, 10], [390, 300], [5, 310], [200, 150]], to = from.map(p => P.project(S.TRUE_H, ...p));
  near(P.registrationError(P.homography(from, to), from, to), 0, 1e-6);
  assert.throws(() => P.homography([[0, 0], [1, 1], [2, 2], [3, 3]], [[0, 0], [1, 1], [2, 2], [3, 3]]), /line/);
});
test('erosion removes exactly the margin and treats the frame edge as background', () => {
  const m = new Uint8Array(81).fill(1), e = P.erode(m, 9, 9, 2);
  assert.equal(e.reduce((a, b) => a + b), 25); assert.equal(e[4 * 9 + 4], 1); assert.equal(e[0], 0);
});
test('CWSI is 0 at wet, 1 at dry, unchanged by a sensor offset, and rejects swapped references', () => {
  assert.equal(P.cwsi(25, 25, 35), 0); assert.equal(P.cwsi(35, 25, 35), 1);
  near(P.cwsi(28 + 5, 25 + 5, 35 + 5), P.cwsi(28, 25, 35), 1e-9); assert.throws(() => P.cwsi(30, 35, 25), /warmer/);
});
test('an alert needs two captures in a row', () => {
  assert.equal(P.firstAlert([.1, .6, .1, .6, .7], .5), 4); assert.equal(P.firstAlert([.6, .1, .6, .1], .5), -1);
  assert.equal(P.firstAlert([.6, .6, .1, .6, .6], .5, 2), 4, 'alerts before water stops do not count');
});
test('lead time counts missed plants as zero and false alarms per plant-day', () => {
  const day = [0, 0, 1, 1], hours = [10, 13, 34, 37];
  const r = P.evaluate([{ watered: false, day, hours, score: [.9, .9, .9, .9], symptom: 3 }, { watered: false, day, hours, score: [0, 0, 0, 0], symptom: 3 }, { watered: true, day, hours, score: [0, 0, .9, .9], symptom: -1 }], .5);
  assert.deepEqual([r.caught, r.total, r.falseAlarm, r.median], [1, 2, .5, 12]);
});
test('thermal CSV rejects ragged rows, text and values that are not °C', () => {
  assert.equal(P.parseThermalCsv('1,2\n3,4').w, 2);
  for (const bad of ['1,2\n3', 'a,b\n1,2', '29815,29816\n1,2', '']) assert.throws(() => P.parseThermalCsv(bad));
});
test('on simulated frames the pipeline meets the alignment and mask targets and recovers CWSI', () => {
  const t = S.trial(), cal = S.calibrationPoints(), H = P.homography(cal.rgb, cal.thermal);
  let worstErr = 0, worstIou = 1, worstCw = 0, naive = 0, n = 0;
  for (const id of [2, 26, 40]) for (const k of [1, 9, 17]) {
    const p = t.plants[id], s = S.scene(t, p, k), reg = P.register(s.thermal, s.tw, s.th, H, s.w, s.h), m = P.canopyMask(s.rgba, s.w, s.h);
    const ref = b => { const box = new Uint8Array(s.w * s.h); for (let y = b[1] + 8; y < b[1] + b[3] - 8; y++) for (let x = b[0] + 8; x < b[0] + b[2] - 8; x++) box[y * s.w + x] = 1; return P.stats(reg, box).mean; };
    const wet = ref(S.REF.wet), dry = ref(S.REF.dry), c = P.cwsi(P.stats(reg, P.erode(m, s.w, s.h, 6)).mean, wet, dry);
    worstIou = Math.min(worstIou, P.iou(m, s.truth)); worstCw = Math.max(worstCw, Math.abs(c - p.score[k])); naive += Math.abs(P.cwsi(P.stats(reg).mean, wet, dry) - p.score[k]); n++;
  }
  for (let y = 0; y < 360; y += 30) for (let x = 0; x < 480; x += 30) { const a = P.project(H, x, y), b = P.project(S.TRUE_H, x, y); worstErr = Math.max(worstErr, Math.hypot(a[0] - b[0], a[1] - b[1])); }
  console.log({ worstErr, worstIou, worstCw, naiveMeanError: naive / n });
  assert.ok(worstErr < 2); assert.ok(worstIou >= .85); assert.ok(worstCw < .08); assert.ok(naive / n > worstCw);
});
test('the simulated trial has a pre-symptomatic window in every dry pot', () => {
  const t = S.trial(), grid = Array.from({ length: 101 }, (_, i) => i / 100), th = P.chooseThreshold(t.plants, grid), r = P.evaluate(t.plants, th);
  console.log({ th, ...r, symptomDays: t.plants.slice(24).map(p => p.symptom < 0 ? '-' : p.day[p.symptom]).join(' ') });
  assert.ok(r.falseAlarm <= .1); assert.ok(r.median > 0); assert.ok(t.plants.slice(24).every(p => p.symptom > 0)); assert.ok(t.plants.slice(0, 24).every(p => p.symptom < 0));
});
