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
    case 'color':
      return '<div class="field"><label>' + f.label + '</label>' +
        '<input type="color"' + key + ' value="' + (f.value || '#000000') + '"></div>';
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
  } else if (t === 'dodgeburn'){
    html = '<span class="opt"><label>Режим</label><select id="optDodgeMode">' +
      '<option value="dodge">Осветлить</option><option value="burn">Затемнить</option></select></span>' +
      optRange('optDodgeExp', 'Экспозиция', 1, 100, App.dodge.exposure) +
      optRange('optDodgeSize', 'Размер', 5, 300, App.brush.size) +
      optHint('Красит прямо по пикселям активного слоя');
  } else if (t === 'smudge'){
    html = optRange('optSmudgeSize', 'Размер', 5, 300, App.brush.size) +
           optRange('optSmudgeStr', 'Сила', 5, 100, App.smudgeStrength) +
           optHint('Тянет изображение за курсором, как палец по мокрой краске');
  } else if (t === 'blurbrush'){
    html = '<span class="opt"><label>Режим</label><select id="optBlurMode">' +
      '<option value="blur">Размытие</option><option value="sharpen">Резкость</option></select></span>' +
      optRange('optBlurStr', 'Сила', 5, 100, App.blurBrush.strength) +
      optRange('optBlurSize', 'Размер', 5, 300, App.brush.size);
  } else if (t === 'lasso-poly'){
    html = optHint('Клик — поставить точку. Клик рядом с первой точкой, повторный клик или Enter — замкнуть. Esc — отмена.');
  } else if (t === 'pen'){
    html = optHint('Клик — опорная точка (угол). Зажать и потянуть — исходящая ручка кривой Безье. Клик у первой точки или Enter — замкнуть контур, Esc — отмена.');
  } else if (t === 'redeye'){
    html = optHint('Клик по зрачку с красным оттенком — область радиусом 24 px нейтрализуется.');
  } else if (t === 'transform'){
    html = '<span class="opt">Масштаб, % <input type="number" id="trScale" min="5" max="2000" value="100" style="width:70px"></span>' +
      '<span class="opt">Поворот, ° <input type="number" id="trRot" min="-3600" max="3600" value="0" style="width:70px"></span>' +
      '<button id="optTrApply">✔ Применить (Enter)</button>' +
      '<button id="optTrCancel">✖ Отменить (Esc)</button>';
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
  } else if (t === 'dodgeburn'){
    const dm = document.getElementById('optDodgeMode');
    dm.value = App.dodge.mode;
    dm.addEventListener('change', () => App.dodge.mode = dm.value);
    bindRange('optDodgeExp', App.dodge, 'exposure');
    bindRange('optDodgeSize', App.brush, 'size');
  } else if (t === 'smudge'){
    bindRange('optSmudgeSize', App.brush, 'size');
    bindRange('optSmudgeStr', App, 'smudgeStrength');
  } else if (t === 'blurbrush'){
    const bm = document.getElementById('optBlurMode');
    bm.value = App.blurBrush.mode;
    bm.addEventListener('change', () => App.blurBrush.mode = bm.value);
    bindRange('optBlurStr', App.blurBrush, 'strength');
    bindRange('optBlurSize', App.brush, 'size');
  } else if (t === 'transform'){
    document.getElementById('optTrApply').addEventListener('click', applyTransform);
    document.getElementById('optTrCancel').addEventListener('click', cancelTransform);
    document.getElementById('trScale').addEventListener('change', (e) => {
      if (!App.transform) return;
      const f = clamp(Number(e.target.value) / 100, 0.05, 20);
      App.transform.sx = f; App.transform.sy = f;
      requestRender(); requestOverlay();
    });
    document.getElementById('trRot').addEventListener('change', (e) => {
      if (!App.transform) return;
      App.transform.rot = Number(e.target.value) * Math.PI / 180;
      requestRender(); requestOverlay();
    });
  }
}

/* числовые поля панели трансформации синхронно с мышью */
function updateTransformInfo(){
  if (!App.transform) return;
  const s = document.getElementById('trScale');
  const r = document.getElementById('trRot');
  if (s) s.value = Math.round(App.transform.sx * 100);
  if (r) r.value = Math.round(App.transform.rot * 180 / Math.PI);
}

function setTool(t){
  App.tool = t;
  document.querySelectorAll('[data-tool]').forEach(b =>
    b.classList.toggle('active', b.dataset.tool === t));
  const cursors = {
    move: 'default', hand: 'grab', text: 'text', zoom: 'zoom-in', transform: 'move',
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
    const isAdj = l.kind === 'adjustment';
    const isText = l.meta && l.meta.kind === 'text';
    const row = document.createElement('div');
    row.className = 'layer-row' + (i === d.active ? ' active' : '');
    row.innerHTML =
      '<span class="eye ' + (l.visible ? '' : 'off') + '" title="Показать/скрыть">👁</span>' +
      '<canvas width="52" height="40"></canvas>' +
      '<span class="lname" title="' +
      (isAdj ? 'Двойной клик — параметры коррекции' : isText ? 'Двойной клик — изменить текст' : 'Двойной клик — переименовать') +
      '">' +
      (isAdj ? '<b class="abadge" title="Корректирующий слой">A&nbsp;</b>' : '') +
      (isText ? '<b class="tbadge" title="Редактируемый текст">T&nbsp;</b>' : '') +
      escapeHtml(l.name) + '</span>' +
      (l.mask ? '<span class="maskchip' + (l.editMask ? ' on' : '') +
        '" title="Клик — рисовать по маске (кисть открывает, ластик скрывает)">▣</span>' : '');
    const thumb = row.querySelector('canvas');
    const tc = thumb.getContext('2d');
    const k = Math.min(52 / d.width, 40 / d.height);
    if (isAdj){
      tc.fillStyle = '#39c46f';
      tc.font = 'bold 20px Arial';
      tc.fillText('◐', 18, 27);
    } else {
      tc.drawImage(l.canvas, (52 - d.width * k) / 2, (40 - d.height * k) / 2, d.width * k, d.height * k);
    }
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
      if (isAdj) openAdjParamsDialog(l.adj.type, l);
      else if (isText) openTextDialog(null, l.meta);
      else renameLayerInline(row, l);
    });
    const chip = row.querySelector('.maskchip');
    if (chip) chip.addEventListener('click', (e) => {
      e.stopPropagation();
      App.doc.active = i;
      l.editMask = !l.editMask;
      setTool('brush');
      refreshLayers();
      setStatus(l.editMask
        ? 'Рисование по маске слоя «' + l.name + '»: кисть открывает, ластик скрывает'
        : 'Рисование по маске выключено — снова редактируется содержимое');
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

/* ── диалог стиля слоя (тень + обводка) ── */
function openLayerStyleDialog(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  const l = activeLayer();
  const st = l.style;
  openDialog({
    title: 'Стиль слоя «' + l.name + '»',
    fields: [
      { key: 'shadowOn', label: 'Тень включена', type: 'checkbox', value: st.shadow.on },
      { key: 'shadowColor', label: 'Цвет тени', type: 'color', value: st.shadow.color },
      { key: 'shadowDx', label: 'Смещение X', type: 'range', min: -50, max: 50, value: st.shadow.dx },
      { key: 'shadowDy', label: 'Смещение Y', type: 'range', min: -50, max: 50, value: st.shadow.dy },
      { key: 'shadowBlur', label: 'Размытие', type: 'range', min: 0, max: 40, value: st.shadow.blur },
      { key: 'shadowOpacity', label: 'Непрозрачность тени', type: 'range', min: 0, max: 100, value: st.shadow.opacity },
      { key: 'strokeOn', label: 'Обводка включена', type: 'checkbox', value: st.stroke.on },
      { key: 'strokeColor', label: 'Цвет обводки', type: 'color', value: st.stroke.color },
      { key: 'strokeWidth', label: 'Толщина обводки', type: 'range', min: 1, max: 24, value: st.stroke.width },
    ],
    onOK: (v) => {
      st.shadow.on = v.shadowOn;
      st.shadow.color = v.shadowColor;
      st.shadow.dx = v.shadowDx;
      st.shadow.dy = v.shadowDy;
      st.shadow.blur = v.shadowBlur;
      st.shadow.opacity = v.shadowOpacity;
      st.stroke.on = v.strokeOn;
      st.stroke.color = v.strokeColor;
      st.stroke.width = v.strokeWidth;
      l._styleDirty = true;
      pushHistory('Стиль слоя');
      requestRender();
      setStatus('Стиль слоя обновлён');
    },
  });
}

/* ── перо: действие с замкнутым контуром ── */
function openPenDialog(path, pts){
  openDialog({
    title: 'Контур замкнут (' + pts.length + ' точек) — что сделать?',
    fields: [
      { key: 'action', label: 'Действие', type: 'select', value: 'sel',
        options: [['sel', 'Образовать выделенную область'],
                  ['fill', 'Залить контур основным цветом'],
                  ['stroke', 'Обвести контур кистью']] },
      { key: 'width', label: 'Толщина обводки, px', type: 'number', min: 1, max: 60, value: App.brush.size },
    ],
    onOK: (v) => {
      if (v.action === 'sel'){
        makeSelection(path);
        setStatus('Из контура пера создано выделение');
      } else if (v.action === 'fill'){
        const d = App.doc;
        const temp = mkCanvas(d.width, d.height);
        const tc = temp.getContext('2d');
        tc.fillStyle = App.fg;
        tc.fill(path);
        maskTemp(temp);
        activeLayer().canvas.getContext('2d').drawImage(temp, 0, 0);
        pushHistory('Заливка контура');
        if (typeof refreshThumbs === 'function') refreshThumbs();
        requestRender();
        setStatus('Контур залит основным цветом');
      } else {
        App.brush.size = clamp(v.width, 1, 300);
        beginStroke('Обводка контура', 'over', App.brush.opacity / 100);
        const samples = penSamplePoints(pts, 24);
        stampPoint({ x: pts[0].ax, y: pts[0].ay });
        let prev = { x: pts[0].ax, y: pts[0].ay };
        for (const s of samples){
          strokeLine(prev, s);
          prev = s;
        }
        endStroke();
        setStatus('Контур обведён кистью, толщина ' + App.brush.size + ' px');
      }
    },
  });
}

/* ── корректирующие слои ── */
function openAdjustmentLayerDialog(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  const opts = Object.entries(ADJUSTMENTS).map(([k, def]) => [k, def.name]);
  openDialog({
    title: 'Новый корректирующий слой (действует на всё под ним, исходник не меняется)',
    fields: [{ key: 'type', label: 'Тип коррекции', type: 'select', value: 'bc', options: opts }],
    onOK: (v) => openAdjParamsDialog(v.type, null),
  });
}

function openAdjParamsDialog(type, layer){
  const def = ADJUSTMENTS[type];
  if (!def){ setStatus('Неизвестный тип коррекции'); return; }
  const params = layer && layer.adj ? layer.adj.params : {};
  const fields = def.fields.map(f => Object.assign({}, f,
    { value: params[f.key] !== undefined ? params[f.key] : f.value }));
  openDialog({
    title: (layer ? 'Изменение коррекции «' : 'Параметры корректирующего слоя «') + def.name + '»',
    fields: fields.length ? fields : [{ key: 'info', label: 'У этой коррекции нет настроек', type: 'text', value: '' }],
    onOK: (v) => {
      const p = {};
      for (const f of def.fields) p[f.key] = v[f.key];
      if (layer){
        layer.adj = { type, params: p };
        pushHistory('Изменение коррекции');
        requestRender();
        setStatus('Коррекция «' + def.name + '» обновлена');
      } else {
        addAdjustmentLayer(type, p);
        setStatus('Корректирующий слой «' + def.name + '» добавлен над активным');
      }
    },
  });
}

/* ── выделение по цветовому диапазону ── */
function openColorRangeDialog(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  openDialog({
    title: 'Цветовой диапазон (выделить похожие цвета)',
    fields: [
      { key: 'color', label: 'Цвет образца', type: 'color', value: App.fg },
      { key: 'tol', label: 'Допуск', type: 'range', min: 5, max: 150, value: 40 },
    ],
    onOK: (v) => {
      const d = App.doc;
      const flat = getFlattened();
      const s = flat.getContext('2d').getImageData(0, 0, d.width, d.height).data;
      const tr = parseInt(v.color.slice(1, 3), 16);
      const tg = parseInt(v.color.slice(3, 5), 16);
      const tb = parseInt(v.color.slice(5, 7), 16);
      const tolD = v.tol * 2.55;
      const mask = mkCanvas(d.width, d.height);
      const mc = mask.getContext('2d');
      const out = mc.createImageData(d.width, d.height);
      const o = out.data;
      let n = 0;
      for (let i = 0; i < s.length; i += 4){
        if (s[i + 3] < 8) continue;
        const dist = Math.hypot(s[i] - tr, s[i + 1] - tg, s[i + 2] - tb);
        if (dist <= tolD){
          o[i] = 255; o[i + 1] = 255; o[i + 2] = 255;
          o[i + 3] = Math.round(255 * clamp(1 - dist / tolD, 0, 1));
          n++;
        }
      }
      mc.putImageData(out, 0, 0);
      if (!n){ setStatus('Ни один пиксель не похож на образец — увеличьте допуск'); return; }
      makeSelectionFromMask(mask, 'Цветовой диапазон: выделено ' + n + ' пикс. (граница не отображается)');
    },
  });
}

/* ── проект: сохранение и открытие (JSON со всеми слоями) ── */
function buildProjectJSON(){
  const d = App.doc;
  return JSON.stringify({
    app: 'photoshop-prototype', version: 3,
    w: d.width, h: d.height, active: d.active,
    guides: App.guides, fg: App.fg, bg: App.bg,
    layers: d.layers.map(l => ({
      id: l.id, name: l.name, visible: l.visible, opacity: l.opacity,
      blend: l.blend, x: l.x, y: l.y, kind: l.kind || 'pixel',
      adj: l.adj || null, style: l.style, meta: l.meta,
      maskOn: !!l.maskOn,
      maskData: l.mask ? l.mask.toDataURL('image/png') : null,
      data: l.canvas.toDataURL('image/png'),
    })),
  });
}

function saveProject(){
  if (!App.doc){ setStatus('Нет документа'); return; }
  const blob = new Blob([buildProjectJSON()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'project.photoshop.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  setStatus('Проект сохранён: project.photoshop.json (слоёв: ' + App.doc.layers.length + ')');
}

async function openProjectJSON(text){
  let obj;
  try { obj = JSON.parse(text); } catch (err){ setStatus('Файл проекта повреждён (не JSON)'); return; }
  if (!obj || obj.app !== 'photoshop-prototype' || !Array.isArray(obj.layers)){
    setStatus('Это не файл проекта ФотоШоп-прототипа'); return;
  }
  const layers = [];
  for (const s of obj.layers){
    const img = await loadImg(s.data);
    const l = newLayer(s.name);
    l.id = s.id;
    l.visible = s.visible; l.opacity = s.opacity;
    l.blend = s.blend; l.x = s.x || 0; l.y = s.y || 0;
    l.style = s.style || defaultLayerStyle();
    l.meta = s.meta || null;
    l.kind = s.kind || 'pixel';
    l.adj = s.adj || null;
    l.canvas = mkCanvas(obj.w, obj.h);
    l.canvas.getContext('2d').drawImage(img, 0, 0);
    if (s.maskData){
      const mimg = await loadImg(s.maskData);
      l.mask = mkCanvas(obj.w, obj.h);
      l.mask.getContext('2d').drawImage(mimg, 0, 0);
      l.maskOn = s.maskOn !== false;
    }
    layers.push(l);
  }
  LAYER_ID = Math.max.apply(null, layers.map(l => l.id)) + 1;
  App.doc = { width: obj.w, height: obj.h, layers, active: clamp(obj.active || 0, 0, layers.length - 1) };
  App.guides = Array.isArray(obj.guides) ? obj.guides : [];
  if (obj.fg) App.fg = obj.fg;
  if (obj.bg) App.bg = obj.bg;
  App.selection = null;
  App.transform = null;
  App.history = []; App.historyIndex = -1;
  pushHistory('Открыт проект');
  syncDocSize();
  updateSwatches();
  updateSelStatus();
  refreshAllUI();
  zoomFit();
  requestRender(); requestOverlay();
  setStatus('Проект открыт: ' + obj.w + '×' + obj.h + ', слоёв: ' + layers.length);
}

/* ── гистограмма ── */
let histTimer = null;function updateHistogramSoon(){
  if (histTimer) clearTimeout(histTimer);
  histTimer = setTimeout(renderHistogram, 250);
}

function renderHistogram(){
  const cv = document.getElementById('histCanvas');
  if (!cv || !App.doc){ return; }
  const flat = getFlattened();
  const small = mkCanvas(128, Math.max(1, Math.round(128 * flat.height / flat.width)));
  const sc = small.getContext('2d');
  sc.drawImage(flat, 0, 0, small.width, small.height);
  const data = sc.getImageData(0, 0, small.width, small.height).data;
  const bins = new Array(64).fill(0);
  let max = 1;
  for (let i = 0; i < data.length; i += 4){
    if (data[i + 3] < 8) continue;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const b = Math.min(63, Math.floor(lum / 4));
    bins[b]++;
    if (bins[b] > max) max = bins[b];
  }
  const c = cv.getContext('2d');
  c.clearRect(0, 0, cv.width, cv.height);
  c.fillStyle = '#1a1b20';
  c.fillRect(0, 0, cv.width, cv.height);
  const bw = cv.width / 64;
  c.fillStyle = '#9fb3d9';
  for (let i = 0; i < 64; i++){
    const h = Math.round(bins[i] / max * (cv.height - 6));
    c.fillRect(i * bw, cv.height - h, bw - 0.5, h);
  }
}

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
  updateHistogramSoon();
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
  const bm = document.getElementById('btnLayerMask');
  if (bm) bm.addEventListener('click', () => dispatchAction('layer-mask-add'));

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

  /* гистограмма: кнопка обновления */
  const hb = document.getElementById('btnHistUpdate');
  if (hb) hb.addEventListener('click', renderHistogram);
}

initUI();
