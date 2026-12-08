'use strict';
/* ══════════════════════════════════════════════════════════════
   filters.js — коррекция и эффекты (работают с активным слоем,
   учитывают выделение через маску)
   ══════════════════════════════════════════════════════════════ */

/* применяет renderFn к активному слою с учётом выделения */
function applyToActiveLayer(name, renderFn){
  if (!App.doc){ setStatus('Нет документа'); return; }
  const l = activeLayer();
  const temp = mkCanvas(App.doc.width, App.doc.height);
  renderFn(temp.getContext('2d'), temp);
  maskTemp(temp);
  l.canvas.getContext('2d').drawImage(temp, 0, 0);
  pushHistory(name);
  if (typeof refreshThumbs === 'function') refreshThumbs();
  requestRender();
}

/* попиксельная операция: fn(r,g,b,a) → [r,g,b,a] */
function pixelOp(name, fn){
  applyToActiveLayer(name, (tc, temp) => {
    const l = activeLayer();
    const src = l.canvas.getContext('2d').getImageData(0, 0, temp.width, temp.height);
    const out = tc.createImageData(temp.width, temp.height);
    const s = src.data, o = out.data;
    for (let i = 0; i < s.length; i += 4){
      const r = fn(s[i], s[i + 1], s[i + 2], s[i + 3]);
      o[i] = r[0]; o[i + 1] = r[1]; o[i + 2] = r[2]; o[i + 3] = r[3];
    }
    tc.putImageData(out, 0, 0);
  });
}

/* цветовая коррекция, альфа не трогаем */
function colorOp(name, fn){
  pixelOp(name, (r, g, b, a) => {
    const v = fn(r, g, b);
    return [clamp(Math.round(v[0]), 0, 255), clamp(Math.round(v[1]), 0, 255),
            clamp(Math.round(v[2]), 0, 255), a];
  });
}

/* ── RGB ↔ HSL ── */
function rgbToHsl(r, g, b){
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  const d = max - min;
  if (d > 0){
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return [h, s, l];
}

function hslToRgb(h, s, l){
  h = ((h % 360) + 360) % 360 / 360;
  if (s === 0){ const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const t = (x) => {
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [Math.round(t(h + 1 / 3) * 255), Math.round(t(h) * 255), Math.round(t(h - 1 / 3) * 255)];
}

/* ── коррекция ── */
function adjBrightnessContrast(bright, contrast){
  const add = bright * 2.55;
  const c = contrast * 2.55;
  const k = (259 * (c + 255)) / (255 * (259 - c));
  colorOp('Яркость/Контраст', (r, g, b) => [
    (r - 128) * k + 128 + add,
    (g - 128) * k + 128 + add,
    (b - 128) * k + 128 + add,
  ]);
}

function adjLevels(inBlack, inWhite, gamma){
  if (inWhite <= inBlack) inWhite = inBlack + 1;
  const invG = 1 / gamma;
  colorOp('Уровни', (r, g, b) => {
    const f = (v) => {
      if (v <= inBlack) return 0;
      if (v >= inWhite) return 255;
      return Math.pow((v - inBlack) / (inWhite - inBlack), invG) * 255;
    };
    return [f(r), f(g), f(b)];
  });
}

function adjHueSaturation(hue, sat, light){
  colorOp('Тон/Насыщенность', (r, g, b) => {
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToRgb(h + hue, clamp(s + sat / 100, 0, 1), clamp(l + light / 100, 0, 1));
  });
}

function adjColorBalance(dr, dg, db){
  colorOp('Баланс цвета', (r, g, b) => [r + dr, g + dg, b + db]);
}

function adjPosterize(n){
  const q = 255 / (n - 1);
  colorOp('Постеризация', (r, g, b) => [
    Math.round(Math.round(r / q) * q),
    Math.round(Math.round(g / q) * q),
    Math.round(Math.round(b / q) * q),
  ]);
}

function adjThreshold(t){
  colorOp('Порог', (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const v = lum >= t ? 255 : 0;
    return [v, v, v];
  });
}

function adjInvert(){ colorOp('Инверсия', (r, g, b) => [255 - r, 255 - g, 255 - b]); }
function adjGrayscale(){
  colorOp('Чёрно-белый', (r, g, b) => {
    const v = 0.299 * r + 0.587 * g + 0.114 * b;
    return [v, v, v];
  });
}
function adjSepia(){
  colorOp('Сепия', (r, g, b) => [
    0.393 * r + 0.769 * g + 0.189 * b,
    0.349 * r + 0.686 * g + 0.168 * b,
    0.272 * r + 0.534 * g + 0.131 * b,
  ]);
}

/* ── свёртка 3×3 ── */
function convolve3x3(name, kernel, offset){
  applyToActiveLayer(name, (tc, temp) => {
    const l = activeLayer();
    const w = temp.width, h = temp.height;
    const src = l.canvas.getContext('2d').getImageData(0, 0, w, h);
    const s = src.data;
    const out = tc.createImageData(w, h);
    const o = out.data;
    for (let y = 0; y < h; y++){
      for (let x = 0; x < w; x++){
        const i = (y * w + x) * 4;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1){
          o[i] = s[i]; o[i + 1] = s[i + 1]; o[i + 2] = s[i + 2]; o[i + 3] = s[i + 3];
          continue;
        }
        for (let ch = 0; ch < 3; ch++){
          let sum = 0, ki = 0;
          for (let dy = -1; dy <= 1; dy++){
            for (let dx = -1; dx <= 1; dx++){
              sum += s[((y + dy) * w + (x + dx)) * 4 + ch] * kernel[ki++];
            }
          }
          o[i + ch] = clamp(Math.round(sum + offset), 0, 255);
        }
        o[i + 3] = s[i + 3];
      }
    }
    tc.putImageData(out, 0, 0);
  });
}

function fxSharpen(){ convolve3x3('Резкость', [0, -1, 0, -1, 5, -1, 0, -1, 0], 0); }
function fxEmboss(){ convolve3x3('Тиснение', [-2, -1, 0, -1, 1, 1, 0, 1, 2], 128); }
function fxEdges(){ convolve3x3('Выделение краёв', [-1, -1, -1, -1, 8, -1, -1, -1, -1], 0); }

function fxBlur(radius){
  if (radius <= 0){ setStatus('Радиус размытия должен быть больше 0'); return; }
  applyToActiveLayer('Размытие по Гауссу', (tc) => {
    const l = activeLayer();
    tc.filter = 'blur(' + radius + 'px)';
    tc.drawImage(l.canvas, 0, 0);
    tc.filter = 'none';
  });
}

function fxPixelate(block){
  applyToActiveLayer('Пикселизация', (tc, temp) => {
    const l = activeLayer();
    const sw = Math.max(1, Math.round(temp.width / block));
    const sh = Math.max(1, Math.round(temp.height / block));
    const small = mkCanvas(sw, sh);
    const sc = small.getContext('2d');
    sc.imageSmoothingEnabled = true;
    sc.drawImage(l.canvas, 0, 0, sw, sh);
    tc.imageSmoothingEnabled = false;
    tc.drawImage(small, 0, 0, temp.width, temp.height);
    tc.imageSmoothingEnabled = true;
  });
}

function fxNoise(amount){
  const a = amount * 2.55;
  applyToActiveLayer('Шум', (tc, temp) => {
    const l = activeLayer();
    const src = l.canvas.getContext('2d').getImageData(0, 0, temp.width, temp.height);
    const s = src.data;
    for (let i = 0; i < s.length; i += 4){
      if (s[i + 3] === 0) continue;
      const n = (Math.random() * 2 - 1) * a;
      s[i] = clamp(s[i] + n, 0, 255);
      s[i + 1] = clamp(s[i + 1] + n, 0, 255);
      s[i + 2] = clamp(s[i + 2] + n, 0, 255);
    }
    tc.putImageData(src, 0, 0);
  });
}

function fxVignette(strength){
  applyToActiveLayer('Виньетка', (tc, temp) => {
    const l = activeLayer();
    tc.drawImage(l.canvas, 0, 0);
    const cx = temp.width / 2, cy = temp.height / 2;
    const g = tc.createRadialGradient(cx, cy, Math.min(temp.width, temp.height) * 0.35, cx, cy, Math.hypot(cx, cy));
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,' + (strength / 100) + ')');
    tc.fillStyle = g;
    tc.fillRect(0, 0, temp.width, temp.height);
  });
}

/* ── новые фильтры v2.0 ── */

/* нерезкое маскирование: orig + k·(orig − blur) */
function fxUSM(radius, amount){
  applyToActiveLayer('Нерезкое маскирование', (tc, temp) => {
    const l = activeLayer();
    const w = temp.width, h = temp.height;
    const src = l.canvas.getContext('2d').getImageData(0, 0, w, h);
    const bl = mkCanvas(w, h);
    const bc = bl.getContext('2d');
    bc.filter = 'blur(' + radius + 'px)';
    bc.drawImage(l.canvas, 0, 0);
    bc.filter = 'none';
    const bd = bc.getImageData(0, 0, w, h);
    const s = src.data, b = bd.data;
    const out = tc.createImageData(w, h);
    const o = out.data;
    const k = amount / 100;
    for (let i = 0; i < s.length; i += 4){
      o[i] = clamp(Math.round(s[i] + k * (s[i] - b[i])), 0, 255);
      o[i + 1] = clamp(Math.round(s[i + 1] + k * (s[i + 1] - b[i + 1])), 0, 255);
      o[i + 2] = clamp(Math.round(s[i + 2] + k * (s[i + 2] - b[i + 2])), 0, 255);
      o[i + 3] = s[i + 3];
    }
    tc.putImageData(out, 0, 0);
  });
}

/* радиальное (зум) размытие: усреднение масштабированных копий */
function fxRadialBlur(strength){
  applyToActiveLayer('Радиальное размытие', (tc, temp) => {
    const l = activeLayer();
    const w = temp.width, h = temp.height;
    const n = 10;
    tc.drawImage(l.canvas, 0, 0);
    for (let i = 1; i <= n; i++){
      const k = 1 - (strength / 100) * (i / n) * 0.3;
      tc.save();
      tc.globalAlpha = 1 / i;
      tc.translate(w / 2, h / 2);
      tc.scale(k, k);
      tc.translate(-w / 2, -h / 2);
      tc.drawImage(l.canvas, 0, 0);
      tc.restore();
    }
  });
}

/* скручивание: поворот пикселя зависит от удалённости от центра */
function fxTwirl(angle){
  applyToActiveLayer('Скручивание', (tc, temp) => {
    const l = activeLayer();
    const w = temp.width, h = temp.height;
    const src = l.canvas.getContext('2d').getImageData(0, 0, w, h);
    const s = src.data;
    const out = tc.createImageData(w, h);
    const o = out.data;
    const cx = w / 2, cy = h / 2;
    const maxR = Math.hypot(cx, cy);
    const rad = angle * Math.PI / 180;
    for (let y = 0; y < h; y++){
      for (let x = 0; x < w; x++){
        const i = (y * w + x) * 4;
        const dx = x - cx, dy = y - cy;
        const r = Math.hypot(dx, dy);
        if (r >= maxR || r < 1){
          o[i] = s[i]; o[i + 1] = s[i + 1]; o[i + 2] = s[i + 2]; o[i + 3] = s[i + 3];
          continue;
        }
        const t = 1 - r / maxR;
        const ang = rad * t * t;
        const cs = Math.cos(-ang), sn = Math.sin(-ang);
        const sxp = cx + dx * cs - dy * sn;
        const syp = cy + dx * sn + dy * cs;
        const xi = clamp(Math.round(sxp), 0, w - 1);
        const yi = clamp(Math.round(syp), 0, h - 1);
        const j = (yi * w + xi) * 4;
        o[i] = s[j]; o[i + 1] = s[j + 1]; o[i + 2] = s[j + 2]; o[i + 3] = s[j + 3];
      }
    }
    tc.putImageData(out, 0, 0);
  });
}

/* градиентная карта: яркость пикселя → цвет от основного к фоновому */
function fxGradientMap(){
  const fr = parseInt(App.fg.slice(1, 3), 16), fg = parseInt(App.fg.slice(3, 5), 16), fb = parseInt(App.fg.slice(5, 7), 16);
  const br = parseInt(App.bg.slice(1, 3), 16), bg = parseInt(App.bg.slice(3, 5), 16), bb = parseInt(App.bg.slice(5, 7), 16);
  colorOp('Градиентная карта', (r, g, b) => {
    const t = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return [fr + (br - fr) * t, fg + (bg - fg) * t, fb + (bb - fb) * t];
  });
}

/* фотофильтр: тёплый или холодный оттенок (умножение с плотностью) */
function fxPhotoFilter(kind, density){
  const tint = kind === 'warm' ? [255, 177, 102] : [102, 177, 255];
  const dd = density / 100;
  colorOp('Фотофильтр', (r, g, b) => {
    const mr = r * tint[0] / 255, mg = g * tint[1] / 255, mb = b * tint[2] / 255;
    return [r + (mr - r) * dd, g + (mg - g) * dd, b + (mb - b) * dd];
  });
}

/* ветер: направленные горизонтальные полосы */
function fxWind(dir, strength){
  applyToActiveLayer('Ветер', (tc, temp) => {
    const l = activeLayer();
    tc.drawImage(l.canvas, 0, 0);
    const n = Math.max(1, Math.round(strength / 10));
    const sign = dir === 'left' ? -1 : 1;
    for (let i = 1; i <= n; i++){
      tc.save();
      tc.globalAlpha = 0.5 / i;
      tc.drawImage(l.canvas, sign * i * 2, 0);
      tc.restore();
    }
  });
}

/* ── реестр коррекций v3.0 ──
   Общий для обычных фильтров-коррекций и корректирующих слоёв.
   def.map(params) возвращает попиксельную функцию (r,g,b) → [r,g,b]. */
const ADJUSTMENTS = {
  'bc': {
    name: 'Яркость/Контраст',
    fields: [
      { key: 'bright', label: 'Яркость', type: 'range', min: -100, max: 100, value: 30 },
      { key: 'contrast', label: 'Контраст', type: 'range', min: -100, max: 100, value: 20 },
    ],
    map: (p) => {
      const add = p.bright * 2.55;
      const c = p.contrast * 2.55;
      const k = (259 * (c + 255)) / (255 * (259 - c));
      return (r, g, b) => [(r - 128) * k + 128 + add, (g - 128) * k + 128 + add, (b - 128) * k + 128 + add];
    },
  },
  'levels': {
    name: 'Уровни',
    fields: [
      { key: 'black', label: 'Чёрная точка', type: 'range', min: 0, max: 254, value: 0 },
      { key: 'white', label: 'Белая точка', type: 'range', min: 1, max: 255, value: 255 },
      { key: 'gamma', label: 'Гамма ×10 (10 = ×1.0)', type: 'range', min: 1, max: 30, value: 10 },
    ],
    map: (p) => {
      const ib = p.black;
      const iw = p.white <= p.black ? p.black + 1 : p.white;
      const ig = 1 / (p.gamma / 10);
      return (r, g, b) => {
        const f = (v) => v <= ib ? 0 : v >= iw ? 255 : Math.pow((v - ib) / (iw - ib), ig) * 255;
        return [f(r), f(g), f(b)];
      };
    },
  },
  'hsl': {
    name: 'Тон/Насыщенность',
    fields: [
      { key: 'hue', label: 'Цветовой тон', type: 'range', min: -180, max: 180, value: 0 },
      { key: 'sat', label: 'Насыщенность', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'light', label: 'Яркость', type: 'range', min: -100, max: 100, value: 0 },
    ],
    map: (p) => (r, g, b) => {
      const [h, s, l] = rgbToHsl(r, g, b);
      return hslToRgb(h + p.hue, clamp(s + p.sat / 100, 0, 1), clamp(l + p.light / 100, 0, 1));
    },
  },
  'balance': {
    name: 'Баланс цвета',
    fields: [
      { key: 'r', label: 'Красный', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'g', label: 'Зелёный', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'b', label: 'Синий', type: 'range', min: -100, max: 100, value: 0 },
    ],
    map: (p) => (r, g, b) => [r + p.r, g + p.g, b + p.b],
  },
  'poster': {
    name: 'Постеризация',
    fields: [{ key: 'n', label: 'Количество уровней', type: 'range', min: 2, max: 16, value: 4 }],
    map: (p) => {
      const q = 255 / (p.n - 1);
      return (r, g, b) => [Math.round(Math.round(r / q) * q), Math.round(Math.round(g / q) * q), Math.round(Math.round(b / q) * q)];
    },
  },
  'threshold': {
    name: 'Порог',
    fields: [{ key: 't', label: 'Уровень порога', type: 'range', min: 1, max: 254, value: 128 }],
    map: (p) => (r, g, b) => {
      const v = (0.299 * r + 0.587 * g + 0.114 * b) >= p.t ? 255 : 0;
      return [v, v, v];
    },
  },
  'invert': {
    name: 'Инверсия',
    fields: [],
    map: () => (r, g, b) => [255 - r, 255 - g, 255 - b],
  },
  'gray': {
    name: 'Чёрно-белый',
    fields: [],
    map: () => (r, g, b) => {
      const v = 0.299 * r + 0.587 * g + 0.114 * b;
      return [v, v, v];
    },
  },
  'sepia': {
    name: 'Сепия',
    fields: [],
    map: () => (r, g, b) => [
      Math.min(255, 0.393 * r + 0.769 * g + 0.189 * b),
      Math.min(255, 0.349 * r + 0.686 * g + 0.168 * b),
      Math.min(255, 0.272 * r + 0.534 * g + 0.131 * b),
    ],
  },
};

/* применяет коррекцию к канвасу (экран или слой), strength 0..1 — сила */
function applyAdjustmentToCanvas(canvas, adj, strength){
  if (!adj || !ADJUSTMENTS[adj.type]) return;
  const fn = ADJUSTMENTS[adj.type].map(adj.params || {});
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  if (w < 1 || h < 1) return;
  const id = ctx.getImageData(0, 0, w, h);
  const d = id.data;
  const k = clamp(strength === undefined ? 1 : strength, 0, 1);
  for (let i = 0; i < d.length; i += 4){
    if (d[i + 3] === 0) continue;
    const v = fn(d[i], d[i + 1], d[i + 2]);
    d[i] = clamp(Math.round(d[i] + (v[0] - d[i]) * k), 0, 255);
    d[i + 1] = clamp(Math.round(d[i + 1] + (v[1] - d[i + 1]) * k), 0, 255);
    d[i + 2] = clamp(Math.round(d[i + 2] + (v[2] - d[i + 2]) * k), 0, 255);
  }
  ctx.putImageData(id, 0, 0);
}

/* ── диалоги фильтров: {title, fields, run} ──
   поле: {key, label, type:'range'|'number'|'textarea'|'select'|'checkbox'|'text',
          min, max, step, value, options:[['value','label']]} */

const FILTER_DIALOGS = {
  'adj-bc': {
    title: 'Яркость / Контраст',
    fields: [
      { key: 'bright', label: 'Яркость', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'contrast', label: 'Контраст', type: 'range', min: -100, max: 100, value: 0 },
    ],
    run: (v) => adjBrightnessContrast(v.bright, v.contrast),
  },
  'adj-levels': {
    title: 'Уровни',
    fields: [
      { key: 'inB', label: 'Чёрная точка', type: 'range', min: 0, max: 254, value: 0 },
      { key: 'gamma', label: 'Гамма', type: 'range', min: 0.1, max: 3, step: 0.05, value: 1 },
      { key: 'inW', label: 'Белая точка', type: 'range', min: 1, max: 255, value: 255 },
    ],
    run: (v) => adjLevels(v.inB, v.inW, v.gamma),
  },
  'adj-hsl': {
    title: 'Цветовой тон / Насыщенность',
    fields: [
      { key: 'hue', label: 'Цветовой тон', type: 'range', min: -180, max: 180, value: 0 },
      { key: 'sat', label: 'Насыщенность', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'light', label: 'Яркость света', type: 'range', min: -100, max: 100, value: 0 },
    ],
    run: (v) => adjHueSaturation(v.hue, v.sat, v.light),
  },
  'adj-balance': {
    title: 'Баланс цвета',
    fields: [
      { key: 'r', label: 'Красный', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'g', label: 'Зелёный', type: 'range', min: -100, max: 100, value: 0 },
      { key: 'b', label: 'Синий', type: 'range', min: -100, max: 100, value: 0 },
    ],
    run: (v) => adjColorBalance(v.r, v.g, v.b),
  },
  'adj-poster': {
    title: 'Постеризация',
    fields: [{ key: 'n', label: 'Количество уровней', type: 'range', min: 2, max: 16, value: 4 }],
    run: (v) => adjPosterize(v.n),
  },
  'adj-threshold': {
    title: 'Порог',
    fields: [{ key: 't', label: 'Уровень порога', type: 'range', min: 0, max: 255, value: 128 }],
    run: (v) => adjThreshold(v.t),
  },
  'fx-blur': {
    title: 'Размытие по Гауссу',
    fields: [{ key: 'radius', label: 'Радиус, px', type: 'range', min: 1, max: 50, value: 4 }],
    run: (v) => fxBlur(v.radius),
  },
  'fx-pixelate': {
    title: 'Пикселизация',
    fields: [{ key: 'block', label: 'Размер ячейки, px', type: 'range', min: 2, max: 64, value: 8 }],
    run: (v) => fxPixelate(v.block),
  },
  'fx-noise': {
    title: 'Добавить шум',
    fields: [{ key: 'amount', label: 'Сила шума', type: 'range', min: 1, max: 100, value: 20 }],
    run: (v) => fxNoise(v.amount),
  },
  'fx-vignette': {
    title: 'Виньетка',
    fields: [{ key: 'strength', label: 'Сила затемнения', type: 'range', min: 0, max: 100, value: 50 }],
    run: (v) => fxVignette(v.strength),
  },
  'fx-usm': {
    title: 'Нерезкое маскирование',
    fields: [
      { key: 'radius', label: 'Радиус, px', type: 'range', min: 1, max: 20, value: 3 },
      { key: 'amount', label: 'Сила, %', type: 'range', min: 10, max: 200, value: 80 },
    ],
    run: (v) => fxUSM(v.radius, v.amount),
  },
  'fx-radial': {
    title: 'Радиальное размытие (зум)',
    fields: [{ key: 'strength', label: 'Сила', type: 'range', min: 5, max: 100, value: 30 }],
    run: (v) => fxRadialBlur(v.strength),
  },
  'fx-twirl': {
    title: 'Скручивание',
    fields: [{ key: 'angle', label: 'Угол, ° (минус — против часовой)', type: 'range', min: -180, max: 180, value: 90 }],
    run: (v) => fxTwirl(v.angle),
  },
  'fx-wind': {
    title: 'Ветер',
    fields: [
      { key: 'dir', label: 'Направление', type: 'select', value: 'right',
        options: [['right', 'Вправо'], ['left', 'Влево']] },
      { key: 'strength', label: 'Сила', type: 'range', min: 10, max: 100, value: 40 },
    ],
    run: (v) => fxWind(v.dir, v.strength),
  },
  'fx-photofilter': {
    title: 'Фотофильтр',
    fields: [
      { key: 'kind', label: 'Фильтр', type: 'select', value: 'warm',
        options: [['warm', 'Тёплый (85)'], ['cool', 'Холодный (80)']] },
      { key: 'density', label: 'Плотность', type: 'range', min: 0, max: 100, value: 40 },
    ],
    run: (v) => fxPhotoFilter(v.kind, v.density),
  },
};
