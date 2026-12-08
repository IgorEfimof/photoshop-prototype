'use strict';
/* ══════════════════════════════════════════════════════════════
   tools.js — инструменты: кисть, ластик, карандаш, штамп, заливка,
   градиент, фигуры, текст, выделение, кроп, пипетка, рука, зум
   ══════════════════════════════════════════════════════════════ */

const ptr = { down: false, last: null, start: null };
let marqueeDraft = null;      // {path} черновик выделения
let lassoPts = null;
let polyPts = null;           // многоугольное лассо
let cropRect = null, cropDragging = false, cropStart = null;
let shapeDrag = null;
let gradDrag = null;
let moveDrag = null, handDrag = null;
let stampSrc = null, stampSnapshot = null, stampStart = null;
let smudgeLast = null;        // позиция «пальца» на предыдущем шаге
let guideDrag = null;         // создание направляющей из линейки
let transformDrag = null;     // взаимодействие с рамкой трансформации
let penPts = null;            // перо: опорные точки [{ax,ay,hx,hy}] (hx=null — угол)
let penDrag = null;           // перетаскивание ручки Безье

/* ── координаты документа ── */
function docPos(e){
  const r = App.view.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) / App.zoom,
    y: (e.clientY - r.top) / App.zoom,
    alt: e.altKey, shift: e.shiftKey,
  };
}
function inDoc(p){
  return p.x >= 0 && p.y >= 0 && p.x < App.doc.width && p.y < App.doc.height;
}

/* ── предпросмотр штриха ── */
function beginStroke(name, mode, opacity){
  const d = App.doc;
  App.strokeShape = mkCanvas(d.width, d.height);
  App.strokeColored = mkCanvas(d.width, d.height);
  App.strokeLayerId = activeLayer().id;
  App.strokeOpacity = opacity === undefined ? 1 : opacity;
  App.strokeMode = mode || 'over';
  App.strokeName = name;
}

function clearStroke(){
  App.strokeShape = null;
  App.strokeColored = null;
  App.strokeLayerId = 0;
  requestOverlay();
}

function endStroke(){
  const l = activeLayer();
  /* рисование по маске слоя, если она активирована чипом ▣ */
  const onMask = !!(l.mask && l.editMask);
  const lc = onMask ? l.mask.getContext('2d') : l.canvas.getContext('2d');
  lc.save();
  lc.globalAlpha = App.strokeOpacity;
  if (App.strokeMode === 'erase'){
    lc.globalCompositeOperation = 'destination-out';
    lc.drawImage(App.strokeShape, 0, 0);
  } else {
    lc.drawImage(App.strokeColored, 0, 0);
  }
  lc.restore();
  pushHistory((onMask ? 'Маска: ' : '') + (App.strokeName || 'Штрих'));
  clearStroke();
  if (typeof refreshThumbs === 'function') refreshThumbs();
  requestRender();
}

/* штамп кисти: мягкий или жёсткий круг.
   Важно: край затухает в ПРОЗРАЧНЫЙ ТОТ ЖЕ цвет (rgba(r,g,b,0)),
   иначе перекрывающиеся штрихи затемняют друг друга. */
function brushStamp(ctx, x, y, size, hardness, color){
  const hard = clamp(hardness, 0, 100) / 100;
  const r = Math.max(0.5, size / 2);
  if (hard >= 0.99){
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  const rgb = m ? m[1] + ',' + m[2] + ',' + m[3] : '0,0,0';
  const g = ctx.createRadialGradient(x, y, r * hard, x, y, r);
  g.addColorStop(0, 'rgba(' + rgb + ',1)');
  g.addColorStop(1, 'rgba(' + rgb + ',0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/* цвет в формате rgba() из hex */
function hexToRgba(hex, a){
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')';
}

function stampPoint(p){
  const size = App.brush.size;
  const hard = App.tool === 'pencil' ? 100 : App.brush.hardness;
  const color = hexToRgba(App.fg, 1);
  brushStamp(App.strokeShape.getContext('2d'), p.x, p.y, size, hard, 'rgba(0,0,0,1)');
  brushStamp(App.strokeColored.getContext('2d'), p.x, p.y, size, hard, color);
}

function strokeLine(from, to){
  const size = App.brush.size;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const spacing = Math.max(0.8, size / 8);
  const steps = Math.max(1, Math.ceil(dist / spacing));
  for (let i = 1; i <= steps; i++){
    stampPoint({ x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
  }
}

/* ── заливка (flood fill со допуском) ── */
function bucketFill(start){
  const d = App.doc, l = activeLayer();
  const w = d.width, h = d.height;
  const sx = Math.round(start.x), sy = Math.round(start.y);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return;
  const src = l.canvas.getContext('2d').getImageData(0, 0, w, h);
  const s = src.data;
  const idx = (sy * w + sx) * 4;
  const tr = s[idx], tg = s[idx + 1], tb = s[idx + 2], ta = s[idx + 3];
  const tol = App.fillTolerance * 2.55;
  const match = (i) => Math.abs(s[i] - tr) <= tol && Math.abs(s[i + 1] - tg) <= tol &&
                       Math.abs(s[i + 2] - tb) <= tol && Math.abs(s[i + 3] - ta) <= tol;
  const seen = new Uint8Array(w * h);
  const maskData = new ImageData(w, h);
  const m = maskData.data;
  const stack = [[sx, sy]];
  while (stack.length){
    const [x, y] = stack.pop();
    let left = x, right = x;
    const row = y * w;
    while (left > 0 && !seen[row + left - 1] && match((row + left - 1) * 4)) left--;
    while (right < w - 1 && !seen[row + right + 1] && match((row + right + 1) * 4)) right++;
    for (let i = left; i <= right; i++){
      const p = row + i;
      if (seen[p]) continue;
      seen[p] = 1;
      m[p * 4] = 255; m[p * 4 + 1] = 255; m[p * 4 + 2] = 255; m[p * 4 + 3] = 255;
      if (y > 0 && !seen[p - w] && match((p - w) * 4)) stack.push([i, y - 1]);
      if (y < h - 1 && !seen[p + w] && match((p + w) * 4)) stack.push([i, y + 1]);
    }
  }
  beginStroke('Заливка', 'over', 1);
  App.strokeShape.getContext('2d').putImageData(maskData, 0, 0);
  maskTemp(App.strokeShape);
  const cc = App.strokeColored.getContext('2d');
  cc.drawImage(App.strokeShape, 0, 0);
  cc.globalCompositeOperation = 'source-in';
  cc.fillStyle = App.fg;
  cc.fillRect(0, 0, w, h);
  endStroke();
}

/* ── градиент ── */
function drawGradient(to){
  const cc = App.strokeColored.getContext('2d');
  const w = App.doc.width, h = App.doc.height;
  cc.clearRect(0, 0, w, h);
  const a = gradDrag.start, b = { x: to.x, y: to.y };
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  let g;
  if (App.gradient.type === 'radial'){
    g = cc.createRadialGradient(a.x, a.y, 0, a.x, a.y, Math.max(1, dist));
  } else {
    g = cc.createLinearGradient(a.x, a.y, b.x, b.y);
  }
  if (App.gradient.mode === 'fg-transparent'){
    g.addColorStop(0, hexToRgba(App.fg, 1));
    g.addColorStop(1, hexToRgba(App.fg, 0));
  } else {
    g.addColorStop(0, App.fg);
    g.addColorStop(1, App.bg);
  }
  cc.fillStyle = g;
  cc.fillRect(0, 0, w, h);
  if (App.selection){
    App.strokeShape.getContext('2d').drawImage(cc.canvas, 0, 0);
  }
}

/* ── фигуры ── */
function drawShapePreview(to){
  const cc = App.strokeColored.getContext('2d');
  cc.clearRect(0, 0, App.doc.width, App.doc.height);
  const a = shapeDrag.start, b = { x: to.x, y: to.y };
  cc.fillStyle = App.fg;
  cc.strokeStyle = App.bg;
  cc.lineWidth = App.shape.stroke;
  const kind = App.shape.kind;
  if (kind === 'line'){
    cc.strokeStyle = App.fg;
    cc.lineWidth = Math.max(1, App.shape.stroke || 2);
    cc.lineCap = 'round';
    cc.beginPath();
    cc.moveTo(a.x, a.y);
    cc.lineTo(b.x, b.y);
    cc.stroke();
  } else {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    cc.beginPath();
    if (kind === 'ellipse') cc.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else cc.rect(x, y, w, h);
    cc.fill();
    if (App.shape.stroke > 0) cc.stroke();
  }
}

/* ── штамп-клон ── */
function stampClone(p, isFirst){
  const size = App.brush.size;
  const hard = App.brush.hardness;
  const relX = stampSrc.x + (p.x - stampStart.x);
  const relY = stampSrc.y + (p.y - stampStart.y);
  const s = mkCanvas(size, size);
  const sc = s.getContext('2d');
  sc.drawImage(stampSnapshot, relX - size / 2, relY - size / 2, size, size, 0, 0, size, size);
  sc.globalCompositeOperation = 'destination-in';
  brushStamp(sc, size / 2, size / 2, size, hard, 'rgba(0,0,0,1)');
  App.strokeShape.getContext('2d').drawImage(s, p.x - size / 2, p.y - size / 2);
  App.strokeColored.getContext('2d').drawImage(s, p.x - size / 2, p.y - size / 2);
}

/* ── осветлитель/затемнитель ── */
function dodgeBurnStamp(p){
  const l = activeLayer();
  const lc = l.canvas.getContext('2d');
  const size = App.brush.size, r = size / 2;
  const x0 = Math.max(0, Math.round(p.x - r)), y0 = Math.max(0, Math.round(p.y - r));
  const x1 = Math.min(l.canvas.width - 1, Math.round(p.x + r));
  const y1 = Math.min(l.canvas.height - 1, Math.round(p.y + r));
  if (x1 < x0 || y1 < y0) return;
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  const id = lc.getImageData(x0, y0, W, H);
  const d = id.data;
  const k = (App.dodge.exposure / 100) * 0.5 + 0.02;
  const dodge = App.dodge.mode === 'dodge';
  for (let y = 0; y < H; y++){
    for (let x = 0; x < W; x++){
      const dx = x0 + x - p.x, dy = y0 + y - p.y;
      const dist = Math.hypot(dx, dy);
      if (dist > r) continue;
      const t = Math.pow(1 - dist / r, 0.8);
      const i = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++){
        let v = d[i + ch];
        v = dodge ? v + (255 - v) * k * t * 0.35 : v * (1 - k * t * 0.35);
        d[i + ch] = clamp(Math.round(v), 0, 255);
      }
    }
  }
  lc.putImageData(id, x0, y0);
  requestRender();
}

/* ── палец (smudge) ──
   Сэмплирует ТЕКУЩЕЕ содержимое слоя (не снимок) — иначе хвост
   штриха затирает сам себя исходным цветом фона. */
function smudgeStamp(from, to){
  const l = activeLayer();
  const lc = l.canvas.getContext('2d');
  const size = App.brush.size, r = size / 2;
  const alpha = App.smudgeStrength / 100;
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / (size / 6)));
  for (let i = 1; i <= steps; i++){
    const px = from.x + (to.x - from.x) * i / steps;
    const py = from.y + (to.y - from.y) * i / steps;
    const s = mkCanvas(size, size);
    const sc = s.getContext('2d');
    sc.drawImage(l.canvas, smudgeLast.x - r, smudgeLast.y - r, size, size, 0, 0, size, size);
    sc.globalCompositeOperation = 'destination-in';
    brushStamp(sc, r, r, size, App.brush.hardness, 'rgba(0,0,0,1)');
    lc.save();
    lc.globalAlpha = alpha;
    lc.drawImage(s, px - r, py - r);
    lc.restore();
    smudgeLast = { x: px, y: py };
  }
  requestRender();
}

/* ── размытие/резкость кистью ── */
function blurBrushStamp(from, to){
  const l = activeLayer();
  const lc = l.canvas.getContext('2d');
  const size = App.brush.size, r = size / 2;
  const k = App.blurBrush.strength / 100;
  const isBlur = App.blurBrush.mode === 'blur';
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / (size / 6)));
  for (let si = 1; si <= steps; si++){
    const px = from.x + (to.x - from.x) * si / steps;
    const py = from.y + (to.y - from.y) * si / steps;
    const x0 = Math.max(0, Math.round(px - r)), y0 = Math.max(0, Math.round(py - r));
    const x1 = Math.min(l.canvas.width - 1, Math.round(px + r));
    const y1 = Math.min(l.canvas.height - 1, Math.round(py + r));
    const W = x1 - x0 + 1, H = y1 - y0 + 1;
    if (W < 3 || H < 3) continue;
    const id = lc.getImageData(x0, y0, W, H);
    const d = id.data;
    const orig = new Uint8ClampedArray(d);
    for (let y = 0; y < H; y++){
      for (let x = 0; x < W; x++){
        const dx = x0 + x - px, dy = y0 + y - py;
        if (Math.hypot(dx, dy) > r) continue;
        const t = 1 - Math.hypot(dx, dy) / r;
        const i = (y * W + x) * 4;
        for (let ch = 0; ch < 3; ch++){
          let sum = 0, cnt = 0;
          for (let oy = -1; oy <= 1; oy++){
            for (let ox = -1; ox <= 1; ox++){
              const yy = clamp(y + oy, 0, H - 1), xx = clamp(x + ox, 0, W - 1);
              sum += orig[(yy * W + xx) * 4 + ch];
              cnt++;
            }
          }
          const bv = sum / cnt;
          const v = isBlur ? orig[i + ch] + (bv - orig[i + ch]) * k * t
                           : orig[i + ch] + (orig[i + ch] - bv) * k * t * 1.5;
          d[i + ch] = clamp(Math.round(v), 0, 255);
        }
      }
    }
    lc.putImageData(id, x0, y0);
  }
  requestRender();
}

/* ── устранение красных глаз ── */
function redeyeFix(p){
  const l = activeLayer();
  const lc = l.canvas.getContext('2d');
  const r = 24;
  const x0 = Math.max(0, Math.round(p.x - r)), y0 = Math.max(0, Math.round(p.y - r));
  const x1 = Math.min(l.canvas.width - 1, Math.round(p.x + r));
  const y1 = Math.min(l.canvas.height - 1, Math.round(p.y + r));
  const W = x1 - x0 + 1, H = y1 - y0 + 1;
  if (W < 1 || H < 1) return;
  const id = lc.getImageData(x0, y0, W, H);
  const d = id.data;
  let fixed = 0;
  for (let i = 0; i < d.length; i += 4){
    const rv = d[i], gv = d[i + 1], bv = d[i + 2];
    if (rv > 100 && rv > 1.3 * (gv + bv) / 2){
      d[i] = Math.round((gv + bv) / 2);
      fixed++;
    }
  }
  lc.putImageData(id, x0, y0);
  pushHistory('Красные глаза');
  if (typeof refreshThumbs === 'function') refreshThumbs();
  requestRender();
  setStatus(fixed ? 'Красные глаза убраны (' + fixed + ' пикс.)' : 'Красный цвет в этой зоне не найден');
}

/* ── волшебная палочка v4.0: выделение области похожих соседних цветов ── */
function magicWandAt(p){
  const d = App.doc;
  const sx = Math.round(p.x), sy = Math.round(p.y);
  if (sx < 0 || sy < 0 || sx >= d.width || sy >= d.height) return;
  const flat = getFlattened();
  const w = d.width, h = d.height;
  const s = flat.getContext('2d').getImageData(0, 0, w, h).data;
  const idx = (sy * w + sx) * 4;
  const tr = s[idx], tg = s[idx + 1], tb = s[idx + 2], ta = s[idx + 3];
  const tol = App.wandTolerance * 2.55;
  const match = (i) => Math.abs(s[i] - tr) <= tol && Math.abs(s[i + 1] - tg) <= tol &&
                       Math.abs(s[i + 2] - tb) <= tol && Math.abs(s[i + 3] - ta) <= tol;
  const seen = new Uint8Array(w * h);
  const mask = mkCanvas(w, h);
  const mc = mask.getContext('2d');
  const out = mc.createImageData(w, h);
  const m = out.data;
  let n = 0;
  const stack = [[sx, sy]];
  while (stack.length){
    const [x, y] = stack.pop();
    let left = x, right = x;
    const row = y * w;
    while (left > 0 && !seen[row + left - 1] && match((row + left - 1) * 4)) left--;
    while (right < w - 1 && !seen[row + right + 1] && match((row + right + 1) * 4)) right++;
    for (let i = left; i <= right; i++){
      const q = row + i;
      if (seen[q]) continue;
      seen[q] = 1;
      m[q * 4] = 255; m[q * 4 + 1] = 255; m[q * 4 + 2] = 255; m[q * 4 + 3] = 255;
      n++;
      if (y > 0 && !seen[q - w] && match((q - w) * 4)) stack.push([i, y - 1]);
      if (y < h - 1 && !seen[q + w] && match((q + w) * 4)) stack.push([i, y + 1]);
    }
  }
  mc.putImageData(out, 0, 0);
  if (!n){ setStatus('Палочка: ни одного похожего пикселя'); return; }
  makeSelectionFromMask(mask, 'Волшебная палочка: ' + n + ' пикс., допуск ' + App.wandTolerance + ' (граница не отображается)');
}

/* ── многоугольное лассо ── */
function polyLassoAddPoint(p){
  if (polyPts && polyPts.length >= 3){
    const f = polyPts[0];
    if (Math.hypot(p.x - f.x, p.y - f.y) * App.zoom < 10){
      closePolyLasso();
      return;
    }
  }
  if (!polyPts) polyPts = [];
  polyPts.push(p);
  requestOverlay();
}

function closePolyLasso(){
  if (polyPts && polyPts.length >= 3){
    const path = new Path2D();
    path.moveTo(polyPts[0].x, polyPts[0].y);
    for (let i = 1; i < polyPts.length; i++) path.lineTo(polyPts[i].x, polyPts[i].y);
    path.closePath();
    makeSelection(path);
    updateSelStatus();
    setStatus('Многоугольное лассо: область выделена');
  }
  polyPts = null;
  requestOverlay();
}

function cancelPolyLasso(){
  polyPts = null;
  requestOverlay();
}

/* ── перо: контуры с кривыми Безье ──
   Клик — опорная точка-угол; зажать и потянуть — исходящая ручка
   (входящая ручка следующего сегмента зеркальна). */
function penDown(p){
  if (!penPts) penPts = [];
  if (penPts.length >= 2){
    const f = penPts[0];
    if (Math.hypot(p.x - f.ax, p.y - f.ay) * App.zoom < 10){
      penFinish();
      return;
    }
  }
  penDrag = { ax: p.x, ay: p.y, hx: 0, hy: 0, moved: false };
  requestOverlay();
}

function penMove(p){
  if (!penDrag) return;
  penDrag.hx = p.x - penDrag.ax;
  penDrag.hy = p.y - penDrag.ay;
  penDrag.moved = Math.hypot(penDrag.hx, penDrag.hy) * App.zoom > 4;
  requestOverlay();
}

function penUp(){
  if (!penDrag) return;
  penPts.push(penDrag.moved
    ? { ax: penDrag.ax, ay: penDrag.ay, hx: penDrag.hx, hy: penDrag.hy }
    : { ax: penDrag.ax, ay: penDrag.ay, hx: null, hy: null });
  penDrag = null;
  requestOverlay();
}

function penBuildPath(pts){
  const path = new Path2D();
  path.moveTo(pts[0].ax, pts[0].ay);
  for (let i = 1; i < pts.length; i++){
    const a = pts[i - 1], b = pts[i];
    if (a.hx !== null && b.hx !== null){
      path.bezierCurveTo(a.ax + a.hx, a.ay + a.hy, b.ax - b.hx, b.ay - b.hy, b.ax, b.ay);
    } else if (a.hx !== null){
      path.quadraticCurveTo(a.ax + a.hx, a.ay + a.hy, b.ax, b.ay);
    } else if (b.hx !== null){
      path.quadraticCurveTo(b.ax - b.hx, b.ay - b.hy, b.ax, b.ay);
    } else {
      path.lineTo(b.ax, b.ay);
    }
  }
  return path;
}

/* выборка точек вдоль контура — для обводки кистью */
function penSamplePoints(pts, per){
  const out = [];
  const bez = (p0, p1, p2, p3, t) => {
    const u = 1 - t;
    return {
      x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    };
  };
  for (let i = 1; i < pts.length; i++){
    const a = pts[i - 1], b = pts[i];
    const A = { x: a.ax, y: a.ay }, B = { x: b.ax, y: b.ay };
    if (a.hx !== null && b.hx !== null){
      const c1 = { x: a.ax + a.hx, y: a.ay + a.hy }, c2 = { x: b.ax - b.hx, y: b.ay - b.hy };
      for (let s = 1; s <= per; s++) out.push(bez(A, c1, c2, B, s / per));
    } else if (a.hx !== null){
      const c1 = { x: a.ax + a.hx, y: a.ay + a.hy };
      for (let s = 1; s <= per; s++){
        const t = s / per, u = 1 - t;
        out.push({ x: u * u * A.x + 2 * u * t * c1.x + t * t * B.x, y: u * u * A.y + 2 * u * t * c1.y + t * t * B.y });
      }
    } else if (b.hx !== null){
      const c2 = { x: b.ax - b.hx, y: b.ay - b.hy };
      for (let s = 1; s <= per; s++){
        const t = s / per, u = 1 - t;
        out.push({ x: u * u * A.x + 2 * u * t * c2.x + t * t * B.x, y: u * u * A.y + 2 * u * t * c2.y + t * t * B.y });
      }
    } else {
      out.push(B);
    }
  }
  return out;
}

function penFinish(){
  if (penPts && penPts.length >= 2){
    const pts = penPts;
    const path = penBuildPath(pts);
    path.closePath();
    penPts = null;
    penDrag = null;
    if (typeof openPenDialog === 'function') openPenDialog(path, pts);
  } else {
    penPts = null;
    penDrag = null;
    setStatus('Для контура нужно минимум 2 точки');
  }
  requestOverlay();
}

function penCancel(){
  penPts = null;
  penDrag = null;
  requestOverlay();
}

/* ── свободная трансформация ── */
function transformHandles(){
  const t = App.transform;
  if (!t) return [];
  const m = transformMatrix(t);
  const d = App.doc;
  const pts = [
    [0, 0], [d.width, 0], [d.width, d.height], [0, d.height],
    [d.width / 2, 0], [d.width, d.height / 2], [d.width / 2, d.height], [0, d.height / 2],
  ];
  return pts.map(([x, y]) => transformPoint(m, x, y));
}

function pointInQuad(pts, p){
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++){
    const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
    if (((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function startTransform(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  if (App.transform) cancelTransform();
  App.transform = { layerId: activeLayer().id, sx: 1, sy: 1, rot: 0, dx: 0, dy: 0 };
  setTool('transform');
  requestOverlay();
  setStatus('Трансформация: углы — масштаб, снаружи рамки — поворот, внутри — сдвиг. Enter — применить, Esc — отмена');
}

function transformDown(p){
  const t = App.transform;
  const handles = transformHandles();
  const z = App.zoom;
  for (let i = 0; i < handles.length; i++){
    if (Math.hypot(p.x - handles[i].x, p.y - handles[i].y) * z < 10){
      const d = App.doc;
      const pivot = { x: d.width / 2 + t.dx, y: d.height / 2 + t.dy };
      transformDrag = {
        kind: 'scale',
        dist0: Math.max(4, Math.hypot(p.x - pivot.x, p.y - pivot.y)),
        sx0: t.sx, sy0: t.sy,
      };
      return;
    }
  }
  if (pointInQuad(handles, p)){
    transformDrag = { kind: 'move', last: { x: p.x, y: p.y } };
  } else {
    const d = App.doc;
    const pivot = { x: d.width / 2 + t.dx, y: d.height / 2 + t.dy };
    transformDrag = {
      kind: 'rotate',
      startAngle: Math.atan2(p.y - pivot.y, p.x - pivot.x),
      rot0: t.rot,
    };
  }
}

function transformMove(p){
  const t = App.transform;
  if (!transformDrag || !t) return;
  const d = App.doc;
  const pivot = { x: d.width / 2 + t.dx, y: d.height / 2 + t.dy };
  if (transformDrag.kind === 'move'){
    t.dx += p.x - transformDrag.last.x;
    t.dy += p.y - transformDrag.last.y;
    transformDrag.last = { x: p.x, y: p.y };
  } else if (transformDrag.kind === 'scale'){
    const f = clamp(Math.hypot(p.x - pivot.x, p.y - pivot.y) / transformDrag.dist0, 0.05, 20);
    t.sx = transformDrag.sx0 * f;
    t.sy = transformDrag.sy0 * f;
  } else if (transformDrag.kind === 'rotate'){
    let ang = Math.atan2(p.y - pivot.y, p.x - pivot.x) - transformDrag.startAngle;
    if (p.shift) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
    t.rot = transformDrag.rot0 + ang;
  }
  requestRender(); requestOverlay();
  if (typeof updateTransformInfo === 'function') updateTransformInfo();
}

function applyTransform(){
  const t = App.transform;
  if (!t) return;
  const l = findLayerById(App.doc.layers, t.layerId);
  if (l && (t.sx !== 1 || t.sy !== 1 || t.rot !== 0 || t.dx !== 0 || t.dy !== 0)){
    const c = mkCanvas(App.doc.width, App.doc.height);
    const cc = c.getContext('2d');
    const m = transformMatrix(t);
    cc.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    cc.drawImage(l.canvas, 0, 0);
    cc.setTransform(1, 0, 0, 1, 0, 0);
    l.canvas = c;
    l.x = 0; l.y = 0;
    l._styleDirty = true;
    pushHistory('Трансформация');
    if (typeof refreshThumbs === 'function') refreshThumbs();
  }
  App.transform = null;
  transformDrag = null;
  requestRender(); requestOverlay();
  setTool('move');
  setStatus('Трансформация применена');
}

function cancelTransform(){
  App.transform = null;
  transformDrag = null;
  requestOverlay();
  setTool('move');
  setStatus('Трансформация отменена');
}

/* ── текст v5.0: трекинг, межстрочный интервал, выравнивание, подчёркивание ── */
function renderTextLayer(l){
  const m = l.meta;
  const lc = l.canvas.getContext('2d');
  lc.clearRect(0, 0, l.canvas.width, l.canvas.height);
  lc.fillStyle = m.color;
  lc.font = (m.bold ? 'bold ' : '') + (m.italic ? 'italic ' : '') + m.size + 'px ' + m.family;
  lc.textBaseline = 'top';
  const lines = m.text.split('\n');
  const lh = m.size * (m.lineHeight || 1.25);
  const tr = m.tracking || 0;
  lines.forEach((line, i) => {
    /* ширина строки с трекингом */
    let w = 0;
    for (const ch of line) w += lc.measureText(ch).width + tr;
    w -= tr;
    let x = m.x;
    if ((m.align || 'left') === 'center') x = m.x - w / 2;
    else if (m.align === 'right') x = m.x - w;
    let cx = x;
    for (const ch of line){
      const cw = lc.measureText(ch).width;
      lc.fillText(ch, cx, m.y + i * lh);
      if (m.underline){
        lc.fillRect(cx, m.y + i * lh + m.size * 1.02, cw, Math.max(1, m.size / 15));
      }
      cx += cw + tr;
    }
  });
  l._styleDirty = true;
}

function openTextDialog(pos, meta){
  if (typeof openDialog !== 'function') return;
  const isEdit = !!meta;
  const src = isEdit ? meta : App.textStyle;
  openDialog({
    title: isEdit ? 'Изменение текста' : 'Текст (новый слой, остаётся редактируемым)',
    fields: [
      { key: 'text', label: 'Текст (Enter — перенос строки)', type: 'textarea', value: isEdit ? meta.text : '' },
      { key: 'size', label: 'Размер шрифта, px', type: 'number', min: 4, max: 500, value: src.size },
      { key: 'family', label: 'Шрифт', type: 'select', value: src.family,
        options: [['Arial','Arial'], ['Georgia','Georgia'], ['Times New Roman','Times New Roman'],
                  ['Courier New','Courier New'], ['Verdana','Verdana']] },
      { key: 'bold', label: 'Жирный', type: 'checkbox', value: src.bold },
      { key: 'italic', label: 'Курсив', type: 'checkbox', value: src.italic },
      { key: 'underline', label: 'Подчёркивание', type: 'checkbox', value: !!src.underline },
      { key: 'tracking', label: 'Трекинг (межбуквенный интервал), px', type: 'range', min: -5, max: 30, value: src.tracking || 0 },
      { key: 'lineHeight', label: 'Межстрочный интервал (× размера)', type: 'range', min: 0.8, max: 3, step: 0.05, value: src.lineHeight || 1.25 },
      { key: 'align', label: 'Выравнивание (точка клика = якорь)', type: 'select', value: src.align || 'left',
        options: [['left', 'По левому краю'], ['center', 'По центру'], ['right', 'По правому краю']] },
    ],
    onOK: (v) => {
      if (!v.text.trim()){ setStatus('Текст пуст'); return; }
      App.textStyle.size = v.size; App.textStyle.family = v.family;
      App.textStyle.bold = v.bold; App.textStyle.italic = v.italic;
      App.textStyle.underline = v.underline; App.textStyle.tracking = v.tracking;
      App.textStyle.lineHeight = v.lineHeight; App.textStyle.align = v.align;
      if (isEdit){
        Object.assign(meta, {
          text: v.text, size: v.size, family: v.family, bold: v.bold, italic: v.italic,
          underline: v.underline, tracking: v.tracking, lineHeight: v.lineHeight, align: v.align,
        });
        /* ищем слой с этим meta во всём дереве */
        let found = null;
        (function walk(list){
          for (const x of list){
            if (x.kind === 'group') walk(x.children || []);
            else if (x.meta === meta) found = x;
          }
        })(App.doc.layers);
        if (found) renderTextLayer(found);
        pushHistory('Изменение текста');
        if (typeof refreshLayers === 'function') refreshLayers();
        requestRender();
        setStatus('Текст изменён');
        return;
      }
      const d = App.doc;
      const l = newLayer('Текст');
      l.canvas = mkCanvas(d.width, d.height);
      l.meta = {
        kind: 'text', text: v.text, size: v.size, family: v.family,
        bold: v.bold, italic: v.italic, underline: v.underline,
        tracking: v.tracking, lineHeight: v.lineHeight, align: v.align,
        x: Math.round(pos.x), y: Math.round(pos.y),
        color: App.fg,
      };
      renderTextLayer(l);
      const ent = activeEntry();
      const idx = ent.parent.indexOf(ent.layer);
      ent.parent.splice(idx + 1, 0, l);
      setActiveLayer(l);
      pushHistory('Текст');
      if (typeof refreshLayers === 'function') refreshLayers();
      requestRender();
      setStatus('Текст добавлен. Двойной клик по слою — редактировать');
    },
  });
}

/* ── кроп ── */
function applyCropTool(){
  if (cropRect && cropRect.w >= 2 && cropRect.h >= 2){
    cropDoc(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    setStatus('Кадр применён: ' + App.doc.width + '×' + App.doc.height);
  } else setStatus('Сначала выделите область кадра');
  cropRect = null;
  requestOverlay();
  if (typeof setToolOptions === 'function') setToolOptions(App.tool);
}
function cancelCropTool(){
  cropRect = null;
  requestOverlay();
  if (typeof setToolOptions === 'function') setToolOptions(App.tool);
}

/* ── пипетка ── */
function pickColor(p){
  if (!inDoc(p)) return;
  const x = Math.round(p.x), y = Math.round(p.y);
  const d = App.view.getContext('2d').getImageData(x, y, 1, 1).data;
  const hex = '#' + [d[0], d[1], d[2]].map(v => v.toString(16).padStart(2, '0')).join('');
  if (p.alt) App.bg = hex; else App.fg = hex;
  if (typeof updateSwatches === 'function') updateSwatches();
  setStatus('Пипетка: ' + hex + (p.alt ? ' → фоновый' : ' → основной'));
}

/* ── диспетчер событий указателя ── */
function onPointerDown(e){
  if (!App.doc) return;
  if (e.button !== 0 && e.button !== undefined && App.tool !== 'eyedropper') return;
  e.preventDefault();
  try{ App.view.setPointerCapture(e.pointerId); }catch(err){ /* синтетические события без активного указателя */ }
  const p = docPos(e);
  ptr.down = true; ptr.start = p; ptr.last = p;
  const t = App.tool;

  /* активная трансформация перехватывает все события */
  if (App.transform){
    transformDown(p);
    return;
  }
  /* создание направляющей из полосы линейки */
  const r = App.view.getBoundingClientRect();
  const offX = e.clientX - r.left, offY = e.clientY - r.top;
  if (App.rulers && offY >= 0 && offY < 12){
    guideDrag = { axis: 'h', pos: p.y };
    requestOverlay();
    return;
  }
  if (App.rulers && offX >= 0 && offX < 12){
    guideDrag = { axis: 'v', pos: p.x };
    requestOverlay();
    return;
  }

  /* в режиме рисования по маске работают только альфа-инструменты */
  const _al = activeLayer();
  if (_al.mask && _al.editMask &&
      ['dodgeburn', 'smudge', 'blurbrush', 'redeye', 'move', 'text', 'crop', 'pen'].includes(t)){
    setStatus('Слой в режиме рисования по маске: работают кисть, ластик, штамп, заливка, градиент и фигуры. Снимите чип ▣, чтобы вернуться к содержимому');
    ptr.down = false;
    return;
  }

  if (t === 'brush' || t === 'pencil'){
    beginStroke(t === 'brush' ? 'Кисть' : 'Карандаш', 'over', App.brush.opacity / 100);
    stampPoint(p);
    requestRender();
  } else if (t === 'eraser'){
    beginStroke('Ластик', 'erase', App.brush.opacity / 100);
    stampPoint(p);
    requestRender();
  } else if (t === 'dodgeburn'){
    dodgeBurnStamp(p);
    ptr.last = p;
  } else if (t === 'smudge'){
    smudgeLast = { x: p.x, y: p.y };
  } else if (t === 'blurbrush'){
    blurBrushStamp(p, p);
    ptr.last = p;
  } else if (t === 'redeye'){
    ptr.down = false;
    redeyeFix(p);
  } else if (t === 'lasso-poly'){
    ptr.down = false;
    polyLassoAddPoint(p);
  } else if (t === 'pen'){
    penDown(p);
  } else if (t === 'stamp'){
    if (p.alt){
      stampSrc = { x: p.x, y: p.y };
      stampSnapshot = null;
      setStatus('Источник штампа: ' + Math.round(p.x) + ', ' + Math.round(p.y));
      ptr.down = false;
      return;
    }
    if (!stampSrc){ setStatus('Сначала задайте источник: Alt+клик'); ptr.down = false; return; }
    stampStart = { x: p.x, y: p.y };
    stampSnapshot = getFlattened();
    beginStroke('Штамп', 'over', App.brush.opacity / 100);
    stampClone(p, true);
    requestRender();
  } else if (t === 'fill'){
    ptr.down = false;
    bucketFill(p);
  } else if (t === 'wand'){
    ptr.down = false;
    magicWandAt(p);
  } else if (t === 'gradient'){
    beginStroke('Градиент', 'over', 1);
    gradDrag = { start: p };
    requestRender();
  } else if (t === 'shape'){
    beginStroke('Фигура', 'over', 1);
    shapeDrag = { start: p };
    requestRender();
  } else if (t === 'text'){
    ptr.down = false;
    openTextDialog(p);
  } else if (t === 'marquee-rect' || t === 'marquee-ellipse'){
    marqueeDraft = { start: p, path: null };
    requestOverlay();
  } else if (t === 'lasso'){
    lassoPts = [p];
    requestOverlay();
  } else if (t === 'crop'){
    cropStart = p;
    cropDragging = true;
    cropRect = { x: p.x, y: p.y, w: 0, h: 0 };
    requestOverlay();
  } else if (t === 'eyedropper'){
    ptr.down = false;
    pickColor(p);
  } else if (t === 'move'){
    const l = activeLayer();
    moveDrag = { ox: l.x, oy: l.y };
    requestRender();
  } else if (t === 'hand'){
    const sw = document.getElementById('scrollwrap');
    handDrag = { x: e.clientX, y: e.clientY, sl: sw.scrollLeft, st: sw.scrollTop };
    e.preventDefault();
  } else if (t === 'zoom'){
    ptr.down = false;
    zoomBy(p.alt ? 1 / 1.25 : 1.25, e.clientX, e.clientY);
  }
}

function onPointerMove(e){
  if (!App.doc) return;
  const p = docPos(e);
  const t = App.tool;
  App.mouseDoc = p;
  /* перетаскивание направляющей — идёт независимо от ptr.down */
  if (guideDrag){
    guideDrag.pos = guideDrag.axis === 'h' ? p.y : p.x;
    requestOverlay();
    return;
  }
  if (!ptr.down){
    if (t === 'lasso-poly' && polyPts && polyPts.length){ requestOverlay(); }
    if (t === 'pen' && penPts && penPts.length){ requestOverlay(); }
    return;
  }
  if (App.transform){
    transformMove(p);
    return;
  }
  if (t === 'pen'){
    penMove(p);
    return;
  }
  if (t === 'brush' || t === 'pencil' || t === 'eraser'){
    strokeLine(ptr.last, p);
    ptr.last = p;
    requestRender();
  } else if (t === 'dodgeburn'){
    dodgeBurnStamp(p);
    ptr.last = p;
  } else if (t === 'smudge'){
    smudgeStamp(ptr.last, p);
    ptr.last = p;
  } else if (t === 'blurbrush'){
    blurBrushStamp(ptr.last, p);
    ptr.last = p;
  } else if (t === 'stamp'){
    stampClone(p, false);
    ptr.last = p;
    requestRender();
  } else if (t === 'gradient'){
    drawGradient(p);
    requestRender();
  } else if (t === 'shape'){
    drawShapePreview(p);
    requestRender();
  } else if (t === 'marquee-rect' || t === 'marquee-ellipse'){
    const a = marqueeDraft.start;
    const x = Math.min(a.x, p.x), y = Math.min(a.y, p.y);
    const w = Math.abs(p.x - a.x), h = Math.abs(p.y - a.y);
    const path = new Path2D();
    if (t === 'marquee-rect') path.rect(x, y, w, h);
    else path.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    marqueeDraft.path = path;
    marqueeDraft.bounds = { x, y, w, h };
    requestOverlay();
  } else if (t === 'lasso'){
    const lastP = lassoPts[lassoPts.length - 1];
    if (Math.hypot(p.x - lastP.x, p.y - lastP.y) > 2){
      lassoPts.push(p);
      requestOverlay();
    }
  } else if (t === 'crop' && cropDragging){
    const a = cropStart;
    cropRect = {
      x: clamp(Math.min(a.x, p.x), 0, App.doc.width),
      y: clamp(Math.min(a.y, p.y), 0, App.doc.height),
      w: clamp(Math.abs(p.x - a.x), 0, App.doc.width),
      h: clamp(Math.abs(p.y - a.y), 0, App.doc.height),
    };
    requestOverlay();
    if (typeof updateCropInfo === 'function') updateCropInfo();
  } else if (t === 'move'){
    const l = activeLayer();
    l.x = moveDrag.ox + (p.x - ptr.start.x);
    l.y = moveDrag.oy + (p.y - ptr.start.y);
    requestRender();
  } else if (t === 'hand'){
    const sw = document.getElementById('scrollwrap');
    sw.scrollLeft = handDrag.sl - (e.clientX - handDrag.x);
    sw.scrollTop = handDrag.st - (e.clientY - handDrag.y);
  }
}

function onPointerUp(e){
  if (!App.doc) return;
  /* фиксация направляющей — независима от ptr.down */
  if (guideDrag){
    if (guideDrag.pos >= 0 && guideDrag.pos <= (guideDrag.axis === 'h' ? App.doc.height : App.doc.width)){
      App.guides.push({ axis: guideDrag.axis, pos: guideDrag.pos });
      setStatus('Направляющая: ' + guideDrag.axis + ' = ' + Math.round(guideDrag.pos) + ' px. Вид → Убрать все направляющие');
    }
    guideDrag = null;
    ptr.down = false;
    requestOverlay();
    return;
  }
  if (!ptr.down) return;
  ptr.down = false;
  const p = docPos(e);
  const t = App.tool;

  if (App.transform){
    transformDrag = null;
    return;
  }

  if (t === 'brush' || t === 'pencil' || t === 'eraser' || t === 'stamp'){
    endStroke();
  } else if (t === 'pen'){
    penUp();
  } else if (t === 'dodgeburn'){
    pushHistory(App.dodge.mode === 'dodge' ? 'Осветление' : 'Затемнение');
    if (typeof refreshThumbs === 'function') refreshThumbs();
  } else if (t === 'smudge'){
    pushHistory('Палец');
    if (typeof refreshThumbs === 'function') refreshThumbs();
  } else if (t === 'blurbrush'){
    pushHistory(App.blurBrush.mode === 'blur' ? 'Размытие кистью' : 'Резкость кистью');
    if (typeof refreshThumbs === 'function') refreshThumbs();
  } else if (t === 'gradient'){
    drawGradient(p);
    maskTempStrokeIfSelection();
    endStroke();
    gradDrag = null;
  } else if (t === 'shape'){
    drawShapePreview(p);
    maskTempStrokeIfSelection();
    endStroke();
    shapeDrag = null;
  } else if (t === 'marquee-rect' || t === 'marquee-ellipse'){
    if (marqueeDraft && marqueeDraft.path && marqueeDraft.bounds &&
        marqueeDraft.bounds.w >= 2 && marqueeDraft.bounds.h >= 2){
      makeSelection(marqueeDraft.path);
      updateSelStatus();
      setStatus('Выделено: ' + Math.round(marqueeDraft.bounds.w) + '×' + Math.round(marqueeDraft.bounds.h));
    } else {
      deselect();
      setStatus('Выделение снято (слишком малая область)');
    }
    marqueeDraft = null;
    requestOverlay();
  } else if (t === 'lasso'){
    if (lassoPts && lassoPts.length >= 3){
      const path = new Path2D();
      path.moveTo(lassoPts[0].x, lassoPts[0].y);
      for (let i = 1; i < lassoPts.length; i++) path.lineTo(lassoPts[i].x, lassoPts[i].y);
      path.closePath();
      makeSelection(path);
      updateSelStatus();
      setStatus('Лассо: область выделена');
    } else {
      deselect();
    }
    lassoPts = null;
    requestOverlay();
  } else if (t === 'crop'){
    cropDragging = false;
    if (cropRect && (cropRect.w < 2 || cropRect.h < 2)) cropRect = null;
    requestOverlay();
    if (typeof updateCropInfo === 'function') updateCropInfo();
  } else if (t === 'move'){
    const l = activeLayer();
    commitLayerMove(l);
    moveDrag = null;
    if (typeof refreshThumbs === 'function') refreshThumbs();
  }
}

/* градиент/фигура должны ограничиться выделением */
function maskTempStrokeIfSelection(){
  if (!App.selection) return;
  const cc = App.strokeColored.getContext('2d');
  cc.globalCompositeOperation = 'destination-in';
  cc.drawImage(App.selection.mask, 0, 0);
  cc.globalCompositeOperation = 'source-over';
}

function initTools(){
  App.view.addEventListener('pointerdown', onPointerDown);
  App.view.addEventListener('pointermove', onPointerMove);
  App.view.addEventListener('pointerup', onPointerUp);
  App.view.addEventListener('pointercancel', onPointerUp);
  App.view.addEventListener('wheel', (e) => {
    if (e.ctrlKey){
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1, e.clientX, e.clientY);
    }
  }, { passive: false });
}

/* горячая клавиша [ ] меняет размер кисти */
function nudgeBrushSize(delta){
  App.brush.size = clamp(App.brush.size + delta, 1, 300);
  if (typeof setToolOptions === 'function') setToolOptions(App.tool);
  setStatus('Размер кисти: ' + App.brush.size);
}
