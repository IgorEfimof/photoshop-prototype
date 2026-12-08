'use strict';
/* ══════════════════════════════════════════════════════════════
   ui.js — строки состояния, меню, диалоги, панели (слои, история,
   цвет), панель опций инструментов
   ══════════════════════════════════════════════════════════════ */

const ACTIONS = {};   // реестр действий (заполняет main.js)

function setStatus(msg){
  const el = document.getElementById('st-hint');
  if (el) el.textContent = msg;
  App.statusFn = setStatus;
}

function updateStatusInfo(){
  const d = App.doc;
  if (!d) return;
  document.getElementById('st-size').textContent = d.width + '×' + d.height;
  document.getElementById('st-zoom').textContent = Math.round(App.zoom * 100) + '%';
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* ── меню ── */
function closeMenus(){
  document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open'));
}

function initMenus(){
  document.querySelectorAll('.menu > .menu-name').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const m = btn.parentElement;
      const wasOpen = m.classList.contains('open');
      closeMenus();
      if (!wasOpen) m.classList.add('open');
    });
    btn.addEventListener('pointerenter', () => {
      if (document.querySelector('.menu.open')){
        closeMenus();
        btn.parentElement.classList.add('open');
      }
    });
  });
  document.addEventListener('click', closeMenus);
  document.querySelectorAll('.dropdown button[data-action]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      dispatchAction(btn.dataset.action);
    });
  });
}

function dispatchAction(name){
  closeMenus();
  if (ACTIONS[name]) ACTIONS[name]();
  else setStatus('Действие не найдено: ' + name);
}

/* ── диалоги ── */
function fieldHtml(f){
  const key = ' data-key="' + f.key + '"';
  switch (f.type){
    case 'range':
      return '<div class="field"><label>' + f.label + '</label><div class="frow">' +
        '<input type="range"' + key + ' min="' + f.min + '" max="' + f.max + '" step="' + (f.step || 1) + '" value="' + f.value + '">' +
        '<b data-out="' + f.key + '">' + f.value + '</b></div></div>';
    case 'number':
      return '<div class="field"><label>' + f.label + '</label>' +
        '<input type="number"' + key + ' min="' + (f.min !== undefined ? f.min : 1) + '" max="' + (f.max !== undefined ? f.max : 10000) + '" value="' + f.value + '"></div>';
    case 'textarea':
      return '<div class="field"><label>' + f.label + '</label><textarea' + key + '></textarea></div>';
    case 'select':
      return '<div class="field"><label>' + f.label + '</label><select' + key + '>' +
        f.options.map(o => '<option value="' + o[0] + '"' + (o[0] === f.value ? ' selected' : '') + '>' + o[1] + '</option>').join('') +
        '</select></div>';
    case 'checkbox':
      return '<label class="check-row"><input type="checkbox"' + key + (f.value ? ' checked' : '') + '> ' + f.label + '</label>';
    default:
      return '<div class="field"><label>' + f.label + '</label><input type="text"' + key + ' value="' + escapeHtml(f.value || '') + '"></div>';
  }
}

function openDialog(spec){
  const root = document.getElementById('modalroot');
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = '<div class="modal"><h2>' + escapeHtml(spec.title) + '</h2>' +
    '<div class="modal-body">' + spec.fields.map(fieldHtml).join('') + '</div>' +
    '<div class="modal-foot"><button class="btn-cancel">Отмена</button>' +
    '<button class="primary btn-ok">OK</button></div></div>';
  root.appendChild(back);

  back.querySelectorAll('input[type=range]').forEach(inp => {
    inp.addEventListener('input', () => {
      const out = back.querySelector('[data-out="' + inp.dataset.key + '"]');
      if (out) out.textContent = inp.value;
    });
  });

  const close = () => back.remove();
  back.querySelector('.btn-cancel').addEventListener('click', close);
  back.querySelector('.btn-ok').addEventListener('click', () => {
    const values = {};
    back.querySelectorAll('[data-key]').forEach(inp => {
      if (inp.type === 'checkbox') values[inp.dataset.key] = inp.checked;
      else if (inp.type === 'number' || inp.type === 'range') values[inp.dataset.key] = Number(inp.value);
      else values[inp.dataset.key] = inp.value;
    });
    close();
    if (spec.onOK) spec.onOK(values);
  });
  back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
  const esc = (e) => { if (e.key === 'Escape'){ close(); document.removeEventListener('keydown', esc); } };
  document.addEventListener('keydown', esc);
  const first = back.querySelector('input, textarea, select');
  if (first) first.focus();
}

/* ── панель опций инструментов ── */
function optRange(id, label, min, max, val){
  return '<span class="opt"><label>' + label + '</label>' +
    '<input type="range" id="' + id + '" min="' + min + '" max="' + max + '" value="' + val + '">' +
    '<b id="' + id + 'Val">' + val + '</b></span>';
}

function bindRange(id, obj, prop, label){
  const inp = document.getElementById(id);
  inp.addEventListener('input', () => {
    obj[prop] = Number(inp.value);
    document.getElementById(id + 'Val').textContent = inp.value;
  });
  if (label) inp.title = label;
}

function optHint(text){
  return '<span class="opt-hint">' + text + '</span>';
}

function updateCropInfo(){
  const el = document.getElementById('cropSizeInfo');
  if (el) el.textContent = cropRect ? Math.round(cropRect.w) + '×' + Math.round(cropRect.h) : '—';
}

function setToolOptions(t){
  const bar = document.getElementById('optionsbar');
  let html = '';
  if (t === 'brush' || t === 'pencil' || t === 'eraser' || t === 'stamp'){
    html = optRange('optSize', 'Размер', 1, 300, App.brush.size) +
           (t === 'pencil' ? '' : optRange('optHard', 'Жёсткость', 0, 100, App.brush.hardness)) +
           (t === 'pencil' ? '' : optRange('optOpacity', 'Нажим', 1, 100, App.brush.opacity));
    if (t === 'stamp') html += optHint('Alt+клик — задать источник клонирования');
    if (t === 'pencil') html += optHint('Карандаш рисует жёсткими штрихами');
  } else if (t === 'fill'){
    html = optRange('optTol', 'Допуск', 0, 100, App.fillTolerance);
  } else if (t === 'gradient'){
    html = '<span class="opt"><label>Тип</label><select id="optGradType">' +
      '<option value="linear">Линейный</option><option value="radial">Радиальный</option></select></span>' +
      '<span class="opt"><label>Режим</label><select id="optGradMode">' +
      '<option value="fg-bg">Основной → фоновый</option><option value="fg-transparent">Основной → прозрачный</option></select></span>';
  } else if (t === 'shape'){
    html = '<span class="opt"><label>Фигура</label><select id="optShapeKind">' +
      '<option value="rect">Прямоугольник</option><option value="ellipse">Эллипс</option><option value="line">Линия</option></select></span>' +
      optRange('optShapeStroke', 'Обводка', 0, 40, App.shape.stroke) +
      optHint('Заливка — основной цвет, обводка — фоновый');
  } else if (t === 'text'){
    html = optHint('Кликните на холсте, введите текст. Цвет — основной, шрифт задаётся в окне.');
  } else if (t === 'crop'){
    html = '<span class="opt">Область: <b id="cropSizeInfo">—</b></span>' +
      '<button id="optCropApply" class="opt-apply">✔ Применить кадр</button>' +
      '<button id="optCropCancel">✖ Отменить</button>' +
      optHint('Enter — применить, Esc — отменить');
  } else if (t === 'marquee-rect' || t === 'marquee-ellipse' || t === 'lasso'){
    html = optHint('Выделите область. Далее: Правка → Заполнить, фильтры работают по выделению.');
  } else if (t === 'move'){
    html = optHint('Перетаскивайте содержимое активного слоя.');
  } else if (t === 'eyedropper'){
    html = optHint('Клик — взять цвет в основной. Alt+клик — в фоновый.');
  } else if (t === 'hand'){
    html = optHint('Тяните холст. Колесо мыши — прокрутка, Ctrl+колесо — масштаб.');
  } else if (t === 'zoom'){
    html = optHint('Клик — приблизить, Alt+клик — отдалить. Ctrl+0 — по размеру окна.');
  }
  bar.innerHTML = html;

  if (t === 'brush' || t === 'pencil' || t === 'eraser' || t === 'stamp'){
    bindRange('optSize', App.brush, 'size');
    if (document.getElementById('optHard')) bindRange('optHard', App.brush, 'hardness');
    if (document.getElementById('optOpacity')) bindRange('optOpacity', App.brush, 'opacity');
  } else if (t === 'fill'){
    bindRange('optTol', App, 'fillTolerance');
  } else if (t === 'gradient'){
    const gt = document.getElementById('optGradType');
    const gm = document.getElementById('optGradMode');
    gt.value = App.gradient.type; gm.value = App.gradient.mode;
    gt.addEventListener('change', () => App.gradient.type = gt.value);
    gm.addEventListener('change', () => App.gradient.mode = gm.value);
  } else if (t === 'shape'){
    const sk = document.getElementById('optShapeKind');
    sk.value = App.shape.kind;
    sk.addEventListener('change', () => App.shape.kind = sk.value);
    bindRange('optShapeStroke', App.shape, 'stroke');
  } else if (t === 'crop'){
    document.getElementById('optCropApply').addEventListener('click', applyCropTool);
    document.getElementById('optCropCancel').addEventListener('click', cancelCropTool);
    updateCropInfo();
  }
}

function setTool(t){
  App.tool = t;
  document.querySelectorAll('[data-tool]').forEach(b =>
    b.classList.toggle('active', b.dataset.tool === t));
  const cursors = {
    move: 'default', hand: 'grab', text: 'text', zoom: 'zoom-in',
  };
  App.view.style.cursor = cursors[t] || 'crosshair';
  setToolOptions(t);
}

/* ── панель слоёв ── */
function refreshLayers(){
  const list = document.getElementById('layersList');
  const d = App.doc;
  if (!d) return;
  App.doc.active = clamp(App.doc.active, 0, d.layers.length - 1);
  list.innerHTML = '';
  for (let i = d.layers.length - 1; i >= 0; i--){
    const l = d.layers[i];
    const row = document.createElement('div');
    row.className = 'layer-row' + (i === d.active ? ' active' : '');
    row.innerHTML =
      '<span class="eye ' + (l.visible ? '' : 'off') + '" title="Показать/скрыть">👁</span>' +
      '<canvas width="52" height="40"></canvas>' +
      '<span class="lname" title="Двойной клик — переименовать">' + escapeHtml(l.name) + '</span>';
    const thumb = row.querySelector('canvas');
    const tc = thumb.getContext('2d');
    const k = Math.min(52 / d.width, 40 / d.height);
    tc.drawImage(l.canvas, (52 - d.width * k) / 2, (40 - d.height * k) / 2, d.width * k, d.height * k);
    row.querySelector('.eye').addEventListener('click', (e) => {
      e.stopPropagation();
      l.visible = !l.visible;
      pushHistory(l.visible ? 'Показ слоя' : 'Скрытие слоя');
      refreshLayers();
      requestRender();
    });
    row.addEventListener('click', () => {
      App.doc.active = i;
      refreshLayers();
    });
    row.querySelector('.lname').addEventListener('dblclick', (e) => {
      e.stopPropagation();
      renameLayerInline(row, l);
    });
    list.appendChild(row);
  }
  const act = activeLayer();
  const bs = document.getElementById('blendSelect');
  bs.value = act.blend;
  const op = document.getElementById('layerOpacity');
  op.value = act.opacity;
  document.getElementById('layerOpacityVal').textContent = act.opacity;
}

function renameLayerInline(row, l){
  const span = row.querySelector('.lname');
  const inp = document.createElement('input');
  inp.className = 'rename';
  inp.value = l.name;
  span.replaceWith(inp);
  inp.focus();
  inp.select();
  const done = () => {
    l.name = inp.value.trim() || l.name;
    refreshLayers();
  };
  inp.addEventListener('blur', done);
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inp.blur();
    if (e.key === 'Escape'){ inp.value = l.name; inp.blur(); }
  });
}

function refreshThumbs(){ refreshLayers(); }

/* ── панель истории ── */
function renderHistory(){
  const list = document.getElementById('historyList');
  if (!list) return;
  list.innerHTML = '';
  App.history.forEach((h, i) => {
    const row = document.createElement('div');
    row.className = 'hist-row' + (i === App.historyIndex ? ' current' : '');
    row.textContent = (i + 1) + '. ' + h.name;
    row.addEventListener('click', () => jumpToHistory(i));
    list.appendChild(row);
    if (i === App.historyIndex) row.scrollIntoView({ block: 'nearest' });
  });
}

/* ── панель цвета ── */
function updateSwatches(){
  document.getElementById('fgSwatch').style.background = App.fg;
  document.getElementById('bgSwatch').style.background = App.bg;
  document.getElementById('fgInput').value = App.fg;
  document.getElementById('bgInput').value = App.bg;
}

function refreshAllUI(){
  refreshLayers();
  renderHistory();
  updateSwatches();
  updateStatusInfo();
  updateSelStatus();
}

/* ── инициализация интерфейса ── */
function initUI(){
  initMenus();

  document.querySelectorAll('[data-tool]').forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  /* выпадающий список режимов наложения */
  const bs = document.getElementById('blendSelect');
  bs.innerHTML = BLEND_MODES.map(([v, n]) => '<option value="' + v + '">' + n + '</option>').join('');
  bs.addEventListener('change', () => {
    activeLayer().blend = bs.value;
    pushHistory('Режим наложения');
    requestRender();
  });
  const op = document.getElementById('layerOpacity');
  op.addEventListener('input', () => {
    activeLayer().opacity = Number(op.value);
    document.getElementById('layerOpacityVal').textContent = op.value;
    requestRender();
  });
  op.addEventListener('change', () => {
    pushHistory('Непрозрачность слоя');
    refreshThumbs();
  });

  /* кнопки панели слоёв */
  document.getElementById('btnLayerNew').addEventListener('click', () => dispatchAction('layer-new'));
  document.getElementById('btnLayerDup').addEventListener('click', () => dispatchAction('layer-duplicate'));
  document.getElementById('btnLayerDel').addEventListener('click', () => dispatchAction('layer-delete'));
  document.getElementById('btnLayerUp').addEventListener('click', () => dispatchAction('layer-up'));
  document.getElementById('btnLayerDown').addEventListener('click', () => dispatchAction('layer-down'));
  document.getElementById('btnLayerMerge').addEventListener('click', () => dispatchAction('layer-merge'));

  /* цвет */
  document.getElementById('fgInput').addEventListener('input', (e) => {
    App.fg = e.target.value;
    updateSwatches();
  });
  document.getElementById('bgInput').addEventListener('input', (e) => {
    App.bg = e.target.value;
    updateSwatches();
  });
  document.getElementById('swapColors').addEventListener('click', () => {
    const t = App.fg; App.fg = App.bg; App.bg = t;
    updateSwatches();
  });
  document.getElementById('resetColors').addEventListener('click', () => {
    App.fg = '#000000'; App.bg = '#ffffff';
    updateSwatches();
  });
}

initUI();
