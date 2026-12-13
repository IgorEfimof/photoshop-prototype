'use strict';
/* ══════════════════════════════════════════════════════════════
   main.js — вид (зум/прокрутка), оверлей (муравьи, кроп), рендер-
   цикл, горячие клавиши, реестр действий меню, инициализация
   ══════════════════════════════════════════════════════════════ */

let overlayTick = 0;

/* ── размер холста на экране ── */
function syncDocSize(){
  const d = App.doc;
  if (!d) return;
  const w = Math.round(d.width * App.zoom);
  const h = Math.round(d.height * App.zoom);
  App.view.width = d.width;
  App.view.height = d.height;
  App.view.style.width = w + 'px';
  App.view.style.height = h + 'px';
  App.overlay.style.width = w + 'px';
  App.overlay.style.height = h + 'px';
  App.overlay.width = w;
  App.overlay.height = h;
  /* ресайз канваса очищает его содержимое — нужна перерисовка */
  requestRender();
  requestOverlay();
  updateStatusInfo();
}

/* ── масштаб ── */
function setZoom(z, sx, sy){
  if (!App.doc) return;
  const old = App.zoom;
  z = clamp(z, 0.05, 8);
  if (Math.abs(z - old) < 1e-6) return;
  const sw = document.getElementById('scrollwrap');
  const rect = App.view.getBoundingClientRect();
  const px = sx !== undefined ? sx - rect.left : sw.clientWidth / 2;
  const py = sy !== undefined ? sy - rect.top : sw.clientHeight / 2;
  const docX = (sx !== undefined ? px : sw.scrollLeft + px) / old;
  const docY = (sy !== undefined ? py : sw.scrollTop + py) / old;
  App.zoom = z;
  syncDocSize();
  sw.scrollLeft = docX * z - px;
  sw.scrollTop = docY * z - py;
  document.getElementById('st-zoom').textContent = Math.round(z * 100) + '%';
  requestOverlay();
}

function zoomBy(f, sx, sy){ setZoom(App.zoom * f, sx, sy); }

function zoomFit(){
  if (!App.doc) return;
  const sw = document.getElementById('scrollwrap');
  const k = Math.min(
    (sw.clientWidth - 44) / App.doc.width,
    (sw.clientHeight - 44) / App.doc.height
  );
  setZoom(clamp(k, 0.05, 8));
}

/* ── оверлей: муравьи, рамка кропа ── */
function drawOverlay(){
  const ov = App.overlay;
  if (!ov || !App.doc) return;
  const c = ov.getContext('2d');
  c.clearRect(0, 0, ov.width, ov.height);
  const z = App.zoom;
  c.setTransform(z, 0, 0, z, 0, 0);
  const lw = 1 / z;

  if (cropRect){
    const d = App.doc;
    c.fillStyle = 'rgba(0,0,0,.55)';
    c.beginPath();
    c.rect(0, 0, d.width, d.height);
    c.rect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    c.fill('evenodd');
    c.strokeStyle = '#ffd60a';
    c.lineWidth = lw;
    c.setLineDash([8 / z, 6 / z]);
    c.strokeRect(cropRect.x, cropRect.y, cropRect.w, cropRect.h);
    c.setLineDash([]);
  }

  const drawAnts = (path) => {
    c.lineWidth = lw;
    c.strokeStyle = '#000000';
    c.setLineDash([6 / z, 4 / z]);
    c.lineDashOffset = -(overlayTick + 5) / z;
    c.stroke(path);
    c.strokeStyle = '#ffffff';
    c.lineDashOffset = -overlayTick / z;
    c.stroke(path);
    c.setLineDash([]);
    c.lineDashOffset = 0;
  };

  if (marqueeDraft && marqueeDraft.path) drawAnts(marqueeDraft.path);
  if (lassoPts && lassoPts.length > 1){
    const p = new Path2D();
    p.moveTo(lassoPts[0].x, lassoPts[0].y);
    for (let i = 1; i < lassoPts.length; i++) p.lineTo(lassoPts[i].x, lassoPts[i].y);
    drawAnts(p);
  }

  /* многоугольное лассо: линии + резиновая нить к курсору */
  if (polyPts && polyPts.length){
    c.strokeStyle = '#ffffff';
    c.lineWidth = lw;
    c.setLineDash([4 / z, 3 / z]);
    c.beginPath();
    polyPts.forEach((pt, i) => i ? c.lineTo(pt.x, pt.y) : c.moveTo(pt.x, pt.y));
    if (App.mouseDoc && App.tool === 'lasso-poly') c.lineTo(App.mouseDoc.x, App.mouseDoc.y);
    c.stroke();
    c.setLineDash([]);
  }

  /* перо: контур, якоря, ручки, черновой сегмент */
  if (penPts && penPts.length){
    c.strokeStyle = '#4fd1ff';
    c.lineWidth = lw;
    c.stroke(penBuildPath(penPts));
    if (App.mouseDoc && App.tool === 'pen'){
      const lastA = penPts[penPts.length - 1];
      c.setLineDash([4 / z, 3 / z]);
      c.beginPath();
      c.moveTo(lastA.ax, lastA.ay);
      c.lineTo(App.mouseDoc.x, App.mouseDoc.y);
      c.stroke();
      c.setLineDash([]);
    }
    for (let pi = 0; pi < penPts.length; pi++){
      const pt = penPts[pi];
      if (pt.hx !== null){
        c.strokeStyle = '#8a8b94';
        c.beginPath();
        c.moveTo(pt.ax + pt.hx, pt.ay + pt.hy);
        c.lineTo(pt.ax, pt.ay);
        c.lineTo(pt.ax - pt.hx, pt.ay - pt.hy);
        c.stroke();
        c.fillStyle = '#ffffff';
        c.beginPath();
        c.arc(pt.ax + pt.hx, pt.ay + pt.hy, 3 / z, 0, Math.PI * 2);
        c.fill();
      }
      c.fillStyle = pi === 0 ? '#4fd1ff' : '#ffffff';
      c.strokeStyle = '#000000';
      c.beginPath();
      c.rect(pt.ax - 3.5 / z, pt.ay - 3.5 / z, 7 / z, 7 / z);
      c.fill();
      c.stroke();
    }
  }
  if (penDrag){
    c.strokeStyle = '#8a8b94';
    c.lineWidth = lw;
    c.beginPath();
    c.moveTo(penDrag.ax + penDrag.hx, penDrag.ay + penDrag.hy);
    c.lineTo(penDrag.ax, penDrag.ay);
    c.lineTo(penDrag.ax - penDrag.hx, penDrag.ay - penDrag.hy);
    c.stroke();
    c.fillStyle = '#ffd60a';
    c.beginPath();
    c.arc(penDrag.ax + penDrag.hx, penDrag.ay + penDrag.hy, 3 / z, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.arc(penDrag.ax - penDrag.hx, penDrag.ay - penDrag.hy, 3 / z, 0, Math.PI * 2);
    c.fill();
  }

  /* направляющие */
  for (const g of App.guides){
    c.strokeStyle = '#00c8ff';
    c.lineWidth = lw;
    c.beginPath();
    if (g.axis === 'h'){ c.moveTo(0, g.pos); c.lineTo(App.doc.width, g.pos); }
    else { c.moveTo(g.pos, 0); c.lineTo(g.pos, App.doc.height); }
    c.stroke();
  }
  if (guideDrag){
    c.strokeStyle = '#00c8ff';
    c.lineWidth = lw;
    c.setLineDash([6 / z, 4 / z]);
    c.beginPath();
    if (guideDrag.axis === 'h'){ c.moveTo(0, guideDrag.pos); c.lineTo(App.doc.width, guideDrag.pos); }
    else { c.moveTo(guideDrag.pos, 0); c.lineTo(guideDrag.pos, App.doc.height); }
    c.stroke();
    c.setLineDash([]);
  }

  /* рамка свободной трансформации */
  if (App.transform){
    const handles = transformHandles();
    c.strokeStyle = '#ffd60a';
    c.lineWidth = lw;
    c.setLineDash([4 / z, 4 / z]);
    c.beginPath();
    handles.slice(0, 4).forEach((pt, i) => i ? c.lineTo(pt.x, pt.y) : c.moveTo(pt.x, pt.y));
    c.closePath();
    c.stroke();
    c.setLineDash([]);
    for (const pt of handles){
      c.fillStyle = '#ffffff';
      c.strokeStyle = '#000000';
      c.beginPath();
      c.rect(pt.x - 4 / z, pt.y - 4 / z, 8 / z, 8 / z);
      c.fill();
      c.stroke();
    }
    const dd = App.doc;
    const cx = dd.width / 2 + App.transform.dx, cy = dd.height / 2 + App.transform.dy;
    c.beginPath();
    c.arc(cx, cy, 4 / z, 0, Math.PI * 2);
    c.fillStyle = '#ffd60a';
    c.fill();
  }

  if (App.selection){
    if (App.selection.path) drawAnts(App.selection.path);
    else drawAnts(rectPath(0.5, 0.5, App.doc.width - 1, App.doc.height - 1));
  }

  /* линейки: полосы с делениями вдоль верхнего и левого края */
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (App.rulers){
    c.fillStyle = 'rgba(28,29,34,.92)';
    c.fillRect(0, 0, ov.width, 14);
    c.fillRect(0, 0, 14, ov.height);
    c.strokeStyle = '#6a6b74';
    c.fillStyle = '#9a9ba4';
    c.font = '9px system-ui';
    c.beginPath();
    const stepDoc = z >= 1 ? 25 : z >= 0.5 ? 50 : 100;
    for (let dx = 0; dx <= App.doc.width; dx += stepDoc){
      const sx = dx * z;
      c.moveTo(sx + .5, 9);
      c.lineTo(sx + .5, 14);
      if (dx % (stepDoc * 2) === 0 && sx > 12) c.fillText(String(dx), sx + 2, 8);
    }
    for (let dy = 0; dy <= App.doc.height; dy += stepDoc){
      const sy = dy * z;
      c.moveTo(9, sy + .5);
      c.lineTo(14, sy + .5);
      if (dy % (stepDoc * 2) === 0 && sy > 12) c.fillText(String(dy), 1, sy + 8);
    }
    c.stroke();
  }

  c.setTransform(1, 0, 0, 1, 0, 0);
  if (cropRect){
    c.font = '12px system-ui';
    c.fillStyle = '#ffd60a';
    c.fillText(Math.round(cropRect.w) + '×' + Math.round(cropRect.h), cropRect.x * z + 6, cropRect.y * z + 16);
  }
}

/* ── рендер-цикл ── */
function loop(){
  if (App.needsRender){
    App.needsRender = false;
    composite();
  }
  if (App.needsOverlay || App.selection || marqueeDraft || lassoPts || polyPts ||
      penPts || penDrag || cropRect || guideDrag || App.transform){
    App.needsOverlay = false;
    overlayTick = (overlayTick + 1) % 60000;
    drawOverlay();
  }
  requestAnimationFrame(loop);
}

/* ── экспорт ── */
function exportAs(type){
  if (!App.doc){ setStatus('Нет документа'); return; }
  let c = getFlattened();
  if (type === 'image/jpeg'){
    const bg = mkCanvas(c.width, c.height);
    const bc = bg.getContext('2d');
    bc.fillStyle = '#ffffff';
    bc.fillRect(0, 0, c.width, c.height);
    bc.drawImage(c, 0, 0);
    c = bg;
  }
  c.toBlob((blob) => {
    if (!blob){
      setStatus('Не удалось создать файл изображения. Попробуйте уменьшить размер документа.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'photo.' + (type === 'image/jpeg' ? 'jpg' : 'png');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatus('Сохранено: ' + a.download + ' (' + c.width + '×' + c.height + ')');
  }, type, 0.92);
}

/* границы выделения по маске (для «Обрезать по выделению») */
function maskBounds(){
  const m = App.selection.mask;
  const data = m.getContext('2d').getImageData(0, 0, m.width, m.height).data;
  let minX = m.width, minY = m.height, maxX = -1, maxY = -1;
  for (let y = 0; y < m.height; y++){
    for (let x = 0; x < m.width; x++){
      if (data[(y * m.width + x) * 4 + 3] > 0){
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

function moveLayerEdge(toTop){
  const ent = activeEntry();
  const list = ent.parent;
  const idx = list.indexOf(ent.layer);
  const target = toTop ? list.length - 1 : 0;
  if (idx === target) return;
  const [l] = list.splice(idx, 1);
  list.splice(target, 0, l);
  pushHistory('Порядок слоёв');
  refreshLayers();
  requestRender();
}

/* ── PSD v5.0: бинарный экспорт (сплющенное изображение, PackBits RLE) ── */
function packBits(src){
  const out = [];
  const n = src.length;
  let i = 0;
  while (i < n){
    let run = 1;
    while (run < 128 && i + run < n && src[i + run] === src[i]) run++;
    if (run >= 2){
      out.push(257 - run, src[i]);
      i += run;
      continue;
    }
    const start = i;
    let len = 0;
    while (i < n && len < 128){
      let r = 1;
      while (r < 128 && i + r < n && src[i + r] === src[i]) r++;
      if (r >= 2) break;
      i++; len++;
    }
    out.push(len - 1);
    for (let k = start; k < start + len; k++) out.push(src[k]);
  }
  return new Uint8Array(out);
}

function exportPSD(){
  const d = App.doc;
  if (!d){ setStatus('Нет документа'); return; }
  setStatus('Готовлю PSD…');
  try {
    const flat = getFlattened();
    const img = flat.getContext('2d').getImageData(0, 0, d.width, d.height).data;
    const w = d.width, h = d.height;
    const channelCount = 4;
    const rowLengths = new Uint8Array(channelCount * h * 2);
    const getPackedRow = (channel, y) => {
      const row = new Uint8Array(w);
      for (let x = 0, p = (y * w) * 4 + channel; x < w; x++, p += 4) row[x] = img[p];
      return packBits(row);
    };

    // Сначала считаем длины строк: PSD хранит общую таблицу до RLE-данных.
    let lengthOffset = 0;
    for (let channel = 0; channel < channelCount; channel++){
      for (let y = 0; y < h; y++){
        const packed = getPackedRow(channel, y);
        if (packed.length > 65535) throw new Error('Строка изображения слишком велика для PSD RLE.');
        rowLengths[lengthOffset++] = (packed.length >> 8) & 255;
        rowLengths[lengthOffset++] = packed.length & 255;
      }
    }

    const headerBytes = [];
    const u16 = (v) => { headerBytes.push((v >> 8) & 255, v & 255); };
    const u32 = (v) => { headerBytes.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); };
    headerBytes.push(0x38, 0x42, 0x50, 0x53); // '8BPS'
    u16(1);
    for (let i = 0; i < 6; i++) headerBytes.push(0);
    u16(channelCount);
    u32(h); u32(w);
    u16(8);
    u16(3); // RGB
    u32(0); // цветовой режим
    u32(0); // ресурсы изображения
    u32(0); // слои и маски: сведённый экспорт
    u16(1); // PackBits RLE

    // Blob собирается из небольших строковых блоков, а не одного гигантского массива.
    const parts = [new Uint8Array(headerBytes), rowLengths];
    for (let channel = 0; channel < channelCount; channel++){
      for (let y = 0; y < h; y++) parts.push(getPackedRow(channel, y));
    }
    const blob = new Blob(parts, { type: 'image/vnd.adobe.photoshop' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'photo.psd';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    setStatus('Сохранено: photo.psd (' + w + '×' + h + ', RLE, сплющенное)');
  } catch (err) {
    setStatus('Не удалось создать PSD: ' + (err && err.message ? err.message : 'недостаточно памяти'));
  }
}

/* ── узоры v5.0 ── */
function definePattern(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  if (!App.selection){ setStatus('Выделите область будущего узора (M / L / W)'); return; }
  const b = maskBounds();
  if (!b){ setStatus('Пустое выделение'); return; }
  const flat = getFlattened();
  const c = mkCanvas(b.w, b.h);
  c.getContext('2d').drawImage(flat, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
  App.pattern = c;
  setStatus('Узор определён: ' + b.w + '×' + b.h + '. Правка → Заполнить узором');
}

function fillWithPattern(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  if (!App.pattern){ setStatus('Сначала определите узор: Правка → Определить узор'); return; }
  const l = activeLayer();
  if (l.kind === 'group'){ setStatus('Выберите слой внутри группы'); return; }
  const d = App.doc;
  const t = mkCanvas(d.width, d.height);
  const tc = t.getContext('2d');
  tc.fillStyle = tc.createPattern(App.pattern, 'repeat');
  tc.fillRect(0, 0, d.width, d.height);
  maskTemp(t);
  l.canvas.getContext('2d').drawImage(t, 0, 0);
  pushHistory('Заполнение узором');
  if (typeof refreshThumbs === 'function') refreshThumbs();
  requestRender();
  setStatus('Слой заполнен узором ' + App.pattern.width + '×' + App.pattern.height);
}

/* ── экранные режимы v5.0 (клавиша F, как в Photoshop) ── */
function cycleScreenMode(){
  App.screenMode = ((App.screenMode || 0) + 1) % 3;
  document.body.classList.toggle('screen-1', App.screenMode === 1);
  document.body.classList.toggle('screen-2', App.screenMode === 2);
  if (typeof zoomFit === 'function') zoomFit();
  setStatus([
    'Обычный режим (F — дальше)',
    'Панели скрыты (F — дальше)',
    'Только холст (F — обратно к обычному)',
  ][App.screenMode]);
}

/* ── реестр действий меню ── */
function registerActions(){
  Object.assign(ACTIONS, {
    /* файл */
    'new': () => {
      openDialog({
        title: 'Новый документ',
        fields: [
          { key: 'w', label: 'Ширина, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.width },
          { key: 'h', label: 'Высота, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.height },
          { key: 'white', label: 'Залить белым', type: 'checkbox', value: true },
        ],
        onOK: (v) => {
          createDocument(v.w, v.h, v.white, 'Новый документ');
          syncDocSize();
          refreshAllUI();
          zoomFit();
        },
      });
    },
    'open': () => document.getElementById('fileOpen').click(),
    'place': () => document.getElementById('filePlace').click(),
    'export-png': () => exportAs('image/png'),
    'export-jpg': () => exportAs('image/jpeg'),
    'export-psd': () => exportPSD(),

    /* правка */
    'undo': () => undo(),
    'redo': () => redo(),
    'fill-fg': () => { if (App.doc){ fillSelection(App.fg, 'Заполнение основным'); } },
    'fill-bg': () => { if (App.doc){ fillSelection(App.bg, 'Заполнение фоновым'); } },
    'clear-selection': () => { if (App.doc) clearSelectionContent(); },
    'pattern-define': () => definePattern(),
    'pattern-fill': () => fillWithPattern(),
    'select-all': () => { if (App.doc) selectAll(); },
    'deselect': () => deselect(),
    'invert-selection': () => { if (App.doc) invertSelection(); },

    /* изображение */
    'image-size': () => {
      openDialog({
        title: 'Размер изображения',
        fields: [
          { key: 'w', label: 'Ширина, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.width },
          { key: 'h', label: 'Высота, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.height },
          { key: 'keep', label: 'Сохранять пропорции', type: 'checkbox', value: true },
        ],
        onOK: (v) => {
          if (v.keep) v.h = Math.max(1, Math.round(v.w * App.doc.height / App.doc.width));
          resizeImage(v.w, v.h);
          setStatus('Размер изображения: ' + App.doc.width + '×' + App.doc.height);
        },
      });
    },
    'canvas-size': () => {
      openDialog({
        title: 'Размер холста (дополнение по центру)',
        fields: [
          { key: 'w', label: 'Ширина, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.width },
          { key: 'h', label: 'Высота, px', type: 'number', min: 1, max: MAX_DIM, value: App.doc.height },
        ],
        onOK: (v) => {
          resizeCanvas(v.w, v.h);
          setStatus('Размер холста: ' + App.doc.width + '×' + App.doc.height);
        },
      });
    },
    'crop-to-selection': () => {
      if (!App.selection){ setStatus('Сначала выделите область'); return; }
      const b = maskBounds();
      if (!b){ setStatus('Пустое выделение'); return; }
      cropDoc(b.x, b.y, b.w, b.h);
      setStatus('Обрезано по выделению: ' + b.w + '×' + b.h);
    },
    'rotate-cw': () => rotateDoc(1),
    'rotate-ccw': () => rotateDoc(-1),
    'rotate-180': () => rotateDoc(2),
    'flip-h': () => flipDoc('x'),
    'flip-v': () => flipDoc('y'),

    /* слой */
    'layer-new': () => { if (App.doc) addLayer(); },
    'layer-duplicate': () => { if (App.doc) duplicateLayer(); },
    'layer-delete': () => { if (App.doc) deleteLayer(); },
    'layer-up': () => reorderLayer(1),
    'layer-down': () => reorderLayer(-1),
    'layer-top': () => moveLayerEdge(true),
    'layer-bottom': () => moveLayerEdge(false),
    'layer-merge': () => mergeDown(),
    'layer-flatten': () => flattenImage(),
    'layer-style': () => openLayerStyleDialog(),
    'layer-edit-text': () => {
      const l = activeLayer();
      if (l && l.meta && l.meta.kind === 'text') openTextDialog(null, l.meta);
      else setStatus('Активный слой — не текстовый (создайте текст инструментом T)');
    },
    'layer-adj-new': () => openAdjustmentLayerDialog(),
    'layer-mask-add': () => { if (App.doc) addLayerMask(false); },
    'layer-mask-from-sel': () => {
      if (!App.selection){ setStatus('Сначала выделите область — иначе маска будет «показать всё»'); return; }
      addLayerMask(true);
    },
    'layer-mask-delete': () => deleteLayerMask(),
    'layer-center': () => { if (App.doc) alignLayerContent('center'); },
    'layer-align-left': () => { if (App.doc) alignLayerContent('left'); },
    'layer-align-hcenter': () => { if (App.doc) alignLayerContent('hcenter'); },
    'layer-align-right': () => { if (App.doc) alignLayerContent('right'); },
    'layer-align-top': () => { if (App.doc) alignLayerContent('top'); },
    'layer-align-vcenter': () => { if (App.doc) alignLayerContent('vcenter'); },
    'layer-align-bottom': () => { if (App.doc) alignLayerContent('bottom'); },
    'layer-group-new': () => { if (App.doc) addNewGroup(); },
    'layer-group-from': () => { if (App.doc) groupFromActive(); },
    'layer-ungroup': () => { if (App.doc) ungroupActive(); },
    'smart-convert': () => { if (App.doc) convertToSmartObject(); },
    'smart-edit': () => openSmartDialog(activeLayer()),

    /* выделение по цвету и проект */
    'select-color-range': () => openColorRangeDialog(),
    'project-save': () => saveProject(),
    'project-open': () => document.getElementById('fileProject').click(),

    /* трансформация и вид */
    'transform-start': () => { if (App.doc) startTransform(); },
    'toggle-rulers': () => {
      App.rulers = !App.rulers;
      requestOverlay();
      setStatus('Линейки ' + (App.rulers ? 'включены: тяните от края холста, чтобы создать направляющую' : 'выключены'));
    },
    'screen-mode': () => cycleScreenMode(),
    'clear-guides': () => {
      App.guides = [];
      requestOverlay();
      setStatus('Направляющие убраны');
    },

    /* вид */
    'zoom-in': () => zoomBy(1.25),
    'zoom-out': () => zoomBy(1 / 1.25),
    'zoom-fit': () => zoomFit(),
    'zoom-100': () => setZoom(1),
  });

  /* фильтры: диалоговые и прямые */
  for (const [name, spec] of Object.entries(FILTER_DIALOGS)){
    ACTIONS[name] = () => {
      if (!App.doc){ setStatus('Нет документа'); return; }
      openDialog({
        title: spec.title + ' (применяется к активному слою)',
        fields: spec.fields,
        onOK: (v) => spec.run(v),
      });
    };
  }
  ACTIONS['adj-invert'] = () => adjInvert();
  ACTIONS['adj-gray'] = () => adjGrayscale();
  ACTIONS['adj-sepia'] = () => adjSepia();
  ACTIONS['fx-gradmap'] = () => fxGradientMap();
  ACTIONS['adj-curves'] = () => openCurvesDialog(null);
  ACTIONS['fx-sharpen'] = () => fxSharpen();
  ACTIONS['fx-emboss'] = () => fxEmboss();
  ACTIONS['fx-edges'] = () => fxEdges();
}

/* ── горячие клавиши ──
   Как в Photoshop: W — волшебная палочка, O — осветлитель/затемнитель,
   M — переключение прямоугольного/овального выделения, F — экранные режимы,
   Ctrl+G — группа из слоя. */
const TOOL_KEYS = {
  KeyV: 'move', KeyM: 'marquee-rect', KeyO: 'dodgeburn', KeyL: 'lasso',
  KeyB: 'brush', KeyN: 'pencil', KeyE: 'eraser', KeyG: 'fill', KeyR: 'gradient',
  KeyT: 'text', KeyU: 'shape', KeyC: 'crop', KeyI: 'eyedropper', KeyS: 'stamp',
  KeyW: 'wand', KeyK: 'blurbrush', KeyQ: 'lasso-poly',
  KeyP: 'pen', KeyA: 'redeye', KeyH: 'hand', KeyZ: 'zoom',
};

function initKeyboard(){
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select'){
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const ctrl = e.ctrlKey || e.metaKey;
    const code = e.code;

    if (ctrl && e.shiftKey && code === 'KeyN'){ e.preventDefault(); dispatchAction('layer-new'); return; }
    if (ctrl && e.shiftKey && code === 'KeyZ'){ e.preventDefault(); dispatchAction('redo'); return; }
    if (ctrl && code === 'KeyZ'){ e.preventDefault(); dispatchAction('undo'); return; }
    if (ctrl && code === 'KeyY'){ e.preventDefault(); dispatchAction('redo'); return; }
    if (ctrl && code === 'KeyN'){ e.preventDefault(); dispatchAction('new'); return; }
    if (ctrl && code === 'KeyO'){ e.preventDefault(); dispatchAction('open'); return; }
    if (ctrl && code === 'KeyJ'){ e.preventDefault(); dispatchAction('layer-duplicate'); return; }
    if (ctrl && code === 'KeyE'){ e.preventDefault(); dispatchAction('layer-merge'); return; }
    if (ctrl && code === 'KeyA'){ e.preventDefault(); dispatchAction('select-all'); return; }
    if (ctrl && code === 'KeyD'){ e.preventDefault(); dispatchAction('deselect'); return; }
    if (ctrl && code === 'KeyI'){ e.preventDefault(); dispatchAction('adj-invert'); return; }
    if (ctrl && code === 'KeyT'){ e.preventDefault(); dispatchAction('transform-start'); return; }
    if (ctrl && code === 'KeyG'){ e.preventDefault(); dispatchAction('layer-group-from'); return; }
    if (ctrl && (code === 'Equal' || code === 'NumpadAdd')){ e.preventDefault(); dispatchAction('zoom-in'); return; }
    if (ctrl && code === 'Minus'){ e.preventDefault(); dispatchAction('zoom-out'); return; }
    if (ctrl && code === 'Digit0'){ e.preventDefault(); dispatchAction('zoom-fit'); return; }
    if (ctrl && code === 'Digit1'){ e.preventDefault(); dispatchAction('zoom-100'); return; }

    if (e.key === 'Delete' || e.key === 'Backspace'){ e.preventDefault(); dispatchAction('clear-selection'); return; }
    if (e.key === 'Enter'){
      if (App.transform){ e.preventDefault(); applyTransform(); return; }
      if (penPts){ e.preventDefault(); penFinish(); return; }
      if (polyPts){ e.preventDefault(); closePolyLasso(); return; }
      if (cropRect){ e.preventDefault(); applyCropTool(); return; }
      return;
    }
    if (e.key === 'Escape'){
      if (App.transform) cancelTransform();
      else if (penPts) penCancel();
      else if (polyPts) cancelPolyLasso();
      else {
        cancelCropTool();
        marqueeDraft = null; lassoPts = null;
      }
      closeMenus();
      requestOverlay();
      return;
    }

    if (e.code === 'BracketLeft'){ e.preventDefault(); nudgeBrushSize(-2); return; }
    if (e.code === 'BracketRight'){ e.preventDefault(); nudgeBrushSize(2); return; }
    if (code === 'KeyX'){ const t = App.fg; App.fg = App.bg; App.bg = t; updateSwatches(); return; }
    if (code === 'KeyD'){ App.fg = '#000000'; App.bg = '#ffffff'; updateSwatches(); return; }

    /* M — как в Photoshop: переключение прямоугольного и овального выделения */
    if (code === 'KeyM' && !ctrl){
      setTool(App.tool === 'marquee-rect' ? 'marquee-ellipse' : 'marquee-rect');
      return;
    }

    /* F — экранные режимы: обычный → панели скрыты → только холст */
    if (code === 'KeyF' && !ctrl){
      cycleScreenMode();
      return;
    }

    if (TOOL_KEYS[code] && !ctrl){ setTool(TOOL_KEYS[code]); return; }
  });
}

/* ── файлы ── */
function initFiles(){
  document.getElementById('fileOpen').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f){
      openImageAsDoc(f, 'Открыть изображение').then(() => {
        refreshAllUI();
        zoomFit();
        setStatus('Открыто: ' + f.name + ' (' + App.doc.width + '×' + App.doc.height + ')');
      }).catch((err) => {
        setStatus('Не удалось открыть изображение: ' + (err && err.message ? err.message : 'неизвестная ошибка'));
      });
    }
    e.target.value = '';
  });
  document.getElementById('filePlace').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) placeImageAsLayer(f).catch((err) => {
      setStatus('Не удалось добавить изображение: ' + (err && err.message ? err.message : 'неизвестная ошибка'));
    });
    e.target.value = '';
  });
  const fp = document.getElementById('fileProject');
  if (fp) fp.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f){
      setStatus('Открываю проект…');
      f.text().then(openProjectJSON).catch((err) => {
        setStatus('Не удалось открыть проект: ' + (err && err.message ? err.message : 'неизвестная ошибка'));
      });
    }
    e.target.value = '';
  });
}

/* ── запуск ── */
function init(){
  App.view = document.getElementById('view');
  App.overlay = document.getElementById('overlay');
  App.statusFn = setStatus;

  initTools();
  initFiles();
  registerActions();
  initKeyboard();

  createDocument(800, 600, true, 'Новый документ');
  syncDocSize();
  refreshAllUI();
  setTool('brush');
  zoomFit();
  setStatus('Готово: 800×600. Ctrl+O — открыть своё изображение');

  loop();
}

init();


/* ── VibeFeedback: публичная лента обратной связи ── */
const VF_WALL_API = "https://vibefeedback-api.rromanov2023.workers.dev";
const VF_WALL_PROJECT_ID = "g3beb9zQNe6FvMYfB4r5t9Dv";
const VF_WALL_TYPES = {idea:"Идея / улучшение",bug:"Ошибка",question:"Вопрос",praise:"Похвала"};
let vfWallRefreshTimer = null;
let vfWallLoading = false;

const vfWallTrigger=document.getElementById("btnFeedbackWall");
const VF_WALL_POSITION_KEY="photoshopPrototype.feedbackButtonPosition.v1";
let vfWallSuppressClick=false;
let vfWallSuppressTimer=null;
function setupFeedbackButtonPosition(){
  if(!vfWallTrigger)return;
  const clamp=(value,max)=>Math.max(0,Math.min(value,Math.max(0,max)));
  const applyPosition=(x,y)=>{
    const left=clamp(x,window.innerWidth-vfWallTrigger.offsetWidth);
    const top=clamp(y,window.innerHeight-vfWallTrigger.offsetHeight);
    vfWallTrigger.style.left=left+"px";
    vfWallTrigger.style.top=top+"px";
    vfWallTrigger.style.right="auto";
    vfWallTrigger.style.bottom="auto";
    return {x:left,y:top};
  };
  let saved=null;
  try{saved=JSON.parse(localStorage.getItem(VF_WALL_POSITION_KEY)||"null");}catch(_){}
  if(saved&&Number.isFinite(saved.x)&&Number.isFinite(saved.y))applyPosition(saved.x,saved.y);

  let pointerId=null,startX=0,startY=0,originX=0,originY=0,moved=false;
  vfWallTrigger.addEventListener("pointerdown",event=>{
    if(event.pointerType==="mouse"&&event.button!==0)return;
    pointerId=event.pointerId;
    startX=event.clientX;startY=event.clientY;
    const rect=vfWallTrigger.getBoundingClientRect();
    originX=rect.left;originY=rect.top;moved=false;
    // Не отменяем pointerdown: iOS Safari может из-за этого подавить
    // последующий обычный click по кнопке.
  });
  window.addEventListener("pointermove",event=>{
    if(pointerId===null||event.pointerId!==pointerId)return;
    const dx=event.clientX-startX,dy=event.clientY-startY;
    if(!moved&&Math.hypot(dx,dy)<4)return;
    moved=true;
    vfWallTrigger.classList.add("is-dragging");
    applyPosition(originX+dx,originY+dy);
    event.preventDefault();
  },{passive:false});
  const finish=event=>{
    if(pointerId===null||event.pointerId!==pointerId)return;
    if(moved){
      const rect=vfWallTrigger.getBoundingClientRect();
      try{localStorage.setItem(VF_WALL_POSITION_KEY,JSON.stringify({x:rect.left,y:rect.top}));}catch(_){}
      vfWallSuppressClick=true;
      if(vfWallSuppressTimer!==null)clearTimeout(vfWallSuppressTimer);
      vfWallSuppressTimer=setTimeout(()=>{
        vfWallSuppressClick=false;
        vfWallSuppressTimer=null;
      },500);
    }
    pointerId=null;
    vfWallTrigger.classList.remove("is-dragging");
  };
  window.addEventListener("pointerup",finish);
  window.addEventListener("pointercancel",finish);
  window.addEventListener("resize",()=>{
    if(!vfWallTrigger.style.left)return;
    const rect=vfWallTrigger.getBoundingClientRect();
    const pos=applyPosition(rect.left,rect.top);
    try{localStorage.setItem(VF_WALL_POSITION_KEY,JSON.stringify(pos));}catch(_){}
  });
}
if(vfWallTrigger){
  setupFeedbackButtonPosition();
  vfWallTrigger.addEventListener("click",event=>{
    if(vfWallSuppressClick){
      vfWallSuppressClick=false;
      if(vfWallSuppressTimer!==null){
        clearTimeout(vfWallSuppressTimer);
        vfWallSuppressTimer=null;
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    openFeedbackWall();
  });
}

function openFeedbackWall(){
  const modal=document.getElementById("feedbackWallModal");
  if(!modal)return;
  modal.hidden=false;
  modal.classList.add("open");
  loadFeedbackWall();
  if(vfWallRefreshTimer!==null)clearInterval(vfWallRefreshTimer);
  vfWallRefreshTimer=setInterval(()=>{
    if(modal.classList.contains("open"))loadFeedbackWall();
    else stopFeedbackWallRefresh();
  },30000);
}
function closeFeedbackWall(){
  const modal=document.getElementById("feedbackWallModal");
  if(modal){modal.classList.remove("open");modal.hidden=true;}
  stopFeedbackWallRefresh();
}
function stopFeedbackWallRefresh(){
  if(vfWallRefreshTimer!==null){clearInterval(vfWallRefreshTimer);vfWallRefreshTimer=null;}
}
function vfWallDate(value){
  const date=new Date(value);
  return Number.isNaN(date.getTime())?"":date.toLocaleString("ru-RU",{dateStyle:"medium",timeStyle:"short"});
}
function vfWallNode(tag,className,value){
  const node=document.createElement(tag);
  if(className)node.className=className;
  if(value!==undefined)node.textContent=value;
  return node;
}
function renderFeedbackWall(items){
  const list=document.getElementById("vfWallList");
  if(!list)return;
  list.replaceChildren();
  if(!items.length){
    list.appendChild(vfWallNode("p","vf-empty","Пока нет сообщений. Станьте первым, кто предложит улучшение!"));
    return;
  }
  items.forEach(item=>{
    const card=vfWallNode("article","vf-post");
    const head=vfWallNode("div","vf-post-head");
    head.appendChild(vfWallNode("span","vf-kind",VF_WALL_TYPES[item.type]||"Сообщение"));
    head.appendChild(vfWallNode("time","vf-date",vfWallDate(item.created_at)));
    card.appendChild(head);
    card.appendChild(vfWallNode("p","vf-post-text",item.text||""));
    if(Array.isArray(item.replies)&&item.replies.length){
      const replies=vfWallNode("div","vf-replies");
      item.replies.forEach(reply=>{
        const entry=vfWallNode("div","vf-reply");
        entry.appendChild(vfWallNode("strong","",reply.author||"Команда"));
        entry.appendChild(vfWallNode("span","",reply.message||""));
        replies.appendChild(entry);
      });
      card.appendChild(replies);
    }
    list.appendChild(card);
  });
}
async function loadFeedbackWall(){
  if(vfWallLoading)return;
  vfWallLoading=true;
  const status=document.getElementById("vfWallStatus");
  if(status)status.textContent="Загружаем обсуждение…";
  try{
    const response=await fetch(VF_WALL_API+"/api/public/projects/"+encodeURIComponent(VF_WALL_PROJECT_ID)+"/feed",{method:"GET",cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.ok)throw new Error(result.error||"Не удалось загрузить ленту");
    renderFeedbackWall(Array.isArray(result.items)?result.items:[]);
    if(status)status.textContent=result.items&&result.items.length?"Публичная лента пользователей Photoshop Prototype":"";
  }catch(error){
    if(status)status.textContent="Не удалось подключиться к ленте. Попробуйте обновить её позже.";
    console.error("VibeFeedback feed:",error);
  }finally{vfWallLoading=false;}
}
const vfWallForm=document.getElementById("vfWallForm");
if(vfWallForm)vfWallForm.addEventListener("submit",async event=>{
  event.preventDefault();
  const button=document.getElementById("vfWallSubmit");
  const message=document.getElementById("vfWallText");
  const email=document.getElementById("vfWallEmail");
  const status=document.getElementById("vfWallStatus");
  const text=message.value.trim();
  if(text.length<3){message.focus();return;}
  button.disabled=true;
  button.textContent="Публикуем…";
  try{
    const response=await fetch(VF_WALL_API+"/api/public/projects/"+encodeURIComponent(VF_WALL_PROJECT_ID)+"/feed",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({type:document.getElementById("vfWallType").value,text,email:email.value.trim(),page:location.pathname})
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!result.ok)throw new Error(result.error||"Не удалось опубликовать сообщение");
    message.value="";
    email.value="";
    if(status)status.textContent="Сообщение опубликовано. Спасибо за предложение!";
    await loadFeedbackWall();
    if(status)status.textContent="Сообщение опубликовано. Спасибо за предложение!";
  }catch(error){
    if(status)status.textContent=error.message||"Ошибка отправки сообщения";
  }finally{
    button.disabled=false;
    button.textContent="Опубликовать сообщение";
  }
});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape")closeFeedbackWall();
});
