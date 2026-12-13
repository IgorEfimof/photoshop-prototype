'use strict';
/* ══════════════════════════════════════════════════════════════
   state.js — модель документа: слои, выделение, история, композиция
   ══════════════════════════════════════════════════════════════ */

const MAX_DIM = 3000;          // предел размера холста
const HISTORY_MAX = 20;        // глубина истории

const App = {
  doc: null,            // {width, height, layers:[], active}
  view: null,           // основной canvas (устанавливает main.js)
  overlay: null,        // canvas поверх (муравьи, кроп)
  selection: null,      // {mask: canvas, path: Path2D|null}
  tool: 'brush',
  fg: '#ff3b30', bg: '#ffffff',
  brush: { size: 20, hardness: 60, opacity: 100 },
  fillTolerance: 30,
  wandTolerance: 30,                         // волшебная палочка
  paths: [],                                 // сохранённые контуры пера
  pattern: null,                             // узор (canvas) для заполнения
  screenMode: 0,                             // экранный режим (F)
  gradient: { type: 'linear', mode: 'fg-bg' },
  textStyle: { size: 48, family: 'Arial', bold: false, italic: false,
               tracking: 0, lineHeight: 1.25, align: 'left', underline: false },
  shape: { kind: 'rect', stroke: 0 },
  zoom: 1,
  dodge: { mode: 'dodge', exposure: 30 },   // осветлитель/затемнитель
  smudgeStrength: 60,                        // палец
  blurBrush: { mode: 'blur', strength: 50 }, // размытие/резкость кистью
  rulers: true,                              // линейки
  guides: [],                                // направляющие [{axis:'h'|'v', pos}]
  transform: null,                           // свободная трансформация
  // живой предпросмотр штриха (кисть/ластик/штамп/фигуры/градиент)
  strokeShape: null, strokeColored: null, strokeLayerId: 0,
  strokeOpacity: 1, strokeMode: 'over', strokeName: '',
  needsRender: true, needsOverlay: true,
  history: [], historyIndex: -1,
  statusFn: null,       // setStatus из ui.js
};

/* ── утилиты ── */
function mkCanvas(w, h){
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }
function setStatus(msg){ if (App.statusFn) App.statusFn(msg); }
function requestRender(){ App.needsRender = true; }
function requestOverlay(){ App.needsOverlay = true; }

const BLEND_MODES = [
  ['normal','Обычный'], ['multiply','Умножение'], ['screen','Экран'],
  ['overlay','Перекрытие'], ['darken','Замена тёмным'], ['lighten','Замена светлым'],
  ['color-dodge','Осветление основы'], ['color-burn','Затемнение основы'],
  ['hard-light','Жёсткий свет'], ['soft-light','Мягкий свет'],
  ['difference','Разница'], ['exclusion','Исключение'],
  ['hue','Цветовой тон'], ['saturation','Насыщенность'],
  ['color','Цветность'], ['luminosity','Яркость'],
];
function blendCanvas(name){ return name === 'normal' ? 'source-over' : name; }

/* ── документ и слои ── */
let LAYER_ID = 1;

/* стили слоя (как в Photoshop: тень и обводка) */
function defaultLayerStyle(){
  return {
    shadow: { on: false, color: '#000000', dx: 8, dy: 8, blur: 10, opacity: 70 },
    stroke: { on: false, color: '#ff0000', width: 4 },
  };
}

function newLayer(name){
  const d = App.doc;
  const l = {
    id: LAYER_ID++, name: name || ('Слой ' + LAYER_ID),
    canvas: mkCanvas(d ? d.width : 100, d ? d.height : 100),
    visible: true, opacity: 100, blend: 'normal', x: 0, y: 0,
    style: defaultLayerStyle(),   // стили слоя
    meta: null,                   // метаданные (например, редактируемый текст)
    kind: 'pixel',                // 'pixel' | 'adjustment' | 'smart' | 'group'
    adj: null,                    // {type, params} для корректирующего слоя
    smart: null,                  // {orig: canvas, steps: []} для смарт-объекта
    children: null,               // слои внутри группы
    collapsed: false,             // группа свёрнута
    mask: null,                   // маска слоя (альфа-канал)
    maskOn: false,                // маска включена
    editMask: false,              // рисуем по маске, а не по содержимому
    _styleDirty: true, _shadowCanvas: null, _strokeCanvas: null,
  };
  return l;
}

/* ── плоский список слоёв (сверху вниз, с глубиной вложенности) ── */
function getFlatLayers(){
  const out = [];
  (function walk(list, depth){
    for (let i = list.length - 1; i >= 0; i--){
      const l = list[i];
      out.push({ layer: l, depth, parent: list });
      if (l.kind === 'group' && l.children && l.children.length && !l.collapsed){
        walk(l.children, depth + 1);
      }
    }
  })(App.doc.layers, 0);
  return out;
}

function activeEntry(){
  if (!App.doc) return null;
  const flat = getFlatLayers();
  App.doc.active = clamp(App.doc.active, 0, flat.length - 1);
  return flat[App.doc.active];
}

function activeLayer(){
  if (!App.doc) return null;
  const flat = getFlatLayers();
  App.doc.active = clamp(App.doc.active, 0, flat.length - 1);
  return flat[App.doc.active].layer;
}

/* поиск слоя по id во всём дереве (для трансформации и штриха) */
function findLayerById(list, id){
  for (const l of list){
    if (l.id === id) return l;
    if (l.kind === 'group' && l.children && l.children.length){
      const f = findLayerById(l.children, id);
      if (f) return f;
    }
  }
  return null;
}

/* сделать слой активным по ссылке на объект */
function setActiveLayer(obj){
  const flat = getFlatLayers();
  const fi = flat.findIndex(e => e.layer === obj);
  if (fi >= 0) App.doc.active = fi;
}

function newGroup(name){
  const l = newLayer(name || 'Группа ' + LAYER_ID);
  l.kind = 'group';
  l.canvas = null;
  l.children = [];
  return l;
}

function createDocument(w, h, whiteBg, title){
  w = Math.round(w); h = Math.round(h);
  App.doc = { width: w, height: h, layers: [], active: 0 };
  const bg = newLayer('Фон');
  if (whiteBg){
    bg.canvas.getContext('2d').fillStyle = '#ffffff';
    bg.canvas.getContext('2d').fillRect(0, 0, w, h);
  }
  App.doc.layers.push(bg);
  App.doc.active = 0;
  App.selection = null;
  App.transform = null;
  App.guides = [];
  App.history = []; App.historyIndex = -1;
  pushHistory(title || 'Новый документ');
  return App.doc;
}

/* ── выделение ── */
function makeSelection(path){
  const d = App.doc;
  const mask = mkCanvas(d.width, d.height);
  const mc = mask.getContext('2d');
  mc.fillStyle = '#ffffff';
  mc.fill(path);
  App.selection = { mask, path };
  requestOverlay();
}

/* выделение по готовой маске (цветовой диапазон, контур пера) */
function makeSelectionFromMask(mask, hint){
  App.selection = { mask, path: null };
  requestOverlay();
  updateSelStatus();
  setStatus(hint || 'Выделение по маске (граница не отображается)');
}

function rectPath(x, y, w, h){
  const p = new Path2D();
  p.rect(x, y, w, h);
  return p;
}

function selectAll(){
  makeSelection(rectPath(0, 0, App.doc.width, App.doc.height));
  setStatus('Выделен весь холст');
}

function deselect(){
  App.selection = null;
  requestOverlay();
  updateSelStatus();
}

function invertSelection(){
  if (!App.selection){ selectAll(); return; }
  const m = App.selection.mask;
  const inv = mkCanvas(m.width, m.height);
  const ic = inv.getContext('2d');
  ic.fillStyle = '#fff';
  ic.fillRect(0, 0, inv.width, inv.height);
  ic.globalCompositeOperation = 'destination-out';
  ic.drawImage(m, 0, 0);
  App.selection = { mask: inv, path: null };
  requestOverlay();
  updateSelStatus();
}

function updateSelStatus(){
  const el = document.getElementById('st-sel');
  if (el) el.textContent = App.selection ? 'выделение активно' : '';
}

/* маскирует временный холст текущим выделением (оставляет только выделенное) */
function maskTemp(temp){
  if (!App.selection) return temp;
  const t = temp.getContext('2d');
  t.globalCompositeOperation = 'destination-in';
  t.drawImage(App.selection.mask, 0, 0);
  t.globalCompositeOperation = 'source-over';
  return temp;
}

function fillSelection(color, name){
  const l = activeLayer();
  const t = mkCanvas(App.doc.width, App.doc.height);
  t.getContext('2d').fillStyle = color;
  t.getContext('2d').fillRect(0, 0, t.width, t.height);
  maskTemp(t);
  l.canvas.getContext('2d').drawImage(t, 0, 0);
  pushHistory(name || 'Заполнение');
  requestRender();
}

function clearSelectionContent(){
  const l = activeLayer();
  const lc = l.canvas.getContext('2d');
  if (App.selection){
    lc.save();
    lc.globalCompositeOperation = 'destination-out';
    lc.drawImage(App.selection.mask, 0, 0);
    lc.restore();
  } else {
    lc.clearRect(0, 0, l.canvas.width, l.canvas.height);
  }
  pushHistory('Очистка');
  requestRender();
}

/* ── история (снимки после каждой операции) ── */
function snapshotLayer(l){
  const s = {
    id: l.id, name: l.name, visible: l.visible, opacity: l.opacity,
    blend: l.blend, x: l.x || 0, y: l.y || 0,
    style: JSON.parse(JSON.stringify(l.style)),
    meta: l.meta ? JSON.parse(JSON.stringify(l.meta)) : null,
    kind: l.kind || 'pixel',
    adj: l.adj ? JSON.parse(JSON.stringify(l.adj)) : null,
    smart: l.smart ? {
      steps: JSON.parse(JSON.stringify(l.smart.steps)),
      orig: l.smart.orig.toDataURL('image/png'),
    } : null,
    collapsed: !!l.collapsed,
    maskOn: !!l.maskOn,
    maskData: l.mask ? l.mask.toDataURL('image/png') : null,
    data: l.canvas ? l.canvas.toDataURL('image/png') : null,
  };
  if (l.kind === 'group') s.children = (l.children || []).map(snapshotLayer);
  return s;
}

function snapshotState(){
  const d = App.doc;
  return {
    w: d.width, h: d.height, active: d.active,
    layers: d.layers.map(snapshotLayer),
  };
}

function pushHistory(name){
  App.history.length = App.historyIndex + 1;
  App.history.push({ name, state: snapshotState() });
  if (App.history.length > HISTORY_MAX) App.history.shift();
  App.historyIndex = App.history.length - 1;
  for (const l of App.doc.layers) l._styleDirty = true;
  if (typeof renderHistory === 'function') renderHistory();
  if (typeof updateHistogramSoon === 'function') updateHistogramSoon();
}

async function restoreLayer(s, w, h){
  const l = newLayer(s.name);
  l.id = s.id;
  l.visible = s.visible; l.opacity = s.opacity;
  l.blend = s.blend; l.x = s.x || 0; l.y = s.y || 0;
  l.style = s.style ? JSON.parse(JSON.stringify(s.style)) : defaultLayerStyle();
  l.meta = s.meta ? JSON.parse(JSON.stringify(s.meta)) : null;
  l.kind = s.kind || 'pixel';
  l.adj = s.adj ? JSON.parse(JSON.stringify(s.adj)) : null;
  l.collapsed = !!s.collapsed;
  if (l.kind === 'group'){
    l.canvas = null;
    l.children = [];
    for (const cs of (s.children || [])) l.children.push(await restoreLayer(cs, w, h));
    if (s.maskData){
      const mimg = await loadImg(s.maskData);
      l.mask = mkCanvas(w, h);
      l.mask.getContext('2d').drawImage(mimg, 0, 0);
      l.maskOn = s.maskOn !== false;
    }
    return l;
  }
  const img = await loadImg(s.data);
  l.canvas = mkCanvas(w, h);
  l.canvas.getContext('2d').drawImage(img, 0, 0);
  if (s.smart){
    const oimg = await loadImg(s.smart.orig);
    const orig = mkCanvas(w, h);
    orig.getContext('2d').drawImage(oimg, 0, 0);
    l.kind = 'smart';
    l.smart = { orig, steps: s.smart.steps ? JSON.parse(JSON.stringify(s.smart.steps)) : [] };
    rebuildSmart(l);
  }
  if (s.maskData){
    const mimg = await loadImg(s.maskData);
    l.mask = mkCanvas(w, h);
    l.mask.getContext('2d').drawImage(mimg, 0, 0);
    l.maskOn = s.maskOn !== false;
  }
  return l;
}

async function restoreState(st){
  const layers = [];
  for (const s of st.layers) layers.push(await restoreLayer(s, st.w, st.h));
  App.doc = { width: st.w, height: st.h, layers, active: st.active };
  App.selection = null;
  App.strokeShape = null;
  App.strokeColored = null;
  App.strokeLayerId = 0;
  if (typeof syncDocSize === 'function') syncDocSize();
  updateSelStatus();
  if (typeof refreshAllUI === 'function') refreshAllUI();
  requestRender(); requestOverlay();
}

async function undo(){
  if (App.historyIndex > 0){
    App.historyIndex--;
    await restoreState(App.history[App.historyIndex].state);
    if (typeof renderHistory === 'function') renderHistory();
    setStatus('Отменено: ' + App.history[App.historyIndex + 1].name);
  } else setStatus('Отменять больше нечего');
}

async function redo(){
  if (App.historyIndex < App.history.length - 1){
    App.historyIndex++;
    await restoreState(App.history[App.historyIndex].state);
    if (typeof renderHistory === 'function') renderHistory();
    setStatus('Возвращено: ' + App.history[App.historyIndex].name);
  } else setStatus('Возвращать больше нечего');
}

async function jumpToHistory(i){
  if (i < 0 || i >= App.history.length || i === App.historyIndex) return;
  App.historyIndex = i;
  await restoreState(App.history[i].state);
  if (typeof renderHistory === 'function') renderHistory();
  setStatus('История: ' + App.history[i].name);
}

/* ── стили слоя: кэш тени и обводки ──
   Силуэт строится от ИТОГОВОГО содержимого (с учётом маски). */
function makeSilhouette(content, cx, cy, color){
  const d = App.doc;
  const sil = mkCanvas(d.width, d.height);
  const sc = sil.getContext('2d');
  sc.drawImage(content, cx, cy);
  sc.globalCompositeOperation = 'source-in';
  sc.fillStyle = color;
  sc.fillRect(0, 0, d.width, d.height);
  return sil;
}

function buildStyleCache(l, content, cx, cy){
  const d = App.doc;
  l._shadowCanvas = null;
  l._strokeCanvas = null;
  const st = l.style;
  if (st.shadow.on){
    const sil = makeSilhouette(content, cx, cy, st.shadow.color);
    const sh = mkCanvas(d.width, d.height);
    const shc = sh.getContext('2d');
    shc.filter = 'blur(' + st.shadow.blur + 'px)';
    shc.drawImage(sil, st.shadow.dx, st.shadow.dy);
    shc.filter = 'none';
    l._shadowCanvas = sh;
  }
  if (st.stroke.on){
    const sil = makeSilhouette(content, cx, cy, st.stroke.color);
    const stk = mkCanvas(d.width, d.height);
    const kc = stk.getContext('2d');
    const r = Math.max(1, st.stroke.width / 2);
    for (let i = 0; i < 16; i++){
      const a = i / 16 * Math.PI * 2;
      kc.drawImage(sil, Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r));
    }
    if (st.stroke.width > 4){
      for (let i = 0; i < 16; i++){
        const a = i / 16 * Math.PI * 2 + Math.PI / 16;
        kc.drawImage(sil, Math.round(Math.cos(a) * r * 0.5), Math.round(Math.sin(a) * r * 0.5));
      }
    }
    l._strokeCanvas = stk;
  }
  l._styleDirty = false;
}

/* ── свободная трансформация: матрица ──
   M = перенос в центр холста → сдвиг (dx,dy) → поворот → масштаб */
function transformMatrix(t){
  const d = App.doc;
  const cx = d.width / 2, cy = d.height / 2;
  const cos = Math.cos(t.rot), sin = Math.sin(t.rot);
  const a = t.sx * cos, b = t.sx * sin, c = -t.sy * sin, dd = t.sy * cos;
  return {
    a, b, c, d: dd,
    e: cx + t.dx - (a * cx + c * cy),
    f: cy + t.dy - (b * cx + dd * cy),
  };
}

function transformPoint(m, x, y){
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}

/* ── рендер списка слоёв в контекст (группы — рекурсивно) ──
   Общий для экрана (composite), сведения (getFlattened) и групп. */
function renderLayersTo(ctx, list){
  const d = App.doc;
  const act = activeLayer();
  for (const l of list){
    if (!l.visible) continue;

    /* группа: дети собираются в отдельный холст, затем
       накладываются с непрозрачностью и режимом наложения группы */
    if (l.kind === 'group'){
      if (!l.children || !l.children.length) continue;
      const tmp = mkCanvas(d.width, d.height);
      const tc = tmp.getContext('2d');
      renderLayersTo(tc, l.children);
      if (l.mask && l.maskOn){
        tc.globalCompositeOperation = 'destination-in';
        tc.drawImage(l.mask, 0, 0);
        tc.globalCompositeOperation = 'source-over';
      }
      ctx.save();
      ctx.globalAlpha = l.opacity / 100;
      ctx.globalCompositeOperation = blendCanvas(l.blend);
      ctx.drawImage(tmp, 0, 0);
      ctx.restore();
      continue;
    }

    /* корректирующий слой: правит всё, что уже нарисовано (в своей группе) */
    if (l.kind === 'adjustment'){
      if (l.adj && typeof applyAdjustmentToCanvas === 'function'){
        if (l.mask && l.maskOn && typeof applyAdjustmentToCanvasMasked === 'function'){
          applyAdjustmentToCanvasMasked(ctx.canvas, l.adj, l.opacity / 100, l.mask);
        } else {
          applyAdjustmentToCanvas(ctx.canvas, l.adj, l.opacity / 100);
        }
      }
      continue;
    }

    const isT = App.transform && App.transform.layerId === l.id;
    const useMask = l.mask && l.maskOn && !isT;

    /* содержимое слоя с учётом маски */
    let content = l.canvas, cx = l.x, cy = l.y;
    if (useMask){
      const tmp = mkCanvas(d.width, d.height);
      const tc = tmp.getContext('2d');
      tc.drawImage(l.canvas, l.x, l.y);
      tc.globalCompositeOperation = 'destination-in';
      tc.drawImage(l.mask, 0, 0);
      /* живой предпросмотр штриха по маске */
      if (act && l.id === App.strokeLayerId && l.editMask &&
          (App.strokeColored || App.strokeShape)){
        if (App.strokeMode === 'erase'){
          tc.globalCompositeOperation = 'destination-out';
          tc.drawImage(App.strokeShape, 0, 0);
        } else {
          tc.drawImage(App.strokeColored, 0, 0);
        }
        tc.globalCompositeOperation = 'source-over';
      }
      content = tmp; cx = 0; cy = 0;
    }

    if (l._styleDirty && !isT) buildStyleCache(l, content, cx, cy);

    ctx.save();
    ctx.globalAlpha = l.opacity / 100;
    if (isT){
      const m = transformMatrix(App.transform);
      ctx.transform(m.a, m.b, m.c, m.d, m.e, m.f);
      ctx.drawImage(l.canvas, 0, 0);
      ctx.restore();
      continue;
    }
    ctx.globalCompositeOperation = blendCanvas(l.blend);
    /* стили слоя: тень и обводка под содержимым */
    const st = l.style;
    if (st.shadow.on && l._shadowCanvas){
      ctx.save();
      ctx.globalAlpha = st.shadow.opacity / 100;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(l._shadowCanvas, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = l.opacity / 100;
      ctx.globalCompositeOperation = blendCanvas(l.blend);
    }
    if (st.stroke.on && l._strokeCanvas){
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(l._strokeCanvas, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = l.opacity / 100;
      ctx.globalCompositeOperation = blendCanvas(l.blend);
    }
    ctx.drawImage(content, cx, cy);
    ctx.restore();

    /* предпросмотр штриха по содержимому (не по маске) */
    if (act && l.id === App.strokeLayerId && !(useMask && l.editMask) &&
        (App.strokeColored || App.strokeShape)){
      ctx.save();
      ctx.globalAlpha = App.strokeOpacity;
      if (App.strokeMode === 'erase'){
        ctx.globalCompositeOperation = 'destination-out';
        ctx.drawImage(App.strokeShape, l.x, l.y);
      } else if (App.strokeColored){
        ctx.drawImage(App.strokeColored, l.x, l.y);
      }
      ctx.restore();
    }
  }
}

/* ── композиция слоёв на экран ── */
function composite(){
  const d = App.doc;
  if (!d || !App.view) return;
  const v = App.view.getContext('2d');
  v.clearRect(0, 0, App.view.width, App.view.height);
  renderLayersTo(v, d.layers);
}

/* плоское изображение документа (для экспорта, пипетки, гистограммы) */
function getFlattened(){
  const d = App.doc;
  const c = mkCanvas(d.width, d.height);
  renderLayersTo(c.getContext('2d'), d.layers);
  return c;
}

/* ── маски слоя (в том числе на корректирующих слоях) ── */
function addLayerMask(fromSelection){
  const l = activeLayer();
  if (!l){ setStatus('Нет документа'); return; }
  if (l.mask){ setStatus('У слоя уже есть маска'); return; }
  const d = App.doc;
  const m = mkCanvas(d.width, d.height);
  const mc = m.getContext('2d');
  if (fromSelection && App.selection){
    mc.drawImage(App.selection.mask, 0, 0);   // видна только выделенная область
  } else {
    mc.fillStyle = '#ffffff';
    mc.fillRect(0, 0, d.width, d.height);     // маска «показать всё»
  }
  l.mask = m; l.maskOn = true; l.editMask = false;
  pushHistory(fromSelection ? 'Маска из выделения' : 'Маска слоя');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  setStatus('Маска добавлена: клик по чипу ▣ у слоя — рисовать по маске (кисть открывает, ластик скрывает)');
}

function deleteLayerMask(){
  const l = activeLayer();
  if (!l || !l.mask){ setStatus('У слоя нет маски'); return; }
  l.mask = null; l.maskOn = false; l.editMask = false;
  pushHistory('Удаление маски');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
}

/* ── корректирующие слои ── */
function addAdjustmentLayer(type, params){
  const d = App.doc;
  if (!d){ setStatus('Нет документа'); return null; }
  const def = (typeof ADJUSTMENTS !== 'undefined') && ADJUSTMENTS[type];
  const l = newLayer(def ? def.name + ' (коррекция)' : 'Коррекция');
  l.kind = 'adjustment';
  l.adj = { type, params: JSON.parse(JSON.stringify(params || {})) };
  const ent = activeEntry();
  const idx = ent.parent.indexOf(ent.layer);
  ent.parent.splice(idx + 1, 0, l);
  setActiveLayer(l);
  pushHistory('Корректирующий слой');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  return l;
}

/* обход всех нек-групповых слоёв дерева (для операций над холстом) */
function eachPixelLayer(list, fn){
  for (const l of list){
    if (l.kind === 'group'){ eachPixelLayer(l.children || [], fn); continue; }
    fn(l);
  }
}

/* ── операции над документом ── */
function resizeImage(w, h){
  const d = App.doc;
  w = Math.round(clamp(w, 1, MAX_DIM)); h = Math.round(clamp(h, 1, MAX_DIM));
  eachPixelLayer(d.layers, (l) => {
    const c = mkCanvas(w, h);
    c.getContext('2d').drawImage(l.canvas, 0, 0, w, h);
    l.canvas = c;
    if (l.mask){
      const m = mkCanvas(w, h);
      m.getContext('2d').drawImage(l.mask, 0, 0, w, h);
      l.mask = m;
    }
  });
  d.width = w; d.height = h;
  App.selection = null;
  syncDocSize();
  updateSelStatus();
  pushHistory('Размер изображения');
  requestRender(); requestOverlay();
}

function resizeCanvas(w, h){
  const d = App.doc;
  w = Math.round(clamp(w, 1, MAX_DIM)); h = Math.round(clamp(h, 1, MAX_DIM));
  const dx = Math.round((w - d.width) / 2), dy = Math.round((h - d.height) / 2);
  eachPixelLayer(d.layers, (l) => {
    const c = mkCanvas(w, h);
    c.getContext('2d').drawImage(l.canvas, dx, dy);
    l.canvas = c;
    l.x += dx; l.y += dy;
    if (l.mask){
      const m = mkCanvas(w, h);
      m.getContext('2d').drawImage(l.mask, dx, dy);
      l.mask = m;
    }
  });
  d.width = w; d.height = h;
  App.selection = null;
  syncDocSize();
  updateSelStatus();
  pushHistory('Размер холста');
  requestRender(); requestOverlay();
}

function cropDoc(x, y, w, h){
  const d = App.doc;
  x = Math.round(x); y = Math.round(y);
  w = Math.round(clamp(w, 1, MAX_DIM)); h = Math.round(clamp(h, 1, MAX_DIM));
  eachPixelLayer(d.layers, (l) => {
    const c = mkCanvas(w, h);
    c.getContext('2d').drawImage(l.canvas, l.x - x, l.y - y);
    l.canvas = c;
    l.x = 0; l.y = 0;
    if (l.mask){
      const m = mkCanvas(w, h);
      m.getContext('2d').drawImage(l.mask, -x, -y);
      l.mask = m;
    }
  });
  d.width = w; d.height = h;
  App.selection = null;
  syncDocSize();
  updateSelStatus();
  pushHistory('Кадрирование');
  requestRender(); requestOverlay();
}

function rotateDoc(dir){ // 1 — по часовой, -1 — против, 2 — на 180°
  const d = App.doc;
  const swap = dir !== 2;
  const nw = swap ? d.height : d.width, nh = swap ? d.width : d.height;
  const rotFn = (src, w0, h0) => {
    const c = mkCanvas(nw, nh);
    const cx = c.getContext('2d');
    cx.translate(nw / 2, nh / 2);
    cx.rotate(dir === 1 ? Math.PI / 2 : dir === -1 ? -Math.PI / 2 : Math.PI);
    cx.drawImage(src, -w0 / 2, -h0 / 2);
    return c;
  };
  eachPixelLayer(d.layers, (l) => {
    l.canvas = rotFn(l.canvas, d.width, d.height);
    l.x = 0; l.y = 0;
    if (l.mask) l.mask = rotFn(l.mask, d.width, d.height);
  });
  d.width = nw; d.height = nh;
  App.selection = null;
  syncDocSize();
  updateSelStatus();
  pushHistory('Поворот холста');
  requestRender(); requestOverlay();
}

function flipDoc(axis){
  const d = App.doc;
  const flipFn = (src, w0, h0) => {
    const c = mkCanvas(w0, h0);
    const cx = c.getContext('2d');
    cx.translate(axis === 'x' ? w0 : 0, axis === 'y' ? h0 : 0);
    cx.scale(axis === 'x' ? -1 : 1, axis === 'y' ? -1 : 1);
    cx.drawImage(src, 0, 0);
    return c;
  };
  eachPixelLayer(d.layers, (l) => {
    l.canvas = flipFn(l.canvas, d.width, d.height);
    l.x = 0; l.y = 0;
    if (l.mask) l.mask = flipFn(l.mask, d.width, d.height);
  });
  App.selection = null;
  updateSelStatus();
  pushHistory('Отражение холста');
  requestRender(); requestOverlay();
}

/* ── операции над слоями ── */
function addLayer(name){
  const ent = activeEntry();
  const l = newLayer(name);
  const idx = ent.parent.indexOf(ent.layer);
  ent.parent.splice(idx + 1, 0, l);
  setActiveLayer(l);
  pushHistory('Новый слой');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  return l;
}

function duplicateLayer(){
  const d = App.doc;
  const src = activeLayer();
  const copyOne = (s) => {
    const l = newLayer(s.name + ' (копия)');
    if (s.kind === 'group'){
      l.kind = 'group';
      l.canvas = null;
      l.children = (s.children || []).map(copyOne);
      l.collapsed = s.collapsed;
      return l;
    }
    l.canvas = mkCanvas(d.width, d.height);
    l.canvas.getContext('2d').drawImage(s.canvas, 0, 0);
    l.opacity = s.opacity; l.blend = s.blend; l.visible = s.visible;
    l.style = JSON.parse(JSON.stringify(s.style || defaultLayerStyle()));
    l.meta = s.meta ? JSON.parse(JSON.stringify(s.meta)) : null;
    l.kind = s.kind || 'pixel';
    l.adj = s.adj ? JSON.parse(JSON.stringify(s.adj)) : null;
    if (s.smart){
      const orig = mkCanvas(d.width, d.height);
      orig.getContext('2d').drawImage(s.smart.orig, 0, 0);
      l.kind = 'smart';
      l.smart = { orig, steps: JSON.parse(JSON.stringify(s.smart.steps)) };
    }
    if (s.mask){
      l.mask = mkCanvas(d.width, d.height);
      l.mask.getContext('2d').drawImage(s.mask, 0, 0);
      l.maskOn = s.maskOn;
    }
    return l;
  };
  const l = copyOne(src);
  const ent = activeEntry();
  const idx = ent.parent.indexOf(ent.layer);
  ent.parent.splice(idx + 1, 0, l);
  setActiveLayer(l);
  pushHistory('Дубликат слоя');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
}

function deleteLayer(){
  const ent = activeEntry();
  const list = ent.parent;
  if (App.doc.layers.length === 1 && list === App.doc.layers){
    setStatus('Нельзя удалить последний слой');
    return false;
  }
  const idx = list.indexOf(ent.layer);
  list.splice(idx, 1);
  App.doc.active = clamp(App.doc.active - 1, 0, getFlatLayers().length - 1);
  pushHistory('Удаление слоя');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  return true;
}

function reorderLayer(delta){
  const ent = activeEntry();
  const list = ent.parent;
  const idx = list.indexOf(ent.layer);
  const to = idx + delta;
  if (to < 0 || to >= list.length){
    setStatus('Слой уже в крайнем положении (границы документа или группы)');
    return;
  }
  const [l] = list.splice(idx, 1);
  list.splice(to, 0, l);
  pushHistory('Порядок слоёв');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
}

function mergeDown(){
  const ent = activeEntry();
  const list = ent.parent;
  const top = ent.layer;
  const idx = list.indexOf(top);
  if (idx <= 0){ setStatus('Нижнего слоя нет'); return; }
  const low = list[idx - 1];
  if (top.kind === 'group' || low.kind === 'group'){
    setStatus('Группы не объединяются: раскройте группу и объедините слои внутри неё');
    return;
  }
  let merged = false;

  /* верхний — корректирующий: запекаем его в слой под ним */
  if (top.kind === 'adjustment'){
    if (typeof applyAdjustmentToCanvas !== 'function'){ setStatus('Реестр коррекций недоступен'); return; }
    if (top.mask && top.maskOn && typeof applyAdjustmentToCanvasMasked === 'function'){
      applyAdjustmentToCanvasMasked(low.canvas, top.adj, top.opacity / 100, top.mask);
    } else {
      applyAdjustmentToCanvas(low.canvas, top.adj, top.opacity / 100);
    }
    low._styleDirty = true;
    list.splice(idx, 1);
    setActiveLayer(low);
    merged = true;
  } else {
    /* под верхним корректирующий слой — запекаем его в слой под ним,
       иначе коррекция начнёт действовать и на содержимое верхнего */
    if (low.kind === 'adjustment'){
      if (idx < 2){ setStatus('Под корректирующим слоем нет слоя для запекания'); return; }
      const below = list[idx - 2];
      if (typeof applyAdjustmentToCanvas !== 'function'){ setStatus('Реестр коррекций недоступен'); return; }
      if (low.mask && low.maskOn && typeof applyAdjustmentToCanvasMasked === 'function'){
        applyAdjustmentToCanvasMasked(below.canvas, low.adj, low.opacity / 100, low.mask);
      } else {
        applyAdjustmentToCanvas(below.canvas, low.adj, low.opacity / 100);
      }
      below._styleDirty = true;
      list.splice(idx - 1, 1);
      setActiveLayer(below);
      low = below;
    }
    /* маску верхнего применяем к его КОПИИ, чтобы не стереть нижний слой */
    let topContent = top.canvas;
    if (top.mask && top.maskOn){
      topContent = mkCanvas(App.doc.width, App.doc.height);
      const tcm = topContent.getContext('2d');
      tcm.drawImage(top.canvas, 0, 0);
      tcm.globalCompositeOperation = 'destination-in';
      tcm.drawImage(top.mask, 0, 0);
      tcm.globalCompositeOperation = 'source-over';
    }
    const lc = low.canvas.getContext('2d');
    lc.save();
    lc.globalAlpha = top.opacity / 100;
    lc.globalCompositeOperation = blendCanvas(top.blend);
    lc.drawImage(topContent, top.x - low.x, top.y - low.y);
    lc.restore();
    list.splice(list.indexOf(top), 1);
    setActiveLayer(low);
    low._styleDirty = true;
    merged = true;
  }
  if (merged){
    pushHistory('Объединение слоёв');
    if (typeof refreshLayers === 'function') refreshLayers();
    requestRender();
  }
}

function flattenImage(){
  const flat = getFlattened();
  const l = newLayer('Фон');
  l.canvas = flat;
  App.doc.layers = [l];
  App.doc.active = 0;
  pushHistory('Сведение изображения');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
}

function commitLayerMove(l){
  if (!l.x && !l.y) return;
  const c = mkCanvas(App.doc.width, App.doc.height);
  c.getContext('2d').drawImage(l.canvas, l.x, l.y);
  l.canvas = c;
  l.x = 0; l.y = 0;
  pushHistory('Перемещение слоя');
  requestRender();
}

/* ── группы v5.0 ── */
function addNewGroup(){
  const ent = activeEntry();
  const g = newGroup();
  const idx = ent.parent.indexOf(ent.layer);
  ent.parent.splice(idx + 1, 0, g);
  setActiveLayer(g);
  pushHistory('Новая группа');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  setStatus('Группа создана. «Группа из слоя» — обернуть активный слой');
}

/* Ctrl+G как в Photoshop: обернуть активный слой в новую группу */
function groupFromActive(){
  const ent = activeEntry();
  if (ent.depth > 0){ setStatus('Слой уже внутри группы'); return; }
  const g = newGroup('Группа ' + LAYER_ID);
  const list = ent.parent;
  const idx = list.indexOf(ent.layer);
  list.splice(idx, 1);
  g.children.push(ent.layer);
  list.splice(idx, 0, g);
  setActiveLayer(ent.layer);
  pushHistory('Группа из слоя');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  setStatus('Активный слой помещён в группу');
}

/* вынуть содержимое группы на уровень её родителя */
function ungroupActive(){
  const ent = activeEntry();
  const g = ent.layer;
  if (g.kind !== 'group'){ setStatus('Активный слой — не группа'); return; }
  const list = ent.parent;
  const idx = list.indexOf(g);
  list.splice(idx, 1, ...(g.children || []));
  const first = (g.children || [])[0] || null;
  if (first) setActiveLayer(first);
  pushHistory('Разгруппирование');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  setStatus('Группа раскрыта: содержимое поднято на уровень выше');
}

/* ── смарт-объекты v4.0 ── */
function convertToSmartObject(){
  const l = activeLayer();
  if (!l){ setStatus('Нет документа'); return; }
  if (l.kind !== 'pixel'){ setStatus('Смарт-объект создаётся из обычного пиксельного слоя'); return; }
  const d = App.doc;
  const orig = mkCanvas(d.width, d.height);
  orig.getContext('2d').drawImage(l.canvas, 0, 0);
  l.kind = 'smart';
  l.smart = { orig, steps: [] };
  pushHistory('Смарт-объект');
  if (typeof refreshLayers === 'function') refreshLayers();
  requestRender();
  setStatus('Слой преобразован в смарт-объект. Двойной клик по слою — стек фильтров и оригинал');
}

/* пересборка содержимого смарт-объекта: оригинал + все шаги */
function rebuildSmart(l){
  if (!l || !l.smart) return;
  const c = mkCanvas(l.smart.orig.width, l.smart.orig.height);
  const cc = c.getContext('2d');
  cc.drawImage(l.smart.orig, 0, 0);
  if (typeof applySmartStep === 'function'){
    for (const st of l.smart.steps) applySmartStep(c, st);
  }
  l.canvas = c;
  l._styleDirty = true;
}

/* ── границы содержимого слоя (по альфе) ── */
function layerBBox(l){
  const w = l.canvas.width, h = l.canvas.height;
  const id = l.canvas.getContext('2d').getImageData(0, 0, w, h).data;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++){
    for (let x = 0; x < w; x++){
      if (id[(y * w + x) * 4 + 3] > 8){
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY, bw: maxX - minX + 1, bh: maxY - minY + 1 };
}

/* ── выравнивание содержимого слоя на холсте v5.0 ──
   mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'center' */
function alignLayerContent(mode){
  const l = activeLayer();
  if (!l){ setStatus('Нет документа'); return; }
  if (l.kind === 'adjustment'){ setStatus('Корректирующий слой не имеет содержимого'); return; }
  if (l.kind === 'group'){ setStatus('Сначала выберите слой внутри группы'); return; }
  const bb = layerBBox(l);
  if (!bb){ setStatus('Слой пуст — нечего выравнивать'); return; }
  const d = App.doc;
  if (mode === 'left') l.x = -bb.minX;
  else if (mode === 'hcenter' || mode === 'center') l.x = Math.round((d.width - bb.bw) / 2 - bb.minX);
  else if (mode === 'right') l.x = d.width - bb.bw - bb.minX;
  if (mode === 'top') l.y = -bb.minY;
  else if (mode === 'vcenter' || mode === 'center') l.y = Math.round((d.height - bb.bh) / 2 - bb.minY);
  else if (mode === 'bottom') l.y = d.height - bb.bh - bb.minY;
  commitLayerMove(l);
  setStatus('Содержимое слоя выровнено: ' + mode);
}

/* ── загрузка изображения ── */
function loadImg(src){
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('не удалось загрузить изображение'));
    im.src = src;
  });
}

async function openImageAsDoc(blob, title){
  const url = URL.createObjectURL(blob);
  let img;
  try {
    img = await loadImg(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  let w = img.naturalWidth, h = img.naturalHeight;
  if (Math.max(w, h) > MAX_DIM){
    const k = MAX_DIM / Math.max(w, h);
    w = Math.round(w * k); h = Math.round(h * k);
  }
  createDocument(w, h, false, title || 'Открыть изображение');
  activeLayer().canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  syncDocSize();
  pushHistory(title || 'Открыть изображение');
  refreshAllUI();
  requestRender(); requestOverlay();
}

async function placeImageAsLayer(blob){
  const d = App.doc;
  if (!d) return;
  const url = URL.createObjectURL(blob);
  let img;
  try {
    img = await loadImg(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  let w = img.naturalWidth, h = img.naturalHeight;
  if (Math.max(w, h) > Math.max(d.width, d.height)){
    const k = Math.max(d.width, d.height) / Math.max(w, h);
    w = Math.round(w * k); h = Math.round(h * k);
  }
  const l = addLayer('Изображение');
  l.canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  setStatus('Изображение добавлено слоем ' + w + '×' + h);
}
