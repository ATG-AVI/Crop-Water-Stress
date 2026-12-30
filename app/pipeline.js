// The image pipeline: registration, canopy mask, temperature indices and alert rule.
// Plain script (not a module) so index.html opens by double-click; Node tests load it with require().
const Pipeline = (() => {
  // Saturation vapour pressure in kPa (Tetens), T in °C.
  const svp = T => 0.6108 * Math.exp((17.27 * T) / (T + 237.3));
  const vpd = (T, rh) => svp(T) * (1 - rh / 100);

  // Solves A x = b by Gaussian elimination with partial pivoting.
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-10) throw new Error('The matched points are in a line or repeated. Pick four points that are spread out.');
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  // Least-squares homography mapping each `from` point to its `to` point (4 or more pairs).
  // Points are normalised first so that pixel-sized coordinates stay well conditioned.
  function homography(from, to) {
    if (from.length !== to.length || from.length < 4) throw new Error('Match at least four points.');
    const norm = pts => {
      const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
      const s = pts.reduce((a, p) => a + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length || 1;
      return { cx, cy, s, pts: pts.map(p => [(p[0] - cx) / s, (p[1] - cy) / s]) };
    };
    const f = norm(from), t = norm(to), rows = [], rhs = [];
    f.pts.forEach(([x, y], i) => {
      const [u, v] = t.pts[i];
      rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); rhs.push(u);
      rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]); rhs.push(v);
    });
    const N = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => rows.reduce((s, r) => s + r[i] * r[j], 0)));
    const h = [...solve(N, Array.from({ length: 8 }, (_, i) => rows.reduce((s, r, k) => s + r[i] * rhs[k], 0))), 1];
    const mul = (a, b) => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[3 * (i / 3 | 0) + k] * b[3 * k + i % 3], 0));
    return mul([t.s, 0, t.cx, 0, t.s, t.cy, 0, 0, 1], mul(h, [1 / f.s, 0, -f.cx / f.s, 0, 1 / f.s, -f.cy / f.s, 0, 0, 1]));
  }
  const project = (H, x, y) => {
    const w = H[6] * x + H[7] * y + H[8];
    return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
  };
  const registrationError = (H, from, to) =>
    from.reduce((s, p, i) => { const q = project(H, p[0], p[1]); return s + Math.hypot(q[0] - to[i][0], q[1] - to[i][1]); }, 0) / from.length;

  // Resamples the thermal grid onto the RGB grid. H maps RGB pixels to thermal pixels. Outside is NaN.
  function register(th, tw, thh, H, w, h) {
    const out = new Float32Array(w * h).fill(NaN);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const [u, v] = project(H, x, y);
      if (!(u >= 0 && v >= 0 && u <= tw - 1 && v <= thh - 1)) continue;
      const x0 = Math.min(u | 0, tw - 2), y0 = Math.min(v | 0, thh - 2), a = u - x0, b = v - y0, i = y0 * tw + x0;
      out[y * w + x] = (th[i] * (1 - a) + th[i + 1] * a) * (1 - b) + (th[i + tw] * (1 - a) + th[i + tw + 1] * a) * b;
    }
    return out;
  }

  // Otsu threshold over values in [lo, hi].
  function otsu(values, lo, hi) {
    const B = 256, hist = new Float64Array(B);
    for (const v of values) hist[Math.max(0, Math.min(B - 1, ((v - lo) / (hi - lo) * B) | 0))]++;
    let sum = 0, sumB = 0, wB = 0, best = -1, at = 0;
    for (let i = 0; i < B; i++) sum += i * hist[i];
    for (let i = 0; i < B; i++) {
      wB += hist[i]; const wF = values.length - wB;
      if (!wB || !wF) continue;
      sumB += i * hist[i];
      const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
      if (between > best) { best = between; at = i; }
    }
    return lo + (at + 1) / B * (hi - lo);
  }

  // Excess-green index + Otsu. The 0.05 floor stops Otsu splitting a frame that holds no leaf.
  function canopyMask(rgba, w, h) {
    const exg = new Float32Array(w * h);
    for (let i = 0; i < exg.length; i++) {
      const r = rgba[4 * i], g = rgba[4 * i + 1], b = rgba[4 * i + 2], s = r + g + b;
      exg[i] = s > 30 ? (2 * g - r - b) / s : 0;
    }
    const t = Math.max(0.05, otsu(exg, -0.5, 1));
    return Uint8Array.from(exg, v => +(v > t));
  }

  // Square erosion, done as two 1-D passes; pixels outside the frame count as background.
  function erode(mask, w, h, r) {
    if (r < 1) return mask;
    const pass = (src, n, lines, step, stride) => {
      const out = new Uint8Array(src.length);
      for (let l = 0; l < lines; l++) {
        let run = 0;
        for (let i = 0; i < n; i++) {
          run = src[l * stride + i * step] ? run + 1 : 0;
          if (run >= 2 * r + 1) out[l * stride + (i - r) * step] = 1;
        }
      }
      return out;
    };
    return pass(pass(mask, w, h, 1, w), h, w, w, 1);
  }

  const iou = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += a[k] & b[k]; u += a[k] | b[k]; } return u ? i / u : 0; };
  const quantile = (sorted, q) => { const p = (sorted.length - 1) * q, i = p | 0; return sorted[i] + (p - i) * ((sorted[i + 1] ?? sorted[i]) - sorted[i]); };

  function stats(temp, mask) {
    const v = [];
    for (let i = 0; i < temp.length; i++) if ((!mask || mask[i]) && Number.isFinite(temp[i])) v.push(temp[i]);
    if (!v.length) return null;
    v.sort((a, b) => a - b);
    return { n: v.length, mean: v.reduce((s, x) => s + x, 0) / v.length, p10: quantile(v, 0.1), p50: quantile(v, 0.5), p90: quantile(v, 0.9) };
  }

  const cwsi = (tc, wet, dry) => {
    if (!(dry > wet)) throw new Error('The dry reference must be warmer than the wet reference.');
    return Math.max(0, Math.min(1, (tc - wet) / (dry - wet)));
  };

  // Index of the capture that completes two consecutive readings above the threshold, or -1.
  // `start` is the first capture after water stops: an earlier alert is luck, not early warning.
  function firstAlert(series, threshold, start = 0) {
    let run = 0;
    for (let i = start; i < series.length; i++) { run = series[i] > threshold ? run + 1 : 0; if (run >= 2) return i; }
    return -1;
  }

  // Lead time per dry plant and false alarms per well-watered plant-day.
  // plants: [{ watered, hours: [], day: [], score: [], start: capture index, symptom: capture index or -1 }]
  function evaluate(plants, threshold) {
    const leads = []; let missed = 0, days = 0, falseDays = 0;
    for (const p of plants) {
      if (p.watered) {
        const bad = new Set();
        p.score.forEach((s, i) => { if (i && s > threshold && p.score[i - 1] > threshold) bad.add(p.day[i]); });
        days += new Set(p.day).size; falseDays += bad.size;
      } else if (p.symptom >= 0) {
        const a = firstAlert(p.score, threshold, p.start);
        if (a < 0 || a >= p.symptom) missed++; else leads.push(p.hours[p.symptom] - p.hours[a]);
      }
    }
    leads.sort((a, b) => a - b);
    // Missed plants count as zero hours, so skipping hard plants cannot raise the median.
    const all = [...Array(missed).fill(0), ...leads];
    return { median: all.length ? quantile(all, 0.5) : 0, q1: all.length ? quantile(all, 0.25) : 0, q3: all.length ? quantile(all, 0.75) : 0,
      caught: leads.length, total: all.length, falseAlarm: days ? falseDays / days : 0 };
  }

  // Lowest threshold on the grid that keeps false alarms at or below `limit`.
  function chooseThreshold(plants, grid, limit = 0.1) {
    return [...grid].sort((a, b) => a - b).find(t => evaluate(plants, t).falseAlarm <= limit) ?? Math.max(...grid);
  }

  // Thermal grid from text: rows of °C separated by comma, semicolon, tab or space.
  function parseThermalCsv(text) {
    const rows = text.trim().split(/\r?\n/).map(l => l.trim().split(/[,;\t ]+/).filter(s => s !== '').map(Number));
    const w = rows[0].length;
    if (rows.length < 2 || w < 2 || rows.some(r => r.length !== w)) throw new Error('Every row of the thermal file needs the same number of temperatures.');
    if (rows.some(r => r.some(v => !Number.isFinite(v)))) throw new Error('The thermal file has a value that is not a number. Remove any header row.');
    const data = Float32Array.from(rows.flat());
    if (data.some(v => v < -40 || v > 150)) throw new Error('Temperatures must be in °C, between -40 and 150.');
    return { data, w, h: rows.length };
  }

  return { vpd, homography, project, registrationError, register, otsu, canopyMask, erode, iou, stats, cwsi, firstAlert, evaluate, chooseThreshold, parseThermalCsv };
})();
if (typeof module !== 'undefined') module.exports = Pipeline;
