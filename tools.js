'use strict';
/* ══════════════════════════════════════════════════════════════
   tools.js — инструменты: кисть, ластик, карандаш, штамп, заливка,
   градиент, фигуры, текст, выделение, кроп, пипетка, рука, зум
   ══════════════════════════════════════════════════════════════ */

const ptr = { down: false, last: null, start: null };
let marqueeDraft = null;      // {path} черновик выделения
let lassoPts = null;
let cropRect = null, cropDragging = false, cropStart = null;
let shapeDrag = null;
let gradDrag = null;
let moveDrag = null, handDrag = null;
let stampSrc = null, stampSnapshot = null, stampStart = null;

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
  const lc = l.canvas.getContext('2d');
  lc.save();
  lc.globalAlpha = App.strokeOpacity;
  if (App.strokeMode === 'erase'){
    lc.globalCompositeOperation = 'destination-out';
    lc.drawImage(App.strokeShape, 0, 0);
  } else {
    lc.drawImage(App.strokeColored, 0, 0);
  }
  lc.restore();
  pushHistory(App.strokeName || 'Штрих');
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

/* ── текст ── */
function openTextDialog(pos){
  if (typeof openDialog !== 'function') return;
  openDialog({
    title: 'Текст (будет растеризован в новый слой)',
    fields: [
      { key: 'text', label: 'Текст (Enter — перенос строки)', type: 'textarea', value: '' },
      { key: 'size', label: 'Размер шрифта, px', type: 'number', min: 4, max: 500, value: App.textStyle.size },
      { key: 'family', label: 'Шрифт', type: 'select', value: App.textStyle.family,
        options: [['Arial','Arial'], ['Georgia','Georgia'], ['Times New Roman','Times New Roman'],
                  ['Courier New','Courier New'], ['Verdana','Verdana']] },
      { key: 'bold', label: 'Жирный', type: 'checkbox', value: App.textStyle.bold },
      { key: 'italic', label: 'Курсив', type: 'checkbox', value: App.textStyle.italic },
    ],
    onOK: (v) => {
      if (!v.text.trim()){ setStatus('Текст пуст'); return; }
      App.textStyle.size = v.size; App.textStyle.family = v.family;
      App.textStyle.bold = v.bold; App.textStyle.italic = v.italic;
      const d = App.doc;
      const l = newLayer('Текст');
      l.canvas = mkCanvas(d.width, d.height);
      const lc = l.canvas.getContext('2d');
      lc.fillStyle = App.fg;
      lc.font = (v.bold ? 'bold ' : '') + (v.italic ? 'italic ' : '') + v.size + 'px ' + v.family;
      lc.textBaseline = 'top';
      const lines = v.text.split('\n');
      lines.forEach((line, i) => lc.fillText(line, pos.x, pos.y + i * v.size * 1.25));
      d.layers.splice(d.active + 1, 0, l);
      d.active = d.active + 1;
      pushHistory('Текст');
      if (typeof refreshLayers === 'function') refreshLayers();
      requestRender();
      setStatus('Текст добавлен на новый слой');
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
  App.view.setPointerCapture(e.pointerId);
  const p = docPos(e);
  ptr.down = true; ptr.start = p; ptr.last = p;
  const t = App.tool;

  if (t === 'brush' || t === 'pencil'){
    beginStroke(t === 'brush' ? 'Кисть' : 'Карандаш', 'over', App.brush.opacity / 100);
    stampPoint(p);
    requestRender();
  } else if (t === 'eraser'){
    beginStroke('Ластик', 'erase', App.brush.opacity / 100);
    stampPoint(p);
    requestRender();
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
  if (!ptr.down){
    return;
  }
  if (t === 'brush' || t === 'pencil' || t === 'eraser'){
    strokeLine(ptr.last, p);
    ptr.last = p;
    requestRender();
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
  if (!ptr.down) return;
  ptr.down = false;
  const p = docPos(e);
  const t = App.tool;

  if (t === 'brush' || t === 'pencil' || t === 'eraser' || t === 'stamp'){
    endStroke();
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
