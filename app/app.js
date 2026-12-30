(() => {
  const $ = id => document.getElementById(id), P = Pipeline, S = Simulate;
  const f1 = v => v.toFixed(1), signed = v => (v < 0 ? '−' : '+') + Math.abs(v).toFixed(1);
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

  /* Thermal colours: dark violet is cool, pale yellow is hot. */
  const STOPS = [[24, 6, 60], [90, 20, 130], [188, 42, 112], [244, 110, 44], [255, 200, 60], [255, 248, 214]];
  const heat = t => { const p = Math.max(0, Math.min(1, t)) * (STOPS.length - 1), i = Math.min(p | 0, STOPS.length - 2); return STOPS[i].map((c, k) => c + (STOPS[i + 1][k] - c) * (p - i)); };
  function paint(ctx, temp, w, h, lo, hi, mask) {
    const img = ctx.createImageData(w, h);
    for (let i = 0; i < temp.length; i++) {
      if (!Number.isFinite(temp[i]) || (mask && !mask[i])) continue;
      const c = heat((temp[i] - lo) / (hi - lo)); img.data.set([c[0], c[1], c[2], 255], 4 * i);
    }
    ctx.putImageData(img, 0, 0);
  }
  // Trim this many photo pixels from the mask: two thermal pixels at the current alignment.
  const margin = (H, w, h) => { const a = P.project(H, w / 2, h / 2), b = P.project(H, w / 2 + 1, h / 2); return Math.max(1, Math.min(15, Math.round(2 / Math.hypot(a[0] - b[0], a[1] - b[1])))); };

  /* ---- Views ---- */
  const views = ['monitor', 'images', 'results', 'method'];
  function route(first) {
    const v = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'monitor';
    views.forEach(id => { $(id).hidden = id !== v; });
    document.querySelectorAll('nav a').forEach(a => a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    if (first !== true) { stop(); scrollTo(0, 0); $('main').focus({ preventScroll: true }); }
  }

  /* ---- Live demo ---- */
  const T = S.trial(), cal = S.calibrationPoints(), H = P.homography(cal.rgb, cal.thermal);
  const GRID = Array.from({ length: 91 }, (_, i) => +(0.05 + i / 100).toFixed(2));
  const when = k => `Day ${T.captures[k].day + 1}, ${T.captures[k].hour}:00`;
  let plant = T.plants[26], k = 0, layer = 'lens', threshold = P.chooseThreshold(T.plants, GRID), lens = [262, 150], frame, timer;
  const R = 66;

  function measure() {
    const s = S.scene(T, plant, k), reg = P.register(s.thermal, s.tw, s.th, H, s.w, s.h), mask = P.erode(P.canopyMask(s.rgba, s.w, s.h), s.w, s.h, margin(H, s.w, s.h));
    const card = ([x, y, w, h]) => { const m = new Uint8Array(s.w * s.h); for (let j = y + 8; j < y + h - 8; j++) for (let i = x + 8; i < x + w - 8; i++) m[j * s.w + i] = 1; return P.stats(reg, m).mean; };
    const tc = P.stats(reg, mask).mean, wet = card(S.REF.wet), dry = card(S.REF.dry), c = T.captures[k];
    return { ...s, reg, mask, tc, cwsi: P.cwsi(tc, wet, dry), dt: tc - c.ta, vpd: P.vpd(c.ta, c.rh), lo: wet - 1, hi: dry + 2 };
  }
  function drawHeat() {
    const ctx = $('heat').getContext('2d'); ctx.clearRect(0, 0, 480, 360);
    const ring = $('ring'); ring.hidden = layer !== 'lens';
    const buf = drawHeat.buf ??= Object.assign(document.createElement('canvas'), { width: 480, height: 360 }), b = buf.getContext('2d');
    b.clearRect(0, 0, 480, 360);
    if (layer === 'raw') {
      const small = drawHeat.small ??= Object.assign(document.createElement('canvas'), { width: S.TW, height: S.TH });
      paint(small.getContext('2d'), frame.thermal, S.TW, S.TH, frame.lo, frame.hi); ctx.globalAlpha = .72; ctx.drawImage(small, 0, 0, 480, 360); ctx.globalAlpha = 1; return;
    }
    paint(b, frame.reg, 480, 360, frame.lo, frame.hi, layer === 'leaf' ? frame.mask : null);
    if (layer === 'lens') {
      ctx.save(); ctx.beginPath(); ctx.arc(lens[0], lens[1], R, 0, 7); ctx.clip(); ctx.drawImage(buf, 0, 0); ctx.restore();
      ring.style.left = lens[0] / 4.8 + '%'; ring.style.top = lens[1] / 3.6 * ($('photo').clientHeight / ($('photo').parentElement.clientHeight || 1)) + '%'; ring.style.width = 2 * R / 4.8 + '%';
    } else ctx.drawImage(buf, 0, 0);
  }
  const alertAt = p => P.firstAlert(p.score, threshold, p.start);
  function render() {
    frame = measure();
    $('photo').getContext('2d').putImageData(new ImageData(frame.rgba, 480, 360), 0, 0); drawHeat();
    const a = alertAt(plant), alerted = a >= 0 && k >= a, wilted = plant.symptom >= 0 && k >= plant.symptom;
    $('headline').textContent = wilted ? 'Now the leaves show it too.' : alerted && plant.watered ? 'A false alarm.' : alerted ? 'Looks healthy. Already short of water.' : 'This pot is cooling itself normally.';
    const lead = a >= 0 && plant.symptom > a ? plant.hours[plant.symptom] - plant.hours[a] : 0;
    $('substory').textContent = wilted ? (lead ? `${plant.name} wilted ${lead} hours after the thermal alert.` : `${plant.name} wilted with no earlier alert at this threshold.`)
      : alerted && plant.watered ? `${plant.name} is well watered, yet its readings crossed the threshold twice in a row.`
      : alerted ? `${plant.name} has warm leaves, so its stomata are closing. Irrigate now, before it wilts.`
      : `${plant.name} is ${plant.watered ? 'watered every day' : `in the group that stops getting water on day ${plant.cohort === 'A' ? 1 : 3}`}. ${plant.watered ? 'Its leaves should stay cool.' : 'Move through the days to watch it warm up.'}`;
    $('photo').setAttribute('aria-label', `${plant.name}, ${when(k)}. ${$('headline').textContent}`);
    $('r-tc').textContent = f1(frame.tc) + ' °C'; $('r-dt').textContent = signed(frame.dt) + ' °C'; $('r-cwsi').textContent = frame.cwsi.toFixed(2); $('r-vpd').textContent = f1(frame.vpd) + ' kPa';
    $('s-lo').textContent = f1(frame.lo) + ' °C'; $('s-hi').textContent = f1(frame.hi) + ' °C';
    $('time').value = k; $('time-label').textContent = when(k); $('time').setAttribute('aria-valuetext', when(k));
    chart(a); pots();
  }

  function chart(a) {
    const W = 760, HH = 300, L = 40, B = 34, TOP = 34, RIGHT = 14, n = plant.score.length;
    const x = i => L + (plant.hours[i] - 10) / (plant.hours[n - 1] - 10) * (W - L - RIGHT), y = v => TOP + (1 - v) * (HH - TOP - B);
    const early = !plant.watered && a >= 0 && a < plant.symptom;
    $('chart-title').textContent = early ? `${plant.name}: warned ${plant.hours[plant.symptom] - plant.hours[a]} hours before wilting` : `${plant.name}: stress index over 12 days`;
    const mark = (i, text, up, end) => `<circle cx="${x(i)}" cy="${y(plant.score[i])}" r="6" fill="${up ? '#d4511e' : '#32164d'}" stroke="#fff" stroke-width="2"/><line x1="${x(i)}" x2="${x(i)}" y1="20" y2="${y(plant.score[i]) - 8}" stroke="#5c4a70"/><text class="strong" x="${x(i) + (end ? -6 : 6)}" y="14" text-anchor="${end ? 'end' : 'start'}">${text}</text>`;
    $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${HH}" role="img" aria-label="Line chart of CWSI for ${plant.name}. ${$('chart-title').textContent}.">
      ${early ? `<rect x="${x(a)}" y="${TOP}" width="${x(plant.symptom) - x(a)}" height="${HH - TOP - B}" fill="#ffcb3c" opacity=".32"/>` : ''}
      ${[0, .5, 1].map(v => `<line x1="${L}" x2="${W - RIGHT}" y1="${y(v)}" y2="${y(v)}" stroke="#d9d4e3"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
      ${[0, 2, 4, 6, 8, 10].map(d => `<text x="${x(d * 2)}" y="${HH - 8}" text-anchor="middle">Day ${d + 1}</text>`).join('')}
      <line x1="${L}" x2="${W - RIGHT}" y1="${y(threshold)}" y2="${y(threshold)}" stroke="#5c4a70" stroke-width="1.5" stroke-dasharray="6 4"/><text x="${W - RIGHT}" y="${y(threshold) + (plant.watered ? -8 : 18)}" text-anchor="end">Threshold ${threshold.toFixed(2)}</text>
      <polyline points="${plant.score.map((v, i) => x(i) + ',' + y(v)).join(' ')}" fill="none" stroke="${plant.watered ? '#2a6fb0' : '#d4511e'}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${a >= 0 ? mark(a, plant.watered ? 'False alarm' : 'Alert', true, false) : ''}${plant.symptom >= 0 ? mark(plant.symptom, 'Wilting visible', false, plant.symptom > 18) : ''}
      <line id="now" x1="${x(k)}" x2="${x(k)}" y1="${TOP}" y2="${HH - B}" stroke="#32164d" stroke-width="1"/><circle cx="${x(k)}" cy="${y(plant.score[k])}" r="4" fill="#32164d" stroke="#fff" stroke-width="2"/></svg>`;
    const svg = $('chart').firstChild, at = e => { const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) / b.width * W; let m = 0; for (let i = 0; i < n; i++) if (Math.abs(x(i) - px) < Math.abs(x(m) - px)) m = i; return m; };
    svg.onpointermove = e => { const i = at(e); tip(e, `${when(i)}\nCWSI ${plant.score[i].toFixed(2)}`); }; svg.onpointerleave = () => { $('tip').hidden = true; };
    svg.onclick = e => { k = at(e); render(); };
    $('chart-table').replaceChildren(table(['Capture', 'CWSI', 'Leaf minus air, °C', 'Wilting visible'], plant.score.map((v, i) => [when(i), v.toFixed(2), signed(plant.dt[i] + T.captures[i].offset), plant.symptom >= 0 && i >= plant.symptom ? 'Yes' : 'No'])));
  }
  function tip(e, text) { const t = $('tip'); t.hidden = false; t.textContent = text; t.style.left = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8) + 'px'; t.style.top = e.clientY - t.offsetHeight - 10 + 'px'; }
  const table = (head, rows) => el('table', {}, el('thead', {}, el('tr', {}, ...head.map(h => el('th', { scope: 'col', textContent: h })))), el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', { textContent: c }))))));

  function pots() {
    if (!$('pots').children.length) T.plants.forEach(p => { const b = el('button', { type: 'button', textContent: p.id + 1 }); b.onclick = () => { plant = p; render(); $('monitor').scrollIntoView(); }; $('pots').append(b); });
    T.plants.forEach((p, i) => {
      const b = $('pots').children[i], c = heat(.12 + p.score[k] * .8), a = alertAt(p), al = a >= 0 && k >= a, w = p.symptom >= 0 && k >= p.symptom;
      b.style.backgroundColor = `rgb(${c.map(Math.round)})`; b.style.color = c[0] * .3 + c[1] * .59 + c[2] * .11 > 125 ? '#32164d' : '#fff';
      b.className = (al ? 'alert ' : '') + (w ? 'wilt' : ''); b.setAttribute('aria-pressed', p === plant);
      b.setAttribute('aria-label', `${p.name}, ${p.watered ? 'watered' : 'water withheld'}, CWSI ${p.score[k].toFixed(2)}${al ? ', alert raised' : ''}${w ? ', wilting visible' : ''}`);
    });
  }
  function outcome() {
    const r = P.evaluate(T.plants, threshold), pct = v => Math.round(v * 100) + '%';
    $('threshold').value = threshold; $('t-out').textContent = threshold.toFixed(2);
    $('o-lead').textContent = Math.round(r.median);
    $('o-rest').textContent = `${r.caught} of ${r.total} dry pots caught before wilting. False alarms on ${pct(r.falseAlarm)} of watered pot-days${r.falseAlarm > .1 ? ', above the 10% limit' : ''}.`;
    // The same rule on leaf-minus-air temperature, which keeps the sensor's offset.
    const raw = T.plants.map(p => ({ ...p, score: p.dt.map((v, i) => v + T.captures[i].offset) })), g = Array.from({ length: 141 }, (_, i) => -6 + i / 10), t = P.chooseThreshold(raw, g), q = P.evaluate(raw, t);
    $('o-compare').textContent = `For comparison, leaf minus air temperature without reference cards gives ${Math.round(q.median)} hours within the 10% limit, because a cheap sensor's offset does not cancel. Both thresholds are set on these same simulated pots.`;
  }
  function stop() { clearInterval(timer); timer = 0; $('play').textContent = 'Play the dry-down'; }
  $('play').onclick = () => { if (timer) return stop(); if (k === 23) k = 0; $('play').textContent = 'Pause'; render(); timer = setInterval(() => { if (k >= 23) return stop(); k++; render(); }, 650); };
  $('time').oninput = e => { stop(); k = +e.target.value; render(); };
  $('threshold').oninput = e => { threshold = +e.target.value; render(); outcome(); };
  $('best').onclick = () => { threshold = P.chooseThreshold(T.plants, GRID); render(); outcome(); };
  document.querySelectorAll('[name=layer]').forEach(i => { i.onchange = () => { layer = i.value; drawHeat(); }; });
  const clampLens = (x, y) => { lens = [Math.max(0, Math.min(480, x)), Math.max(0, Math.min(360, y))]; drawHeat(); };
  $('photo').onpointermove = $('photo').onpointerdown = e => { if (layer !== 'lens') return; const b = $('photo').getBoundingClientRect(); clampLens((e.clientX - b.left) / b.width * 480, (e.clientY - b.top) / b.height * 360); };
  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  $('photo').onkeydown = e => { const d = ARROWS[e.key]; if (d && layer === 'lens') { e.preventDefault(); clampLens(lens[0] + 12 * d[0], lens[1] + 12 * d[1]); } };
  addEventListener('resize', () => frame && drawHeat());

  /* ---- Your images ---- */
  const up = { rgb: null, th: null, a: [], b: [], cur: { 'p-rgb': null, 'p-th': null } };
  const say = (m, bad) => { $('up-msg').textContent = m; $('up-msg').className = bad ? 'bad' : ''; };
  const range = d => { const s = Float32Array.from(d).sort(); return [s[s.length * .01 | 0], Math.max(s[s.length * .99 | 0], s[0] + .1)]; };
  function drawPair() {
    $('align').hidden = !(up.rgb && up.th); $('up-out').hidden = true;
    if ($('align').hidden) return;
    const { rgb, th } = up, c1 = $('p-rgb'), c2 = $('p-th');
    c1.width = rgb.width; c1.height = rgb.height; c1.getContext('2d').putImageData(rgb, 0, 0);
    const small = el('canvas', { width: th.w, height: th.h }); paint(small.getContext('2d'), th.data, th.w, th.h, ...range(th.data));
    c2.width = 640; c2.height = Math.round(640 * th.h / th.w); c2.getContext('2d').drawImage(small, 0, 0, c2.width, c2.height);
    for (const [c, pts, sc] of [[c1, up.a, 1], [c2, up.b, 640 / th.w]]) {
      const x = c.getContext('2d'); x.font = '600 18px sans-serif'; x.lineWidth = 3;
      pts.forEach(([u, v], i) => { x.beginPath(); x.arc(u * sc, v * sc, 7, 0, 7); x.strokeStyle = '#32164d'; x.fillStyle = '#ffcb3c'; x.fill(); x.stroke(); x.strokeStyle = '#fff'; x.strokeText(i + 1, u * sc + 11, v * sc + 6); x.fillStyle = '#32164d'; x.fillText(i + 1, u * sc + 11, v * sc + 6); });
      const cur = up.cur[c.id]; if (cur && document.activeElement === c) { x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(cur[0] - 14, cur[1]); x.lineTo(cur[0] + 14, cur[1]); x.moveTo(cur[0], cur[1] - 14); x.lineTo(cur[0], cur[1] + 14); x.stroke(); }
    }
    $('p-count').textContent = up.a.length > up.b.length ? `Now click spot ${up.a.length} in the thermal image.` : `${up.b.length} spot${up.b.length === 1 ? '' : 's'} matched.`;
  }
  function addPoint(id, x, y) {
    const first = id === 'p-rgb';
    if (first === up.a.length > up.b.length) return say(first ? 'Click the matching spot in the thermal image next.' : 'Click a spot in the photo first.', true);
    say(''); first ? up.a.push([x, y]) : up.b.push([x * up.th.w / 640, y * up.th.w / 640]); drawPair();
  }
  for (const id of ['p-rgb', 'p-th']) {
    const c = $(id);
    c.onclick = e => { const b = c.getBoundingClientRect(); addPoint(id, (e.clientX - b.left) / b.width * c.width, (e.clientY - b.top) / b.height * c.height); };
    c.onkeydown = e => { const p = up.cur[id] ??= [c.width / 2, c.height / 2], d = ARROWS[e.key]; if (d) { e.preventDefault(); p[0] = Math.max(0, Math.min(c.width, p[0] + d[0] * 8)); p[1] = Math.max(0, Math.min(c.height, p[1] + d[1] * 8)); drawPair(); } else if (e.key === 'Enter') { e.preventDefault(); addPoint(id, ...p); } };
  }
  $('p-clear').onclick = () => { up.a = []; up.b = []; say(''); drawPair(); };
  $('f-rgb').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const b = await createImageBitmap(f), s = Math.min(1, 800 / b.width), c = el('canvas', { width: Math.round(b.width * s), height: Math.round(b.height * s) }), x = c.getContext('2d'); x.drawImage(b, 0, 0, c.width, c.height); up.rgb = x.getImageData(0, 0, c.width, c.height); up.a = []; up.b = []; say(`Photo loaded: ${f.name}`); }
    catch { up.rgb = null; say('That photo could not be opened. Use a JPG or PNG file.', true); }
    drawPair();
  };
  $('f-th').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { up.th = P.parseThermalCsv(await f.text()); up.a = []; up.b = []; say(`Thermal file loaded: ${up.th.w} × ${up.th.h} readings`); } catch (err) { up.th = null; say(err.message, true); }
    drawPair();
  };
  $('sample').onclick = () => {
    const p = T.plants[26], i = alertAt(p) > 0 ? alertAt(p) : 10, s = S.scene(T, p, i), c = T.captures[i];
    up.rgb = new ImageData(s.rgba, s.w, s.h); up.th = { data: s.thermal, w: s.tw, h: s.th }; up.a = cal.rgb.map(q => [...q]); up.b = cal.thermal.map(q => [...q]);
    $('f-ta').value = f1(c.ta); $('f-rh').value = Math.round(c.rh); $('f-wet').value = f1(c.wet + c.offset); $('f-dry').value = f1(c.dry + c.offset); $('f-rgb').value = ''; $('f-th').value = '';
    drawPair(); say('Simulated pair loaded with six matched spots. Choose “Measure the plant”.');
  };
  $('up').onsubmit = e => {
    e.preventDefault();
    if (!up.rgb || !up.th) return say(!up.rgb ? 'Add a colour photo first.' : 'Add the thermal file first.', true);
    if (up.a.length !== up.b.length) return say('The last spot has no match yet. Click it in the thermal image, or clear the points.', true);
    if (up.a.length > 0 && up.a.length < 4) return say(`Match ${4 - up.a.length} more, or clear the points to stretch the image instead.`, true);
    const wet = $('f-wet').value, dry = $('f-dry').value;
    if ((wet === '') !== (dry === '')) return say('CWSI needs both references. Fill in both or leave both empty.', true);
    try {
      const { width: w, height: h, data } = up.rgb, th = up.th, matched = up.a.length >= 4;
      const M = matched ? P.homography(up.a, up.b) : [(th.w - 1) / (w - 1), 0, 0, 0, (th.h - 1) / (h - 1), 0, 0, 0, 1];
      const reg = P.register(th.data, th.w, th.h, M, w, h), mask = P.erode(P.canopyMask(data, w, h), w, h, margin(M, w, h)), st = P.stats(reg, mask);
      if (!st || st.n < 50) return say('No leaf area was found in the overlap of the two images. Check the matched spots, or use a photo with visible green leaves.', true);
      const ta = +$('f-ta').value, rows = [['Leaf temperature', f1(st.mean) + ' °C'], ['Leaf minus air', signed(st.mean - ta) + ' °C'], ['Air dryness (VPD)', f1(P.vpd(ta, +$('f-rh').value)) + ' kPa'], ['Coolest to hottest leaf area', `${f1(st.p10)} to ${f1(st.p90)} °C`]];
      if (wet !== '') rows.push(['Stress index (CWSI)', P.cwsi(st.mean, +wet, +dry).toFixed(2)]);
      if (matched) rows.push(['Alignment error', P.registrationError(M, up.a, up.b).toFixed(2) + ' thermal px']);
      const c = $('o-img'); c.width = w; c.height = h; const x = c.getContext('2d'), over = el('canvas', { width: w, height: h });
      x.putImageData(up.rgb, 0, 0); paint(over.getContext('2d'), reg, w, h, st.p10 - 1, st.p90 + 1, mask); x.drawImage(over, 0, 0);
      $('up-head').textContent = `The leaves average ${f1(st.mean)} °C`;
      $('up-read').replaceChildren(...rows.map(([a, b]) => el('div', {}, el('dt', { textContent: a }), el('dd', { textContent: b }))));
      $('up-note').textContent = (matched ? '' : 'The images were stretched to fit, not aligned, so soil may be mixed in. Match four spots for a cleaner reading. ') + (wet === '' ? 'Add wet and dry reference temperatures to get CWSI. ' : '') + 'One capture is not enough to raise an alert; the rule needs two in a row.';
      say(''); $('up-out').hidden = false; $('up-out').scrollIntoView({ block: 'nearest' });
    } catch (err) { say(err.message, true); }
  };

  /* ---- Results from the Kaggle notebook ---- */
  function results() {
    const box = $('results-body'), D = window.RESULTS;
    if (!D || !Array.isArray(D.methods) || !D.methods.length) {
      box.append(el('h1', { textContent: 'No results yet' }), el('p', { className: 'lede', textContent: 'This page fills in only from a real training run. Simulated numbers never appear here.' }),
        el('ol', { className: 'plain' }, ...['Create a notebook on kaggle.com and import kaggle/train.ipynb from this folder.', 'In the notebook settings, turn on Internet and choose a GPU if you have one, then use Save Version with Save & Run All.', 'Download results.js from the notebook output.', 'Put it in the app folder, replacing the empty results.js, and reload this page.'].map(t => el('li', { textContent: t }))));
      return;
    }
    const num = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '—', m = D.methods, top = Math.max(...m.map(r => r.lead_h || 0), 1), ok = m.filter(r => r.false_alarm <= 0.1), best = (ok.length ? ok : m).reduce((a, b) => (b.lead_h > a.lead_h ? b : a)), ours = m.find(r => r.proposed);
    box.append(el('h1', { textContent: ok.length ? `${best.name} warned earliest: ${num(best.lead_h, 0)} hours` : 'No method stayed within 10% false alarms' }), el('p', { className: 'lede', textContent: `Median time from alert to visible leaf shrinkage, on plants the models never saw. ${D.dataset}, ${D.plants} plants, run on ${D.date}.` }));
    if (ours && ours !== best) box.append(el('p', { textContent: `The proposed model did not win. Its median lead was ${num(ours.lead_h, 0)} hours with ${Math.round(ours.false_alarm * 100)}% false alarms, and it caught ${ours.caught} of ${ours.dry_plants} dry plants early.` }));
    box.append(el('p', { textContent: `The headline compares only methods with 10% false alarms or fewer: ${ok.length} of ${m.length} here. Alert limits were set on separate plants, so the rate on test plants can be higher. A plant with no early alert counts as 0 hours.${m.every(r => r.lead_lo === 0) ? ' Every 95% interval starts at 0 hours, so this run does not prove that any method warns early.' : ''}` }));
    const bars = el('div', { className: 'bars' });
    m.forEach(r => { const b = el('div', { className: r.proposed ? 'ours' : '' }, el('span', { textContent: num(r.lead_h, 0) + ' h' })); b.style.width = (r.lead_h || 0) / top * 100 + '%'; bars.append(el('span', { textContent: r.name }), el('div', { className: 'track' }, b)); });
    box.append(bars, el('div', { className: 'scroll' }, table(['Method', 'Lead time, h', '95% interval', 'Caught early', 'False alarms', 'AUROC', 'Macro-F1', 'ECE'],
      m.map(r => [r.name, num(r.lead_h, 0), `${num(r.lead_lo, 0)} to ${num(r.lead_hi, 0)}`, `${r.caught} of ${r.dry_plants}`, Number.isFinite(r.false_alarm) ? Math.round(r.false_alarm * 100) + '%' : '—', num(r.auroc), num(r.macro_f1), num(r.ece)]))));
    (D.notes || []).forEach(t => box.append(el('p', { textContent: t })));
  }

  const ramp = $('ramp').getContext('2d'); for (let i = 0; i < 200; i++) { ramp.fillStyle = `rgb(${heat(i / 199).map(Math.round)})`; ramp.fillRect(i, 0, 1, 1); }
  k = Math.min(23, alertAt(plant) + 1);
  addEventListener('hashchange', route); route(true); render(); outcome(); results();
})();
