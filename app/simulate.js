// Simulated okra pots. Used to demonstrate and test the pipeline. Never a source of project results.
const Simulate = (() => {
  const rng = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

  const W = 480, H = 360, TW = 160, TH = 120;
  // Where the two reference cards sit in the RGB frame: [x, y, width, height].
  const REF = { wet: [14, 14, 46, 34], dry: [14, 60, 46, 34] };
  // Thermal camera pose: scale, small rotation and offset, so the two raw frames do not line up.
  const TRUE_H = (() => { const s = 0.318, a = 0.035; return [s * Math.cos(a), -s * Math.sin(a), 6.5, s * Math.sin(a), s * Math.cos(a), -4.0, 0.00002, -0.00001, 1]; })();

  // 24 watered pots and 24 dry-down pots in two staggered cohorts, imaged at 10:00 and 13:00 for 12 days.
  function trial(seed = 7) {
    const r = rng(seed), captures = [];
    for (let d = 0; d < 12; d++) {
      const base = 30 + 2.2 * gauss(r), rh = 58 + 7 * gauss(r);
      for (const hour of [10, 13]) {
        const ta = base + (hour === 13 ? 2.6 : 0), hum = clamp(rh - (hour === 13 ? 9 : 0), 25, 90);
        // Wet and dry limits of leaf minus air temperature: evaporative cooling grows with VPD.
        const vpd = 0.6108 * Math.exp(17.27 * ta / (ta + 237.3)) * (1 - hum / 100);
        captures.push({ day: d, hour, hours: d * 24 + hour, ta, rh: hum, wet: ta + 0.8 - 1.9 * vpd, dry: ta + 4.2, offset: 2.5 * gauss(r) });
      }
    }
    const plants = Array.from({ length: 48 }, (_, i) => {
      const cohort = i < 24 ? 'watered' : i < 36 ? 'A' : 'B', stop = { watered: Infinity, A: 0, B: 2 }[cohort];
      const use = 0.105 * (1 + 0.16 * gauss(r)), bias = 0.035 * gauss(r), wiltAt = 0.2 + 0.03 * gauss(r);
      let water = 1; const p = { id: i, name: `Pot ${String(i + 1).padStart(2, '0')}`, cohort, watered: cohort === 'watered', seed: seed * 1000 + i, hours: [], day: [], score: [], dt: [], tc: [], water: [], wilt: [], start: stop === Infinity ? 0 : stop * 2, symptom: -1 };
      captures.forEach((c, k) => {
        if (c.day < stop) water = 0.94 + 0.03 * gauss(r);
        const open = clamp((water - 0.14) / 0.46);               // stomata start closing below 60% soil water
        if (c.day >= stop) water = Math.max(0.08, water - use / 2 * (0.25 + 0.75 * open) * (c.dry - c.wet) / 7);
        const index = clamp(0.16 + 0.74 * (1 - open) + bias + 0.035 * gauss(r));
        const wilt = clamp((wiltAt + 0.12 - water) / 0.2);
        p.water.push(clamp(water)); p.wilt.push(wilt); p.score.push(index); p.day.push(c.day); p.hours.push(c.hours);
        p.tc.push(c.wet + index * (c.dry - c.wet)); p.dt.push(p.tc[k] - c.ta);
        if (p.symptom < 0 && wilt >= 0.5) p.symptom = k;         // blind wilting score reaches 1
      });
      return p;
    });
    return { captures, plants };
  }

  // Okra leaves seen from above: palmate, five lobes, on stalks around the stem.
  function leaves(seed) {
    const r = rng(seed), n = 8, out = [];
    for (let i = 0; i < n; i++) {
      const ring = i < 5 ? 0 : 1, a = i * 2.399 + r() * 0.5;
      const dist = ring ? 34 + 10 * r() : 88 + 18 * r(), size = ring ? 47 + 8 * r() : 72 + 12 * r();
      out.push({ a, dist, size, tone: 0.86 + 0.26 * r(), twist: (r() - 0.5) * 0.4, warm: (r() - 0.5) * 0.5 });
    }
    return out;
  }

  // Draws one pot at one capture. Returns the RGB frame, the raw thermal frame and the true leaf mask.
  function scene(trialData, plant, k) {
    const c = trialData.captures[k], tc = plant.tc[k], wilt = plant.wilt[k], r = rng(plant.seed * 31 + k);
    const rgba = new Uint8ClampedArray(W * H * 4), truth = new Uint8Array(W * H), temp = new Float32Array(W * H);
    const cx = 262, cy = 182, ls = leaves(plant.seed), soilT = c.ta + (plant.watered ? 3.5 : 3.5 + 6 * (1 - plant.water[k])), damp = plant.water[k];
    const cosA = [], sinA = [], px = [], py = [];
    ls.forEach((l, i) => { const d = l.dist * (1 - 0.16 * wilt); px[i] = cx + Math.cos(l.a) * d; py[i] = cy + Math.sin(l.a) * d; cosA[i] = Math.cos(l.a + l.twist); sinA[i] = Math.sin(l.a + l.twist); });
    const tex = rng(plant.seed + 5), grain = Float32Array.from({ length: 4096 }, () => tex() - 0.5);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, g = grain[(x * 7 + y * 131) & 4095], g2 = grain[((x >> 2) * 13 + (y >> 2) * 57) & 4095];
      const rad = Math.hypot(x - cx, y - cy);
      let R, G, B, T;
      if (rad < 150) { const s = 1 - 0.32 * damp + 0.35 * g + 0.25 * g2; R = 138 * s; G = 100 * s; B = 76 * s; T = soilT + 1.4 * g2; }         // soil in the pot
      else if (rad < 163) { const s = 0.9 + 0.12 * Math.cos(Math.atan2(y - cy, x - cx) + 2.2); R = 74 * s; G = 72 * s; B = 80 * s; T = c.ta + 5; }  // pot rim
      else { const s = 1 + 0.02 * g; R = 186 * s; G = 184 * s; B = 188 * s; T = c.ta + 2.2 + 0.4 * g2; }                           // bench
      let shade = 1;
      for (let j = 0; j < ls.length; j++) {
        const l = ls[j], dx = x - px[j], dy = y - py[j], size = l.size * (1 - 0.24 * wilt);
        if (dx * dx + dy * dy > size * size * 1.7) continue;
        const u = (dx * cosA[j] + dy * sinA[j]) / size, v = (-dx * sinA[j] + dy * cosA[j]) / size * (1 + 0.5 * wilt);
        const q = Math.hypot(u, v), th = Math.atan2(v, u), lobe = 0.62 + 0.38 * Math.pow(Math.abs(Math.cos(th * 1.25)), 1.3);
        const edge = lobe * (Math.abs(th) > 2.6 ? 0.62 : 1) * (1 + 0.025 * Math.sin(th * 34));
        if (q < edge) {
          const spoke = Math.min(...[0, 1.25, -1.25, 2.4, -2.4].map(a => Math.abs(Math.sin(th - a)) * q + (Math.cos(th - a) < 0 ? 1 : 0)));
          const vein = spoke < 0.018 + 0.012 * (1 - q) ? 1.24 : 1, body = l.tone * (0.84 + 0.24 * (1 - q / edge) + 0.1 * u + 0.1 * g2) * vein * (0.94 + 0.12 * g);
          R = (62 + 74 * wilt) * body; G = (128 - 4 * wilt) * body; B = (54 + 8 * wilt) * body;
          T = tc + l.warm + 0.5 * (q - 0.5); truth[i] = 1; shade = 1;
        } else if (q < edge + 0.2) shade = Math.min(shade, 0.62 + 1.9 * (q - edge));
      }
      for (const [name, tRef, tone] of [['wet', c.wet, 236], ['dry', c.dry, 118]]) {
        const [rx, ry, rw, rh] = REF[name];
        if (x >= rx && x < rx + rw && y >= ry && y < ry + rh) { R = G = B = tone; T = tRef; truth[i] = 0; }
      }
      rgba[4 * i] = R * shade; rgba[4 * i + 1] = G * shade; rgba[4 * i + 2] = B * shade; rgba[4 * i + 3] = 255; temp[i] = T;
    }
    // Thermal frame: average 3 x 3 samples per pixel (mixes leaf and soil at edges), then sensor offset and noise.
    const inv = invert(TRUE_H), th = new Float32Array(TW * TH);
    for (let v = 0; v < TH; v++) for (let u = 0; u < TW; u++) {
      let s = 0;
      for (const a of [-0.33, 0, 0.33]) for (const b of [-0.33, 0, 0.33]) {
        const w = inv[6] * (u + a) + inv[7] * (v + b) + inv[8];
        const x = clamp(Math.round((inv[0] * (u + a) + inv[1] * (v + b) + inv[2]) / w), 0, W - 1), y = clamp(Math.round((inv[3] * (u + a) + inv[4] * (v + b) + inv[5]) / w), 0, H - 1);
        s += temp[y * W + x];
      }
      th[v * TW + u] = s / 9 + c.offset + 0.05 * gauss(r);
    }
    return { rgba, thermal: th, truth, w: W, h: H, tw: TW, th: TH };
  }
  function invert(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
    return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / D);
  }
  // Four checkerboard corners found in both cameras, with about a third of a pixel of detection error.
  function calibrationPoints() {
    const r = rng(3), rgb = [[70, 60], [410, 60], [410, 300], [70, 300], [240, 60], [240, 300]];
    const at = ([x, y]) => { const w = TRUE_H[6] * x + TRUE_H[7] * y + TRUE_H[8]; return [(TRUE_H[0] * x + TRUE_H[1] * y + TRUE_H[2]) / w + 0.25 * gauss(r), (TRUE_H[3] * x + TRUE_H[4] * y + TRUE_H[5]) / w + 0.25 * gauss(r)]; };
    return { rgb, thermal: rgb.map(at) };
  }
  return { trial, scene, calibrationPoints, REF, TRUE_H, W, H, TW, TH };
})();
if (typeof module !== 'undefined') module.exports = Simulate;
