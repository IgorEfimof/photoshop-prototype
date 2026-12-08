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
  const docX = (sw.scrollLeft + px) / old;
  const docY = (sw.scrollTop + py) / old;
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
  if (App.selection){
    if (App.selection.path) drawAnts(App.selection.path);
    else drawAnts(rectPath(0.5, 0.5, App.doc.width - 1, App.doc.height - 1));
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
  if (App.needsOverlay || App.selection || marqueeDraft || lassoPts || cropRect){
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
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'photo.' + (type === 'image/jpeg' ? 'jpg' : 'png');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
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
  const d = App.doc;
  const target = toTop ? d.layers.length - 1 : 0;
  if (d.active === target) return;
  const [l] = d.layers.splice(d.active, 1);
  d.layers.splice(target, 0, l);
  d.active = target;
  pushHistory('Порядок слоёв');
  refreshLayers();
  requestRender();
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

    /* правка */
    'undo': () => undo(),
    'redo': () => redo(),
    'fill-fg': () => { if (App.doc){ fillSelection(App.fg, 'Заполнение основным'); } },
    'fill-bg': () => { if (App.doc){ fillSelection(App.bg, 'Заполнение фоновым'); } },
    'clear-selection': () => { if (App.doc) clearSelectionContent(); },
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
  ACTIONS['fx-sharpen'] = () => fxSharpen();
  ACTIONS['fx-emboss'] = () => fxEmboss();
  ACTIONS['fx-edges'] = () => fxEdges();
}

/* ── горячие клавиши ── */
const TOOL_KEYS = {
  KeyV: 'move', KeyM: 'marquee-rect', KeyO: 'marquee-ellipse', KeyL: 'lasso',
  KeyB: 'brush', KeyN: 'pencil', KeyE: 'eraser', KeyG: 'fill', KeyR: 'gradient',
  KeyT: 'text', KeyU: 'shape', KeyC: 'crop', KeyI: 'eyedropper', KeyS: 'stamp',
  KeyH: 'hand', KeyZ: 'zoom',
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
    if (ctrl && (code === 'Equal' || code === 'NumpadAdd')){ e.preventDefault(); dispatchAction('zoom-in'); return; }
    if (ctrl && code === 'Minus'){ e.preventDefault(); dispatchAction('zoom-out'); return; }
    if (ctrl && code === 'Digit0'){ e.preventDefault(); dispatchAction('zoom-fit'); return; }
    if (ctrl && code === 'Digit1'){ e.preventDefault(); dispatchAction('zoom-100'); return; }

    if (e.key === 'Delete' || e.key === 'Backspace'){ e.preventDefault(); dispatchAction('clear-selection'); return; }
    if (e.key === 'Enter' && cropRect){ e.preventDefault(); applyCropTool(); return; }
    if (e.key === 'Escape'){
      cancelCropTool();
      marqueeDraft = null; lassoPts = null;
      closeMenus();
      requestOverlay();
      return;
    }

    if (e.code === 'BracketLeft'){ e.preventDefault(); nudgeBrushSize(-2); return; }
    if (e.code === 'BracketRight'){ e.preventDefault(); nudgeBrushSize(2); return; }
    if (code === 'KeyX'){ const t = App.fg; App.fg = App.bg; App.bg = t; updateSwatches(); return; }
    if (code === 'KeyD'){ App.fg = '#000000'; App.bg = '#ffffff'; updateSwatches(); return; }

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
      });
    }
    e.target.value = '';
  });
  document.getElementById('filePlace').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) placeImageAsLayer(f);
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
