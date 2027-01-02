

// ==================== Несохранённые изменения в редакторах ====================
// Редакторы трёх секций: ram/fs — менеджер устройства, pfs — файловая система
// проекта. При уходе (смена файла, устройства, проекта, обновление страницы)
// несохранённые правки защищаются модалкой «Сохранить / Не сохранять / Отмена».
const EDITOR_SECTIONS = ['ram', 'fs', 'pfs'];
const EDITOR_SECTION_LABEL = {ram:'RAM', fs:'FS', pfs:'проект'};

function editorState(section){
  return (section === 'pfs') ? deviceEditors.pfs : deviceEditors[section];
}

function editorFilePath(section){
  const ed = editorState(section);
  return (ed && ed.path) || '';
}

// Есть ли несохранённые правки: текст в textarea отличается от загруженного
// оригинала. Бинарный файл и не выбранный файл «грязным» быть не могут.
function isEditorDirty(section){
  const ed = editorState(section);
  if(!ed || !ed.path || ed.binary) return false;
  const ta = document.getElementById(section + 'Editor');
  return !!ta && ta.value !== ed.original;
}

function dirtyEditorSections(){
  return EDITOR_SECTIONS.filter(isEditorDirty);
}

// Индикатор «●» перед именем файла в заголовке редактора
function updateDirtyMark(section){
  const nameEl = document.getElementById(section + 'FileName');
  if(!nameEl) return;
  const dirty = isEditorDirty(section);
  nameEl.classList.toggle('dirty', dirty);
  if(dirty) nameEl.title = 'Есть несохранённые изменения';
}

// Сохранить перечисленные секции по очереди; false — если хотя бы одна не
// сохранилась локально (ошибка уже показана toast-ом внутри saveFile)
async function saveEditorSections(sections){
  for(const s of sections){
    if(!await saveFile(s)) return false;
  }
  return true;
}

// Активный промис модалки «несохранённых изменений»: закрытие модалки мимо
// её кнопок (Escape, клик по фону) — это отмена (уход не разрешён)
let _unsavedLeaveResolve = null;

function showUnsavedChangesModal(sections, resolve){
  const rows = sections.map(s =>
    `<li style="margin:2px 0"><span style="color:var(--muted)">[${EDITOR_SECTION_LABEL[s] || s}]</span> <span style="font-family:Consolas,monospace">${esc(editorFilePath(s))}</span></li>`
  ).join('');
  showModal(`<h3>⚠️ Несохранённые изменения</h3>
    <p style="font-size:13px;margin:8px 0 4px">Изменены без сохранения:</p>
    <ul style="font-size:13px;margin:4px 0 12px;padding-left:20px">${rows}</ul>
    <p style="font-size:13px;margin:8px 0">Сохранить изменения перед переходом?</p>
    <div class="modal-actions">
      <button id="unsavedDiscardBtn" title="Уйти без сохранения — изменения будут потеряны">Не сохранять</button>
      <button id="unsavedCancelBtn" title="Остаться в редакторе">Отмена</button>
      <button id="unsavedSaveBtn" class="btn-primary" title="Сохранить и перейти">Сохранить</button>
    </div>`);
  _unsavedLeaveResolve = resolve;
  document.getElementById('unsavedSaveBtn').addEventListener('click', async () => {
    _unsavedLeaveResolve = null;
    // Локально не сохранилось — остаёмся в редакторе (уход не разрешён)
    const ok = await saveEditorSections(sections);
    closeModal();
    resolve(ok);
  });
  document.getElementById('unsavedDiscardBtn').addEventListener('click', () => {
    _unsavedLeaveResolve = null;
    closeModal();
    resolve(true);
  });
  document.getElementById('unsavedCancelBtn').addEventListener('click', () => {
    _unsavedLeaveResolve = null;
    closeModal();
    resolve(false);
  });
}

// Проверка перед уходом: при несохранённых правках показывает модалку.
// sections=null — проверить все редакторы (смена устройства/проекта закрывает их все).
// Возвращает промис: true — уход разрешён (нет правок / «Сохранить» / «Не сохранять»),
// false — остаёмся («Отмена» или неудачное сохранение).
function confirmLeaveEditors(sections){
  return new Promise(resolve => {
    const dirty = (sections || EDITOR_SECTIONS).filter(isEditorDirty);
    if(!dirty.length){ resolve(true); return; }
    showUnsavedChangesModal(dirty, resolve);
  });
}

async function loadTree(section){
  if(!activeDevice) return;
  const el = document.getElementById(section + 'Tree');
  if(!el) return;
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/tree/${section}`);
    const d = await r.json();
    if(!d.success){
      el.innerHTML = `<div class="empty-state" style="padding:12px">${esc(d.error || 'Ошибка')}</div>`;
      return;
    }
    if(!d.files.length){
      el.innerHTML = `<div class="empty-state" style="padding:12px">${section === 'ram' ? 'Файлы не загружены' : 'Раздел FS пуст'}</div>`;
      return;
    }
    // Бинарные файлы (*.gz, favicon.ico) видны в дереве, но в редактор не открываются
    el.innerHTML = d.files.map(f =>
      `<div class="devmgr-tree-item" data-section="${section}" data-path="${esc(f)}">
         <span class="devmgr-tree-name">${esc(f)}</span>
       </div>`
    ).join('');
    // Восстанавливаем выбор файла FS (в рамках сессии) при возврате на устройство.
    // Правки в редакторе не затираем: при «грязном» файле автопереключение пропускаем.
    if(section === 'fs' && !isEditorDirty('fs')){
      const key = fsRememberKey();
      const remembered = key ? rememberedFsFile.get(key) : null;
      if(remembered && d.files.includes(remembered)){
        const item = Array.from(el.querySelectorAll('.devmgr-tree-item')).find(i => i.dataset.path === remembered);
        if(item){ item.classList.add('active'); selectFile(section, remembered); }
      }
    }
  }catch(e){
    el.innerHTML = '<div class="empty-state" style="padding:12px">Ошибка загрузки</div>';
  }
}

async function onTreeClick(ev){
  const item = ev.target.closest('.devmgr-tree-item');
  if(!item) return;
  // Смена файла в дереве: при несохранённых правках этой секции — модалка
  if(!await confirmLeaveEditors([item.dataset.section])) return;
  selectFile(item.dataset.section, item.dataset.path);
}

// Бинарный файл в FS (*.gz, favicon.ico): виден в дереве, но содержимое
// в редакторе не показывается (просмотр и редактирование недоступны)
function isBinaryFsPath(path){
  const p = path.toLowerCase();
  return p.endsWith('.gz') || p.split('/').pop() === 'favicon.ico';
}

function showBinaryFileInfo(section, path, size){
  // Путь сохраняем с флагом binary: содержимое в редактор не открывается,
  // но файл можно получить с устройства («⤵ Получить этот файл»)
  deviceEditors[section] = {path, original: '', binary: true};
  const checkPanel = document.getElementById(section + 'Check');
  if(checkPanel) checkPanel.classList.remove('active');
  hideLineNumbers(section);
  const nameEl = document.getElementById(section + 'FileName');
  if(nameEl) nameEl.textContent = path;
  const sizeEl = document.getElementById(section + 'FileSize');
  if(sizeEl) sizeEl.textContent = (typeof size === 'number') ? size + ' байт' : '';
  const ed = document.getElementById(section + 'Editor');
  if(ed){
    ed.value = '';
    ed.disabled = true;
    ed.placeholder = 'Бинарный файл — просмотр и редактирование недоступны';
  }
  // Слой подсветки не читает textarea сам — очищаем явно, иначе в нём
  // остаётся подсвеченный текст предыдущего (текстового) файла
  updateHighlight(section);
  const checkBtn = document.getElementById(section + 'CheckBtn');
  if(checkBtn) checkBtn.style.display = 'none';
  const saveBtn = document.getElementById(section + 'SaveBtn');
  if(saveBtn) saveBtn.disabled = true;
  const pushBtn = document.getElementById(section + 'PushBtn');
  if(pushBtn) pushBtn.disabled = true;
  // Новый файл — индикатор несохранённых правок сбрасываем
  updateDirtyMark(section);
}

async function selectFile(section, path){
  if(section === 'pfs'){
    await selectProjectFile(path);
    return;
  }
  if(!activeDevice) return;
  const treeEl = document.getElementById(section + 'Tree');
  if(treeEl) treeEl.querySelectorAll('.devmgr-tree-item').forEach(i => i.classList.remove('active'));
  if(treeEl){
    const item = Array.from(treeEl.querySelectorAll('.devmgr-tree-item')).find(i => i.dataset.path === path);
    if(item) item.classList.add('active');
  }
  try{
    // Бинарный файл (*.gz, favicon.ico): имя и размер показываем, содержимое не открываем
    if(isBinaryFsPath(path)){
      const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/file/${section}?path=${encodeURIComponent(path)}&meta=1`);
      const d = await r.json();
      if(!d.success){ toast(d.error || 'Ошибка', 'error'); return; }
      showBinaryFileInfo(section, path, d.size);
      return;
    }
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/file/${section}?path=${encodeURIComponent(path)}`);
    const d = await r.json();
    if(!d.success){ toast(d.error || 'Ошибка', 'error'); return; }
    // Любой .json — форматируем с переносами строк, даже если файл однострочный
    if(/\.json$/i.test(path)){
      try{ d.content = JSON.stringify(JSON.parse(d.content), null, 2); }catch(_e){}
    }
    deviceEditors[section] = {path, original: d.content, deviceKey: activeDevice.key || activeDevice.ip};
    const checkPanel = document.getElementById(section + 'Check');
    if(checkPanel){
      // Панель «Проверка» закрывается при переходе на другой файл; для scenario.txt
      // ниже она будет автоматически открыта заново (maybeAutoShowCheck).
      checkPanel.classList.remove('active');
      hideLineNumbers(section);
    }
    document.getElementById(section + 'FileName').textContent = path;
    const sizeEl = document.getElementById(section + 'FileSize');
    if(sizeEl) sizeEl.textContent = (typeof d.size === 'number') ? d.size + ' байт' : '';
    const edEl = document.getElementById(section + 'Editor');
    if(edEl){ edEl.disabled = false; edEl.placeholder = 'Выберите файл'; }
    if(edEl) edEl.value = d.content;
    const isScenario = /scenario\.txt$/i.test(path);
    const checkBtn = document.getElementById(section + 'CheckBtn');
    if(checkBtn) checkBtn.style.display = isScenario ? '' : 'none';
    if(section === 'ram'){
      // RAM: «Сохранить» всегда пишет локально; поддерживаемые прошивкой файлы —
      // ещё и на устройство (если оно в сети)
      const pushBtn = document.getElementById(section + 'PushBtn');
      if(pushBtn){
        pushBtn.disabled = false;
        pushBtn.title = DEVICE_WRITABLE_FILES.includes(path)
          ? 'Сохранить локально и записать на устройство (если оно в сети)'
          : 'Сохранить локально (запись этого файла на устройство прошивкой не поддерживается)';
      }
    } else {
      // FS: «Сохранить» сохраняет локально в папку устройства
      const saveBtn = document.getElementById(section + 'SaveBtn');
      if(saveBtn) saveBtn.disabled = false;
    }
    updateHighlight(section);
    // Новый файл загружен — состояние «грязного» редактора сбрасываем
    updateDirtyMark(section);
    // Запоминаем выбор файла FS (в рамках сессии) — для авто-восстановления при возврате
    if(section === 'fs') rememberFsFile(fsRememberKey(), path);
    // Панель «Результаты проверки» для scenario.txt отображается всегда (пока не закрыли ✕)
    maybeAutoShowCheck(section, path);
  }catch(e){
    toast('Ошибка чтения файла', 'error');
  }
}

// ==================== Подсветка JSON в редакторе ====================
function highlightJson(text){
  let out = '';
  let i = 0;
  const n = text.length;
  const esc = c => String(c).replace(/&/g,'&').replace(/</g,'<').replace(/>/g,'>');
  while(i < n){
    const ch = text[i];
    if(ch === '"'){
      let j = i + 1;
      let s = '"';
      while(j < n){
        s += text[j];
        if(text[j] === '\\' && j + 1 < n){ s += text[j + 1]; j += 2; continue; }
        if(text[j] === '"'){ j++; break; }
        j++;
      }
      out += '<span class="tok-str">' + esc(s) + '</span>';
      i = j;
    } else if(/^[-0-9]/.test(ch)){
      const m = text.slice(i).match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/);
      if(m){ out += '<span class="tok-num">' + esc(m[0]) + '</span>'; i += m[0].length; }
      else { out += esc(ch); i++; }
    } else {
      const m = text.slice(i).match(/^(true|false|null)/);
      if(m){ out += '<span class="tok-lit">' + esc(m[0]) + '</span>'; i += m[0].length; }
      else if(ch === '{' || ch === '}' || ch === '[' || ch === ']'){
        out += '<span class="tok-punct">' + esc(ch) + '</span>'; i++;
      } else {
        out += esc(ch); i++;
      }
    }
  }
  return out;
}

function updateHighlight(section){
  const ta = document.getElementById(section + 'Editor');
  const hl = document.getElementById(section + 'Hl');
  if(!ta || !hl) return;
  // Слой подсветки должен следить за изменением размера редактора (панель
  // результатов, окно браузера) — см. комментарий у ensureHlResizeSync
  ensureHlResizeSync(section);
  const ed = deviceEditors[section];
  const path = (ed && ed.path) || '';
  const isJson = /\.json$/i.test(path);
  const isScen = /scenario\.txt$/i.test(path);
  // Textarea рисует завершающий '\n' файла как реальную пустую строку (на ней
  // стоит курсор, она входит в scrollHeight), а <pre> — нет: перенос в самом
  // конце блока не создаёт строку. Без компенсации слой подсветки на одну
  // строку ниже textarea: у низа файла цветной текст уезжает на строку вверх
  // относительно выделения и номеров строк. Добавляем в слой один '\n' ровно
  // тогда, когда он есть в тексте, — тогда все три слоя (textarea, подсветка,
  // номера строк) имеют одинаковую высоту контента.
  const tail = ta.value.endsWith('\n') ? '\n' : '';
  if(isJson){
    hl.innerHTML = highlightJson(ta.value) + tail;
    applyHl(ta, hl);
  } else if(isScen){
    const text = ta.value;
    const mask = buildCodeMask(text);
    const pair = findBracketPairAtCursor(ta, text, mask);
    hl.innerHTML = highlightScenario(text, pair, mask) + tail;
    applyHl(ta, hl);
  } else {
    hl.innerHTML = '';
    hl.style.display = 'none';
    ta.classList.remove('transparent');
  }
}

function applyHl(ta, hl){
  hl.style.display = 'block';
  // Слой подсветки должен совпадать с textarea по клиентской области (без
  // полос прокрутки), а не по рамке. У textarea с горизонтальной полосой
  // clientHeight меньше offsetHeight на высоту полосы: если слой взять по
  // offsetHeight, его максимум прокрутки окажется меньше, слой «упрётся» в
  // свой предел раньше textarea, и у самого низа текст уедет на высоту полосы
  // — выделение перестанет совпадать со строками. clientWidth/clientHeight
  // дают textarea и слою одинаковую видимую область и одинаковые максимумы
  // прокрутки, поэтому scrollTop переносится без обрезки вплоть до низа.
  hl.style.left = ta.offsetLeft + 'px';
  hl.style.top = ta.offsetTop + 'px';
  hl.style.width = ta.clientWidth + 'px';
  hl.style.height = ta.clientHeight + 'px';
  hl.scrollTop = ta.scrollTop;
  hl.scrollLeft = ta.scrollLeft;
  ta.classList.add('transparent');
}

function onEditorInput(section){
  updateHighlight(section);
  updateDirtyMark(section);
  const lines = document.getElementById(section + 'Lines');
  if(lines && lines.style.display !== 'none') renderLineNumbers(section);
}

function onEditorCaret(section){
  updateHighlight(section);
}

// ==================== Подсветка scenario.txt ====================
const SCEN_KW = new Set(['if','then','else','end','while','for','do','break','stop','return','and','or','not']);
const SCEN_OP = /^(===|!==|==|!=|<=|>=|:=|\|\||&&|[|&+\-*/%=<>!])/;
const OPEN_BR = '([{';
const CLOSE_BR = ')]}';

// Маска: 1 — код, 0 — строка/комментарий (в них скобки не считаем)
function buildCodeMask(text){
  const mask = new Uint8Array(text.length);
  let inStr = false, inComment = false;
  for(let i = 0; i < text.length; i++){
    const c = text[i];
    if(inComment){
      if(c === '\n'){ inComment = false; mask[i] = 1; }
      else mask[i] = 0;
      continue;
    }
    if(inStr){
      mask[i] = 0;
      if(c === '\\'){ if(i + 1 < text.length){ mask[i + 1] = 0; i++; } continue; }
      if(c === '"') inStr = false;
      continue;
    }
    if(c === '#'){ inComment = true; mask[i] = 0; continue; }
    if(c === '"'){ inStr = true; mask[i] = 0; continue; }
    mask[i] = 1;
  }
  return mask;
}

function matchBracket(text, p, mask){
  const ch = text[p];
  if(mask && mask[p] === 0) return null;
  const oi = OPEN_BR.indexOf(ch);
  if(oi >= 0){
    const close = CLOSE_BR[oi];
    let depth = 0;
    for(let i = p + 1; i < text.length; i++){
      if(mask && mask[i] === 0) continue;
      const t = text[i];
      if(t === ch) depth++;
      else if(t === close){ if(depth === 0) return [p, i]; depth--; }
    }
    return null;
  }
  const ci = CLOSE_BR.indexOf(ch);
  if(ci >= 0){
    const open = OPEN_BR[ci];
    let depth = 0;
    for(let i = p - 1; i >= 0; i--){
      if(mask && mask[i] === 0) continue;
      const t = text[i];
      if(t === ch) depth++;
      else if(t === open){ if(depth === 0) return [i, p]; depth--; }
    }
    return null;
  }
  return null;
}

function findBracketPairAtCursor(ta, text, mask){
  const pos = (ta.selectionStart != null) ? ta.selectionStart : 0;
  const candidates = [];
  if(pos < text.length) candidates.push(pos);
  if(pos > 0) candidates.push(pos - 1);
  for(const p of candidates){
    if(OPEN_BR.indexOf(text[p]) < 0 && CLOSE_BR.indexOf(text[p]) < 0) continue;
    const pair = matchBracket(text, p, mask);
    if(pair) return pair;
  }
  return null;
}

function highlightScenario(text, pair, mask){
  const esc = c => String(c).replace(/&/g,'&').replace(/</g,'<').replace(/>/g,'>');
  let out = '';
  let i = 0;
  const n = text.length;
  while(i < n){
    const ch = text[i];
    if(ch === '#'){
      let j = i;
      while(j < n && text[j] !== '\n') j++;
      out += '<span class="tok-comment">' + esc(text.slice(i, j)) + '</span>';
      i = j;
      continue;
    }
    if(ch === '"'){
      let j = i + 1;
      let s = '"';
      while(j < n){
        s += text[j];
        if(text[j] === '\\' && j + 1 < n){ s += text[j + 1]; j += 2; continue; }
        if(text[j] === '"'){ j++; break; }
        j++;
      }
      out += '<span class="tok-str">' + esc(s) + '</span>';
      i = j;
      continue;
    }
    if(/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(text[i + 1]))){
      const m = text.slice(i).match(/^-?\d+(\.\d+)?([eE][+-]?\d+)?/);
      if(m){ out += '<span class="tok-num">' + esc(m[0]) + '</span>'; i += m[0].length; continue; }
    }
    if(/[A-Za-z_]/.test(ch)){
      const m = text.slice(i).match(/^[A-Za-z_]\w*/);
      const word = m[0];
      let j = i + word.length;
      let k = j;
      while(k < n && /\s/.test(text[k])) k++;
      const isFn = text[k] === '(';
      const cls = SCEN_KW.has(word) ? 'tok-kw' : (isFn ? 'tok-fn' : '');
      out += cls ? ('<span class="' + cls + '">' + esc(word) + '</span>') : esc(word);
      i = j;
      continue;
    }
    const om = text.slice(i).match(SCEN_OP);
    if(om){
      out += '<span class="tok-op">' + esc(om[0]) + '</span>';
      i += om[0].length;
      continue;
    }
    if(OPEN_BR.indexOf(ch) >= 0 || CLOSE_BR.indexOf(ch) >= 0){
      if(pair && (i === pair[0] || i === pair[1])) out += '<span class="tok-bracket">' + esc(ch) + '</span>';
      else out += '<span class="tok-punct">' + esc(ch) + '</span>';
      i++;
      continue;
    }
    if(';,.'.indexOf(ch) >= 0){
      out += '<span class="tok-punct">' + esc(ch) + '</span>';
      i++;
      continue;
    }
    out += esc(ch);
    i++;
  }
  return out;
}

// ==================== Анализ scenario.txt на зацикливание ====================
const SCEN_KW_COND = new Set(['if','then','else','true','false','null','and','or','not','end']);

function tokenizeScenario(text){
  const toks = [];
  let i = 0, n = text.length, line = 1;
  while(i < n){
    const c = text[i];
    if(c === '\n'){ line++; i++; continue; }
    if(c === ' ' || c === '\t' || c === '\r'){ i++; continue; }
    if(c === '#'){ while(i < n && text[i] !== '\n') i++; continue; }
    if(c === '"'){
      let j = i + 1, s = '"';
      while(j < n){
        s += text[j];
        if(text[j] === '\\' && j + 1 < n){ s += text[j + 1]; j += 2; continue; }
        if(text[j] === '"'){ j++; break; }
        j++;
      }
      toks.push({type:'str', value:s, line}); i = j; continue;
    }
    if(/[0-9]/.test(c)){
      const m = text.slice(i).match(/^\d+(\.\d+)?([eE][+-]?\d+)?/);
      toks.push({type:'num', value:m[0], line}); i += m[0].length; continue;
    }
    if(/[A-Za-z_]/.test(c)){
      const m = text.slice(i).match(/^[A-Za-z_]\w*/);
      toks.push({type:'word', value:m[0], line}); i += m[0].length; continue;
    }
    const two = text.substr(i, 2);
    if(two === '==' || two === '!=' || two === '<=' || two === '>=' || two === ':=' || two === '&&' || two === '||'){
      toks.push({type:'sym', value:two, line}); i += 2; continue;
    }
    toks.push({type:'sym', value:c, line}); i++;
  }
  return toks;
}

function parseScenarioRules(text){
  const toks = tokenizeScenario(text);
  const rules = [];
  let idx = 0, n = toks.length;

  function peek(k){ return toks[idx + (k || 0)]; }

  function skipToStatementEnd(allowMultiLine){
    if(idx >= n) return;
    const startLine = peek().line;
    while(idx < n){
      const t = peek();
      if(!t) return;
      if(t.value === ';'){ idx++; return; }
      if(t.value === '}') return;
      if(t.type === 'word' && (t.value === 'else' || t.value === 'then')) return;
      // Если разрешена многострочность — ограничиваемся только ; или }
      if(allowMultiLine){ idx++; continue; }
      if(t.line !== startLine) return;
      idx++;
    }
  }

  function parseBody(rule, allowMultiLine){
    const t = peek();
    if(!t) return;
    if(t.type === 'sym' && t.value === '{'){ idx++; parseRuleList(rule, true); return; }
    if(t.type === 'word' && t.value === 'if'){ parseIf(rule); return; }
    if(t.type === 'word'){
      const nx = peek(1);
      if(nx && nx.type === 'sym' && (nx.value === '=' || nx.value === ':=')){
        // ':=' не вызывает событие (перепроверку условий) — в зацикливание не входит
        if(nx.value === '=') rule.writes.push(t.value);
        idx += 2; skipToStatementEnd(allowMultiLine); return;
      }
    }
    skipToStatementEnd(allowMultiLine);
  }

  function parseIf(parentRule){
    const ifTok = peek();
    idx++;
    const rule = {line: ifTok.line, cond:[], writes:[]};
    const condSet = new Set();
    while(idx < n){
      const t = peek();
      if(!t) break;
      if(t.type === 'word' && t.value === 'then'){ idx++; break; }
      if(t.type === 'word' && t.value === 'else') break;
      if(t.type === 'word' && !SCEN_KW_COND.has(t.value)) condSet.add(t.value);
      idx++;
    }
    rule.cond = Array.from(condSet);
    // Если после условия нет тела — выходим
    if(idx >= n) { rules.push(rule); return; }
    parseBody(rule, true);
    if(idx < n && peek().type === 'word' && peek().value === 'else'){
      idx++;
      parseBody(rule, true);
    }
    if(parentRule){ for(const w of rule.writes) parentRule.writes.push(w); }
    rules.push(rule);
  }

  function parseRuleList(targetRule, stopOnClose){
    while(idx < n){
      const startIdx = idx;
      const t = peek();
      if(!t) break;
      if(t.type === 'sym'){
        if(t.value === '}'){
          if(stopOnClose){ idx++; return; }
          // лишняя '}' вне блока (остатки закомментированных правил) — пропускаем,
          // чтобы не обрывать разбор остальных условий
          idx++;
          continue;
        }
        if(t.value === '{'){ idx++; parseRuleList(targetRule, true); continue; }
        if(t.value === ';'){ idx++; continue; }
      }
      if(t.type === 'word'){
        if(t.value === 'if'){ parseIf(targetRule); continue; }
        if(t.value === 'else'){ idx++; continue; }
        const nx = peek(1);
        if(nx && nx.type === 'sym' && (nx.value === '=' || nx.value === ':=')){
          // ':=' не вызывает событие (перепроверку условий) — в зацикливание не входит
          if(nx.value === '=' && targetRule) targetRule.writes.push(t.value);
          idx += 2; skipToStatementEnd(true);
          if(idx === startIdx) idx++;
          continue;
        }
        skipToStatementEnd(true);
        // Защита от бесконечного цикла: граничные токены (then/else/})
        // возвращаются из skipToStatementEnd без продвижения idx.
        if(idx === startIdx) idx++;
        continue;
      }
      skipToStatementEnd(true);
      if(idx === startIdx) idx++;
    }
  }

  parseRuleList(null, false);
  return rules;
}

const CYCLE_LIMIT = 2000;   // предел найденных циклов, чтобы браузер не зависал на плотном графе
function findVarCycles(edges, limit = CYCLE_LIMIT){
  const adj = {};
  for(let i = 0; i < edges.length; i++){
    const e = edges[i];
    (adj[e.from] = adj[e.from] || []).push({to: e.to, ei: i});
  }
  const cycles = [], visited = {}, inStack = {}, pathVars = [], pathEdges = [];
  let limited = false;
  function dfs(u){
    if(limited) return;
    if(cycles.length >= limit){ limited = true; return; }
    visited[u] = true; inStack[u] = true; pathVars.push(u);
    const outs = adj[u] || [];
    for(const o of outs){
      if(limited || cycles.length >= limit){ limited = true; break; }
      if(inStack[o.to]){
        const si = pathVars.indexOf(o.to);
        if(si >= 0) cycles.push({vars: pathVars.slice(si).concat(o.to), edges: pathEdges.slice(si).concat(o.ei)});
      } else if(!visited[o.to]){
        pathEdges.push(o.ei); dfs(o.to); pathEdges.pop();
      }
    }
    pathVars.pop(); inStack[u] = false;
  }
  for(const s of Object.keys(adj)){ if(!limited && !visited[s]) dfs(s); }
  return {cycles, limited};
}

function dedupeCycles(cycles){
  const seen = new Set(), out = [];
  for(const c of cycles){
    const vs = c.vars.slice(0, -1);
    const len = vs.length;
    if(len === 0) continue;
    let best = null;
    for(let r = 0; r < len; r++){
      const key = Array.from({length: len}, (_, i) => vs[(r + i) % len]).join('>');
      if(best === null || key < best) best = key;
    }
    if(!seen.has(best)){ seen.add(best); out.push(c); }
  }
  return out;
}

function cycleHtml(c, edges, srcOf, label){
  let h = '<div style="border:1px solid var(--border,#555);border-radius:6px;padding:8px 10px;margin:8px 0">';
  h += `<b>Цикл ${label}:</b><br>`;
  const steps = [];
  for(let k = 0; k < c.edges.length; k++){
    const e = edges[c.edges[k]];
    const from = c.vars[k], to = c.vars[k + 1];
    const src = srcOf(e.lines);
    steps.push(`<code>${esc(from)}</code> → [стр. ${esc(e.lines.join(', '))}] → <code>${esc(to)}</code>` +
      (src ? `<div style="margin-left:14px;color:var(--muted);font-size:12px">└ ${esc(src)}</div>` : ''));
  }
  h += steps.join('<br>');
  h += '</div>';
  return h;
}

// ==================== Проверка непарных скобок ====================
function checkBraces(text){
  const errors = [];
  // Используем токенизатор — он уже пропускает комментарии (# ...) и строки (" ... "),
  // поэтому скобки внутри комментариев и строк не считаются.
  const toks = tokenizeScenario(text);
  const opens = {'{':'}', '(':')', '[':']'};
  const closes = {'}':'{', ')':'(', ']':'['};
  const stack = [];
  for(const t of toks){
    if(t.type !== 'sym') continue;
    const v = t.value;
    if(opens[v]){
      stack.push({ch: v, line: t.line});
    } else if(closes[v]){
      if(stack.length === 0){
        errors.push(`Непарная закрывающая скобка ${v} на стр. ${t.line}`);
      } else {
        const top = stack[stack.length - 1];
        if(top.ch !== closes[v]){
          errors.push(`Непарная скобка: открыта «${top.ch}» на стр. ${top.line}, а закрыта «${v}» на стр. ${t.line}`);
        }
        stack.pop();
      }
    }
  }
  for(const s of stack){
    errors.push(`Непарная открывающая скобка ${s.ch} на стр. ${s.line}`);
  }
  return errors;
}

// ==================== Проверка непарных if/then/else ====================
// Рекурсивный разбор: корректно учитывает вложенность {} и конструкции
// `if cond then { ... } else { ... }`. Комментарии и строки пропускает
// через tokenizeScenario.
function checkIfThenElse(text){
  const errors = [];
  const toks = tokenizeScenario(text);
  let i = 0, n = toks.length;

  function peek(k){ return toks[i + (k || 0)]; }

  // Пропуск одиночного оператора до конца строки / ; / } (границы оператора).
  function skipStatement(){
    const startLine = peek() ? peek().line : 0;
    while(i < n){
      const t = peek();
      if(!t) break;
      if(t.type === 'sym' && (t.value === ';' || t.value === '}')) break;
      if(t.type === 'word' && (t.value === 'else' || t.value === 'then' || t.value === 'if')) break;
      if(t.line !== startLine) break;
      i++;
    }
  }

  function parseBlock(){
    i++; // съесть '{'
    while(i < n){
      const t = peek();
      if(!t) break;
      if(t.type === 'sym' && t.value === '}'){ i++; return; }
      parseStatement();
    }
  }

  function parseBody(){
    const t = peek();
    if(!t) return;
    if(t.type === 'sym' && t.value === '{'){ parseBlock(); return; }
    if(t.type === 'word' && t.value === 'if'){ parseIf(); return; }
    skipStatement();
  }

  function parseStatement(){
    const t = peek();
    if(!t) return;
    if(t.type === 'word' && t.value === 'if'){ parseIf(); return; }
    if(t.type === 'sym' && t.value === '{'){ parseBlock(); return; }
    if(t.type === 'sym' && t.value === ';'){ i++; return; }
    if(t.type === 'sym' && t.value === '}'){ return; } // закроет вызывающий блок
    skipStatement();
  }

  function parseIf(){
    const ifTok = peek();
    i++; // съесть 'if'
    // условие до then / else
    while(i < n){
      const t = peek();
      if(!t) break;
      if(t.type === 'word' && t.value === 'then'){ i++; break; }
      if(t.type === 'word' && t.value === 'else'){
        errors.push(`if на стр. ${ifTok.line} имеет else без then`);
        i++;
        return;
      }
      i++;
    }
    const after = peek();
    if(after && after.type === 'sym' && (after.value === '}' || after.value === ';')){
      errors.push(`if на стр. ${ifTok.line} не имеет тела после then`);
      if(after.value === ';') i++;
      return;
    }
    parseBody();
    if(i < n && peek().type === 'word' && peek().value === 'else'){
      i++;
      parseBody();
    }
  }

  // ---- разбор верхнего уровня ----
  while(i < n){
    const t = peek();
    if(!t) break;
    if(t.type === 'word' && t.value === 'if'){ parseIf(); continue; }
    if(t.type === 'word' && (t.value === 'then' || t.value === 'else')){
      errors.push(`${t.value} на стр. ${t.line} без соответствующего if`);
      i++; continue;
    }
    if(t.type === 'sym' && t.value === ';'){ i++; continue; }
    if(t.type === 'sym' && t.value === '{'){ parseBlock(); continue; }
    if(t.type === 'sym' && t.value === '}'){ i++; continue; } // лишняя скобка (разбирает checkBraces)
    skipStatement();
    if(!peek()) break;
  }

  return errors;
}

// ==================== Сбор всех переменных из сценария ====================
function extractScenarioVars(text){
  const vars = new Set();
  const toks = tokenizeScenario(text);
  for(const t of toks){
    if(t.type === 'word' && !SCEN_KW_COND.has(t.value)){
      vars.add(t.value);
    }
  }
  return Array.from(vars);
}

// Карта «имя переменной → номера строк сценария, где она встречается».
// Повторы на одной строке схлопываются, порядок строк — по сценарию.
// Нужно проверке переменных config.json для подсказки, где используется переменная.
function extractScenarioVarLines(text){
  const map = {};
  const toks = tokenizeScenario(text);
  for(const t of toks){
    if(t.type !== 'word' || SCEN_KW_COND.has(t.value)) continue;
    if(!map[t.value]) map[t.value] = [];
    if(map[t.value][map[t.value].length - 1] !== t.line) map[t.value].push(t.line);
  }
  return map;
}

// Кэш списков функций для проверки сценариев (из /api/scenario/functions).
let scenFuncCache = null;
async function getScenFuncs(){
  if(scenFuncCache) return scenFuncCache;
  try{
    const r = await fetch('/api/scenario/functions');
    const d = await r.json();
    scenFuncCache = (d && d.success) ? {reserved: d.reserved || [], bySubtype: d.bySubtype || {}} : {reserved: [], bySubtype: {}};
  }catch(e){
    scenFuncCache = {reserved: [], bySubtype: {}};
  }
  return scenFuncCache;
}

// Извлекает вызовы вида <ID>.<функция> из токенов сценария.
function extractDottedCalls(text){
  const toks = tokenizeScenario(text);
  const calls = [];
  for(let i = 0; i < toks.length - 2; i++){
    const a = toks[i], b = toks[i + 1], c = toks[i + 2];
    if(a.type === 'word' && b.type === 'sym' && b.value === '.' && c.type === 'word'){
      calls.push({item: a.value, func: c.value, line: a.line});
    }
  }
  return calls;
}

// ==================== Расширенная проверка scenario.txt ====================
async function checkScenarioLoops(section){
  const ed = deviceEditors[section];
  const path = (ed && ed.path) || '';
  if(!/scenario\.txt$/i.test(path)){ toast('Откройте файл scenario.txt для проверки', 'info'); return; }

  // Кнопка «🔍 Проверка» всегда запускает проверку заново по текущему содержимому
  // редактора. Кэш используется только для автопоказа при возврате к файлу
  // (maybeAutoShowCheck) — сам запуск он не подменяет.

  const ta = document.getElementById(section + 'Editor');
  const text = ta ? ta.value : '';
  // config.json ищем в той же папке, что и scenario.txt
  const cfgPath = path.replace(/[^/\\]*$/, 'config.json');
  // Ключ папки устройства запоминаем при открытии файла (selectFile) — проверка
  // работает с сохранённым config.json и не зависит от выбора устройства
  const deviceKey = (ed && ed.deviceKey) || (activeDevice ? (activeDevice.key || activeDevice.ip) : null);

  // Набор «известных» имён: функции из sceninfo.json и модулей, функции после точки,
  // системные события. Их не считаем неизвестными переменными config.json.
  const scenFuncs = await getScenFuncs();
  const knownFuncNames = new Set(scenFuncs.reserved);
  for(const k in scenFuncs.bySubtype){
    for(const f of scenFuncs.bySubtype[k]) knownFuncNames.add(f);
  }
  for(const c of extractDottedCalls(text)) knownFuncNames.add(c.func);
  ['onStart','onError','onInit','onWifi'].forEach(n => knownFuncNames.add(n));

  const srcLines = text.split('\n');
  const srcOf = ls => ls.map(L => (srcLines[L - 1] || '').trim()).filter(Boolean).join('  ‖  ');
  
  let html = '<p><b>🔍 Расширенная проверка сценария</b></p>';
  html += `<p style="color:var(--muted);margin:0 0 8px">Файл: <code>${esc(path)}</code></p>`;

  // ===== 1. Проверка скобок =====
  html += '<div style="margin-top:12px"><h4 style="font-size:13px;margin-bottom:6px">📌 Проверка скобок</h4>';
  const braceErrors = checkBraces(text);
  if(braceErrors.length === 0){
    html += '<p style="color:#2e7d32;font-size:12px">✓ Все скобки {}.()[] сбалансированы.</p>';
  } else {
    html += '<p style="color:#c62828;font-size:12px">⚠ Найдено проблем со скобками: ' + braceErrors.length + '</p>';
    for(const err of braceErrors.slice(0, 20)){
      html += `<p style="color:#c62828;font-size:11px;margin:2px 0">• ${esc(err)}</p>`;
    }
    if(braceErrors.length > 20) html += `<p style="color:var(--muted);font-size:11px">…и ещё ${braceErrors.length - 20} ошибок.</p>`;
  }
  html += '</div>';
  
  // ===== 2. Проверка if/then/else =====
  html += '<div style="margin-top:12px"><h4 style="font-size:13px;margin-bottom:6px">📌 Проверка if/then/else</h4>';
  const ifElseErrors = checkIfThenElse(text);
  if(ifElseErrors.length === 0){
    html += '<p style="color:#2e7d32;font-size:12px">✓ Все if/then/else имеют пары.</p>';
  } else {
    html += '<p style="color:#c62828;font-size:12px">⚠ Найдено проблем с if/then/else: ' + ifElseErrors.length + '</p>';
    for(const err of ifElseErrors.slice(0, 20)){
      html += `<p style="color:#c62828;font-size:11px;margin:2px 0">• ${esc(err)}</p>`;
    }
    if(ifElseErrors.length > 20) html += `<p style="color:var(--muted);font-size:11px">…и ещё ${ifElseErrors.length - 20} ошибок.</p>`;
  }
  html += '</div>';
  
  // ===== 3. Проверка зацикливания =====
  html += '<div style="margin-top:12px"><h4 style="font-size:13px;margin-bottom:6px">📌 Проверка зацикливания</h4>';
  const rules = parseScenarioRules(text);
  const edgeMap = {};
  for(const r of rules){
    for(const trig of r.cond){
      for(const w of r.writes){
        const k = trig + '|' + w;
        if(!edgeMap[k]) edgeMap[k] = {from: trig, to: w, lines: []};
        edgeMap[k].lines.push(r.line);
      }
    }
  }
  const edges = Object.keys(edgeMap).map(k => {
    const e = edgeMap[k];
    return {from: e.from, to: e.to, line: Math.min.apply(null, e.lines), lines: e.lines};
  });
  
  html += `<p style="color:var(--muted);font-size:12px">Условий: <b>${rules.length}</b> · зависимостей: <b>${edges.length}</b>`;
  
  const {cycles: foundCycles, limited} = findVarCycles(edges);
  const rawCycles = dedupeCycles(foundCycles);
  const selfCycles = rawCycles.filter(c => c.vars[0] === c.vars[1]);
  const multiCycles = rawCycles.filter(c => c.vars[0] !== c.vars[1]);
  
  if(rawCycles.length === 0){
    html += '<p style="color:#2e7d32;font-size:12px;margin-top:4px">✓ Зацикливаний не обнаружено.</p>';
  } else {
    html += ` · циклов: <b>${rawCycles.length}</b> (многошаговых: <b>${multiCycles.length}</b>, самозамыканий: <b>${selfCycles.length}</b>)</p>`;
    html += '<p style="color:var(--muted);font-size:11px;margin-top:4px">Изменение переменной оператором <code>=</code> перепроверяет условия. <code>:=</code> события не вызывает.</p>';
    
    if(multiCycles.length){
      html += '<div style="margin-top:6px"><b style="color:#c62828;font-size:12px">Многошаговые циклы:</b></div>';
      multiCycles.slice(0, 10).forEach((c, ci) => { html += cycleHtml(c, edges, srcOf, ci + 1); });
    }
    if(selfCycles.length){
      html += '<div style="margin-top:6px"><b style="color:#b26a00;font-size:12px">Самозамыкания:</b> обычно корректная защита, но может зациклиться</div>';
      selfCycles.slice(0, 10).forEach((c, ci) => { html += cycleHtml(c, edges, srcOf, 'С' + (ci + 1)); });
    }
  }
  html += '</div>';
  
  // ===== 4. Проверка переменных в config.json =====
  html += '<div style="margin-top:12px"><h4 style="font-size:13px;margin-bottom:6px">📌 Проверка переменных в config.json</h4>';
  html += `<p style="color:var(--muted);font-size:12px">Загрузка сохранённого <code>${esc(cfgPath)}</code> ${section === 'pfs' ? 'из data_svelte проекта' : 'из папки устройства'}...</p>`;

  if(section === 'pfs' && !currentProject){
    html += '<p style="color:#c62828;font-size:12px">⚠ Проект не выбран, нельзя проверить переменные.</p>';
  } else {
    const savedCfgItems = await fetchConfigItems(section, deviceKey, cfgPath);
    if(savedCfgItems === null){
      html += `<p style="color:#b26a00;font-size:12px">⚠ Сохранённый <code>${esc(cfgPath)}</code> не найден рядом со scenario.txt — переменные не проверены.</p>`;
      html += '<p style="color:var(--muted);font-size:11px;margin-top:4px">Сохраните config.json в той же папке (RAM/FS устройства или data_svelte проекта), чтобы проверка заработала.</p>';
    } else {
      const itemIds = savedCfgItems.map(it => it && it.id != null ? String(it.id) : '').filter(s => s !== '');
      const varLines = extractScenarioVarLines(text);
      const scenarioVars = extractScenarioVars(text).filter(v => !knownFuncNames.has(v));
      const unknownVars = scenarioVars.filter(v => !itemIds.includes(v));

      html += `<p style="color:var(--muted);font-size:12px">Переменных в сценарии: <b>${scenarioVars.length}</b> · ID в config.json: <b>${itemIds.length}</b>`;

      if(itemIds.length === 0){
        html += ' (config.json пуст)</p>';
      } else if(unknownVars.length === 0){
        html += '<p style="color:#2e7d32;font-size:12px;margin-top:4px">✓ Все переменные сценария найдены в config.json по полю "id".</p>';
      } else {
        html += ` · неизвестных: <b style="color:#c62828">${unknownVars.length}</b></p>`;
        html += '<p style="color:#c62828;font-size:11px;margin-top:4px">⚠ Эти переменные не найдены в config.json по полю "id":</p>';
        for(const v of unknownVars.slice(0, 30)){
          const vlines = (varLines[v] || []).join(', ');
          html += `<p style="color:#c62828;font-size:11px;margin:2px 0">• <code>${esc(v)}</code>` +
            (vlines ? ` — используется на стр. ${esc(vlines)}` : '') + '</p>';
        }
        if(unknownVars.length > 30) html += `<p style="color:var(--muted);font-size:11px">…и ещё ${unknownVars.length - 30} переменных.</p>`;
        html += '<p style="color:var(--muted);font-size:11px;margin-top:4px">Совет: проверьте, что ID элементов в config.json совпадают с именами переменных в сценарии.</p>';
      }
    }
  }
  html += '</div>';
  
  // ===== 5. Проверка встроенных функций (ID.функция) =====
  html += '<div style="margin-top:12px"><h4 style="font-size:13px;margin-bottom:6px">📌 Проверка встроенных функций</h4>';
  const dottedCalls = extractDottedCalls(text);
  if(dottedCalls.length === 0){
    html += '<p style="color:var(--muted);font-size:12px">Вызовов функций через точку (ID.функция()) не найдено.</p>';
  } else {
    const reservedSet = new Set(scenFuncs.reserved);
    const cfgItems = (await fetchConfigItems(section, deviceKey, cfgPath)) || [];
    const subtypeById = {};
    for(const it of cfgItems){
      if(it && typeof it === 'object' && it.id){
        subtypeById[String(it.id)] = it.subtype || it.type || '';
      }
    }
    const seen = new Set();
    const unknown = [];
    let checked = 0;
    for(const c of dottedCalls){
      const key = c.item + '.' + c.func;
      if(seen.has(key)) continue;
      seen.add(key);
      const sub = subtypeById[c.item];
      let valid = false;
      if(reservedSet.has(c.func)){
        valid = true;               // глобальная/зарезервированная функция (sceninfo.json)
      } else if(sub && scenFuncs.bySubtype[sub]){
        valid = scenFuncs.bySubtype[sub].includes(c.func);   // функция модуля элемента
      }
      checked++;
      if(!valid){
        unknown.push({item: c.item, func: c.func, line: c.line, sub});
      }
    }
    html += `<p style="color:var(--muted);font-size:12px">Уникальных вызовов ID.функция: <b>${checked}</b></p>`;
    if(unknown.length === 0){
      html += '<p style="color:#2e7d32;font-size:12px;margin-top:4px">✓ Все функции найдены в funcInfo модулей / зарезервированном списке.</p>';
    } else {
      html += `<p style="color:#c62828;font-size:12px;margin-top:4px">⚠ Неизвестные встроенные функции: <b>${unknown.length}</b></p>`;
      for(const u of unknown.slice(0, 30)){
        html += `<p style="color:#c62828;font-size:11px;margin:2px 0">• стр. ${u.line}: <code>${esc(u.item)}.${esc(u.func)}()</code>` +
          (u.sub ? ` (модуль элемента: <code>${esc(u.sub)}</code>)` : ' (элемент не найден в config.json по id)') + '</p>';
      }
      if(unknown.length > 30) html += `<p style="color:var(--muted);font-size:11px">…и ещё ${unknown.length - 30}.</p>`;
      html += '<p style="color:var(--muted);font-size:11px;margin-top:4px">Функция после точки должна существовать в about.funcInfo модуля элемента (или быть зарезервированной в sceninfo.json).</p>';
    }
  }
  html += '</div>';
  
  const panel = document.getElementById(section + 'Check');
  const body = document.getElementById(section + 'CheckBody');
  if(panel && body){
    body.innerHTML = html;
    panel.classList.add('active');
    showLineNumbers(section);
    persistCheck(section, path, html);
  }
}
// Кэш результатов проверки scenario.txt (в пределах сессии). Ключ — секция +
// идентификатор устройства/проекта + путь, поэтому у каждого scenario.txt каждого
// устройства/проекта своя проверка. Проверка запускается только кнопкой
// «🔍 Проверка»; при возврате к файлу панель показывается автоматически лишь если
// в кэше есть результат. Закрытие панели ✕ очищает кэш этого файла (dismissed
// запоминает, что автопоказ для него больше не нужен до новой проверки).
const persistedScenarioCheck = new Map();
const persistedScenarioCheckDismissed = new Set();

function checkOwnerKey(section){
  if(section === 'pfs'){
    return currentProject ? (currentProject.category + '/' + currentProject.name) : '';
  }
  const ed = deviceEditors[section] || {};
  return ed.deviceKey || (activeDevice ? (activeDevice.key || activeDevice.ip) : '');
}

function checkKey(section, path){
  return section + '::' + checkOwnerKey(section) + '::' + String(path || '').replace(/\\/g, '/');
}

function persistCheck(section, path, html){
  if(!html) return;
  const key = checkKey(section, path);
  persistedScenarioCheck.set(key, html);
  // Новая проверка по кнопке снова включает автопоказ для этого файла
  persistedScenarioCheckDismissed.delete(key);
}

function getPersistedCheck(section, path){
  return persistedScenarioCheck.get(checkKey(section, path)) || null;
}

function isCheckDismissed(section, path){
  return persistedScenarioCheckDismissed.has(checkKey(section, path));
}

// Закрытие панели «Проверка» ✕ очищает кэш проверки этого сценария
// (этого проекта/устройства) и отключает автопоказ до новой проверки.
function closeCheck(section){
  const panel = document.getElementById(section + 'Check');
  if(panel) panel.classList.remove('active');
  hideLineNumbers(section);
  const ed = (section === 'pfs') ? (deviceEditors.pfs || {}) : (deviceEditors[section] || {});
  const path = (ed && ed.path) || '';
  if(path){
    const key = checkKey(section, path);
    persistedScenarioCheckDismissed.add(key);
    persistedScenarioCheck.delete(key);
  }
}

// Автопоказ панели «Проверка» при открытии scenario.txt: панель показывается
// только если в кэше сессии есть сохранённый результат для этого файла
// (этого устройства/проекта). Сама проверка автоматически не запускается.
function maybeAutoShowCheck(section, path){
  if(!/scenario\.txt$/i.test(path || '')) return;
  if(isCheckDismissed(section, path)) return;
  const cached = getPersistedCheck(section, path);
  if(!cached) return;
  const panel = document.getElementById(section + 'Check');
  const body = document.getElementById(section + 'CheckBody');
  if(panel && body){
    body.innerHTML = cached;
    panel.classList.add('active');
    showLineNumbers(section);
  }
}

function onEditorScroll(section){
  const hl = document.getElementById(section + 'Hl');
  const ta = document.getElementById(section + 'Editor');
  if(!hl || !ta) return;
  // Прокрутка бывает и без пересоздания подсветки: перетаскивание выделения,
  // Ctrl+End, появление/исчезновение полосы. Поэтому сначала обновляем размер
  // клиентской области слоя (полоса меняет clientHeight/clientWidth textarea),
  // иначе слой снова «упрётся» в свой максимум раньше textarea.
  hl.style.width = ta.clientWidth + 'px';
  hl.style.height = ta.clientHeight + 'px';
  // Затем переносим прокрутку: после выравнивания размеров максимумы у
  // textarea и слоя одинаковы, scrollTop/scrollLeft переносятся без обрезки
  // вплоть до самого низа. Transform нельзя: он двигает pre вместе с обрезкой.
  hl.scrollTop = ta.scrollTop;
  hl.scrollLeft = ta.scrollLeft;
  syncLineNumbers(section);
}

// ==================== Синхронизация подсветки при изменении размера ====================
// Размер редактора меняется и без ввода/прокрутки: панель «Результаты проверки»
// делит область кода пополам, окно браузера растягивают и т.д. В эти моменты
// событие scroll не возникает, а слой подсветки держит размер в px, снятый
// раньше: при открытии панели длинные строки «вылезают» поверх результатов
// (pre позиционирован и рисуется выше статичной панели), после закрытия —
// обрезаются по старой узкой ширине до первой прокрутки. ResizeObserver на
// textarea пересинхронизирует слой при любом изменении размера редактора.
const editorResizeSync = new Map();

function ensureHlResizeSync(section){
  const ta = document.getElementById(section + 'Editor');
  if(!ta || typeof ResizeObserver === 'undefined') return;
  const prev = editorResizeSync.get(section);
  if(prev){
    if(prev.ta === ta) return;
    prev.ro.disconnect();
  }
  // Синхронизация та же, что при прокрутке: размеры клиентской области
  // textarea плюс перенос scrollTop/scrollLeft в слой подсветки.
  const ro = new ResizeObserver(() => onEditorScroll(section));
  ro.observe(ta);
  editorResizeSync.set(section, {ta, ro});
}

// ==================== Номера строк сценария (полоса слева) ====================
function renderLineNumbers(section){
  const gutter = document.getElementById(section + 'Lines');
  const ta = document.getElementById(section + 'Editor');
  if(!gutter || !ta) return;
  // Правило счёта совпадает с textarea: завершающий '\n' файла даёт реальную
  // пустую строку (на ней стоит курсор), поэтому split('\n').length — верное
  // число строк; номер этой пустой строки валиден. Слой подсветки получает
  // компенсирующий '\n' в updateHighlight — высоты всех слоёв совпадают.
  const count = ta.value.split('\n').length;
  const nums = [];
  for(let i = 1; i <= count; i++) nums.push(i);
  gutter.innerHTML = nums.map(n => '<span class="ln">' + n + '</span>').join('');
  syncLineNumbers(section);
}

function syncLineNumbers(section){
  const gutter = document.getElementById(section + 'Lines');
  const ta = document.getElementById(section + 'Editor');
  if(!gutter || !ta) return;
  // Слой номеров сдвигается вместе с прокруткой textarea (translateY).
  // Вертикальную обрезку выполняет родитель .devmgr-code (overflow:hidden),
  // поэтому «окно» номеров не уезжает вместе со слоем и внизу всё сходится.
  gutter.style.transform = 'translateY(' + (-(ta.scrollTop || 0)) + 'px)';
}

function showLineNumbers(section){
  const gutter = document.getElementById(section + 'Lines');
  if(!gutter) return;
  renderLineNumbers(section);
  gutter.style.display = 'block';
  // Сдвигаем текст редактора вправо, чтобы номера не перекрывали код
  const wrap = gutter.closest('.devmgr-code');
  if(wrap) wrap.classList.add('lines-on');
}

function hideLineNumbers(section){
  const gutter = document.getElementById(section + 'Lines');
  if(!gutter) return;
  gutter.style.display = 'none';
  const wrap = gutter.closest('.devmgr-code');
  if(wrap) wrap.classList.remove('lines-on');
}

// Файлы, которые прошивка принимает обратно по WebSocket (WRITE_HEADERS в
// utils/ws_client.py): только они и только в разделе RAM могут быть записаны
// на устройство; FS-файлы записываются только локально.
const DEVICE_WRITABLE_FILES = ['config.json', 'scenario.txt', 'settings.json', 'layout.json', 'devlist.json'];

// Возвращает true, если файл сохранён локально (запись в устройство — по
// возможности; её ошибка не делает сохранение неудачным). Результат нужен
// модалке «несохранённых изменений»: переход разрешён только после сохранения.
async function saveFile(section){
  // Секция проекта: сохраняем в data_svelte проекта
  if(section === 'pfs') return saveProjectFile();
  if(!activeDevice) return false;
  const ed = deviceEditors[section];
  if(!ed.path || ed.binary) return false;
  const content = document.getElementById(section + 'Editor').value;
  // 1) Локально сохраняем всегда — данные не теряются даже без устройства
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/file/${section}`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({path: ed.path, content})
    });
    const d = await r.json();
    if(!d.success){ toast(d.error || 'Ошибка сохранения', 'error'); return false; }
  }catch(e){
    toast('Ошибка сохранения', 'error');
    return false;
  }
  ed.original = content;
  updateDirtyMark(section);
  // 2) На устройство пишем только поддерживаемые прошивкой RAM-файлы
  const name = ed.path.split('/').pop();
  if(section !== 'ram' || !DEVICE_WRITABLE_FILES.includes(name)){
    toast(`Сохранено локально: ${ed.path}`, 'success');
    return true;
  }
  if(!activeDevice.online){
    toast(`Сохранено локально, устройство не доступно: ${ed.path}`, 'warning');
    return true;
  }
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/write/ram`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({path: ed.path, content})
    });
    const d = await r.json();
    if(d.success) toast(`Сохранено локально и в устройство: ${ed.path}`, 'success');
    else toast(`Сохранено локально, ошибка записи в устройство: ${d.error || 'неизвестная ошибка'}`, 'error');
  }catch(e){
    toast(`Сохранено локально, ошибка записи в устройство: ${e.message || 'нет связи с сервером'}`, 'error');
  }
  return true;
}

// [DEPRECATED] Ранее кнопка RAM «💾 Сохранить» вызывала pushFile — запись
// только на устройство (локальная копия обновлялась как побочный эффект, а при
// недоступном устройстве сохранение падало целиком). Теперь кнопка вызывает
// saveFile('ram'): локально всегда, на устройство — если оно в сети.
async function pushFile(section){
  if(section !== 'ram' || !activeDevice) return;
  const ed = deviceEditors[section];
  if(!ed.path || ed.binary) return;
  const content = document.getElementById(section + 'Editor').value;
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/write/ram`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({path: ed.path, content})
    });
    const d = await r.json();
    if(d.success){ ed.original = content; toast(`Отправлено на устройство: ${ed.path}`, 'success'); }
    else toast(d.error || 'Ошибка записи на устройство', 'error');
  }catch(e){
    toast('Ошибка записи на устройство', 'error');
  }
}
