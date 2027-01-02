

// ==================== Projects ====================
async function loadProjects(){
  const r = await fetch('/api/projects');
  const d = await r.json();
  if(!d.success) return;
  projectAbout = d.about || {};
  renderTree(d.tree);
}

function renderTree(tree){
  const el = document.getElementById('projectTree');
  if(!tree || Object.keys(tree).length === 0){
    el.innerHTML = '<div class="empty-state" style="padding:20px"><p>Нет проектов.<br>Создайте категорию и проект.</p></div>';
    return;
  }
  let html = '';
  for(const [cat, projs] of Object.entries(tree)){
    html += `<div class="tree-category">
      <div class="tree-cat-header" onclick="toggleCat('${esc(cat)}', this)">
        📁 ${esc(cat)}
        <div class="cat-actions">
          <button class="btn-sm" title="Создать проект в этой категории" onclick="event.stopPropagation();showCreateProject('${esc(cat)}')">+</button>
          <button class="btn-sm" title="Переименовать категорию" onclick="event.stopPropagation();showRenameCategory('${esc(cat)}')">✎</button>
          <button class="btn-sm btn-danger" title="Удалить категорию со всеми проектами" onclick="event.stopPropagation();deleteCategory('${esc(cat)}')">✕</button>
        </div>
      </div>
      <div class="tree-projects"${collapsedCats.has(cat)?' style="display:none"':''}>`;
    for(const p of projs){
      const active = currentProject && currentProject.category===cat && currentProject.name===p;
      const desc = projectAbout[cat+'/'+p] || '';
      html += `<div class="tree-project ${active?'active':''}" onclick="openProject('${esc(cat)}','${esc(p)}')" title="${esc(desc)}">
        🛠️ ${esc(p)}
        <div class="proj-actions">
          <button class="btn-sm" title="Переименовать" onclick="event.stopPropagation();showRename('${esc(cat)}','${esc(p)}')">✎</button>
          <button class="btn-sm" title="Копировать" onclick="event.stopPropagation();showCopy('${esc(cat)}','${esc(p)}')">⧉</button>
          <button class="btn-sm" title="Перенести в другую категорию" onclick="event.stopPropagation();showMove('${esc(cat)}','${esc(p)}')">➔</button>
          <button class="btn-sm btn-danger" title="Удалить" onclick="event.stopPropagation();deleteProject('${esc(cat)}','${esc(p)}')">✕</button>
        </div>
      </div>`;
    }
    html += '</div></div>';
  }
  el.innerHTML = html;
  updatePlatformioActive();
}

// Сворачивание/разворачивание категории с сохранением состояния при перерисовке
function toggleCat(cat, el){
  const body = el.nextElementSibling;
  if(!body) return;
  if(collapsedCats.has(cat)){
    collapsedCats.delete(cat);
    body.style.display = 'block';
  } else {
    collapsedCats.add(cat);
    body.style.display = 'none';
  }
}

// Обновление подсветки проекта PlatformIO
function updatePlatformioActive(){
  const el = document.getElementById('platformioEntry');
  if(!el) return;
  el.classList.toggle('active', !!(currentProject && currentProject.name === 'PlatformIO'));
}

async function openProject(cat, name, skipConfirm, restore){
  // Смена проекта закрывает редакторы устройства и проекта — при правках модалка.
  // skipConfirm: вызов после собственной проверки exitDevice (без двойного вопроса).
  // restore: восстановление последнего проекта при загрузке — не меняет историю.
  if(!skipConfirm && !await confirmLeaveEditors()) return;
  // Проект PlatformIO открывается через специальный endpoint
  let url, body;
  if(name === 'PlatformIO'){
    url = '/api/platformio/open';
  } else {
    url = `/api/projects/${encodeURIComponent(cat)}/${encodeURIComponent(name)}/open`;
  }
  body = restore ? JSON.stringify({restore: true}) : undefined;
  const r = await fetch(url, {
    method:'POST',
    headers: restore ? {'Content-Type':'application/json'} : undefined,
    body
  });
  const d = await r.json();
  if(!d.success){ toast(d.error||'Ошибка', 'error'); return; }
  // Единое выделение: снимаем активность с устройств и закрываем менеджер устройства.
  // Обязательно сбрасываем activeDevice, иначе при очередном multicast renderDevices()
  // снова повесит класс 'active' на последнее выбранное устройство, хотя активен проект.
  clearSidebarSelection();
  activeDevice = null;
  // Сброс состояния редактора FS прежнего проекта: без него остаётся путь из
  // старого проекта (испортил бы «⤵ Получить этот файл») и ложная «грязь»
  deviceEditors.pfs = {path:null, original:''};
  configData = d.config;
  currentProject = {category: cat, name: name};
  const isPio = (name === 'PlatformIO');
  const displayName = isPio ? 'PlatformIO' : `${cat} / ${name}`;
  document.getElementById('topProjectName').textContent = displayName;
  // Восстанавливаем верхний тулбар (мог быть скрыт менеджером устройства)
  const tb = document.querySelector('.topbar');
  if(tb) tb.style.display = '';
  document.getElementById('platformSelectWrap').style.display = 'flex';
  document.getElementById('gaugeBar').style.display = 'flex';
  document.getElementById('gaugeBarRam').style.display = 'flex';
  document.getElementById('gaugeBarFs').style.display = 'flex';
  await loadPlatforms();
  await loadCompatibility();
  renderContent(d.about || '');
  loadProjectFsTree();
  updateGauge();
  refreshUploadButtons(); // включаем/затеняем 🚀 в зависимости от наличия прошивки
  loadProjects(); // обновить дерево (active)
  // Обновляем состояние кнопок копирования из устройства
  updateCopyFromDeviceButton();
}

// ==================== Platforms ====================
async function loadPlatforms(){
  const r = await fetch('/api/platforms');
  const d = await r.json();
  const sel = document.getElementById('platformSelect');
  sel.innerHTML = '';
  if(d.success && d.platforms){
    // Запоминаем текущую версию прошивки из Const.h для топбара
    renderBaselineSize._fwVersion = d.firmware_version || '';
    d.platforms.forEach(p=>{
      const o = document.createElement('option');
      o.value = p.name; o.textContent = p.name;
      o.dataset.baseline = p.baseline_flash || 0;
      o.dataset.baselineVersion = p.baseline_version || '';
      sel.appendChild(o);
    });
  }
  // Установить текущую
  const de = configData?.projectProp?.platformio?.default_envs;
  if(de) sel.value = de;
  renderBaselineSize();
}

function renderBaselineSize(){
  const sel = document.getElementById('platformSelect');
  const el = document.getElementById('baselineSize');
  if(!el) return;
  // Текущая версия прошивки (FIRMWARE_VERSION из Const.h) — слева от «Платформа:»
  const ver = (renderBaselineSize._fwVersion || '').trim();
  const hasVer = !!(ver && ver !== 'unknown');
  const fwEl = document.getElementById('fwVersion');
  if(fwEl){
    if(hasVer){
      fwEl.style.display = 'inline';
      fwEl.textContent = '[ver: ' + ver + ']';
    } else {
      fwEl.style.display = 'none';
      fwEl.textContent = '';
    }
  }
  const opt = sel.selectedOptions[0];
  const b = opt ? parseInt(opt.dataset.baseline||0, 10) : 0;
  if(b > 0){
    el.style.display = 'inline';
    // Версия прошивки последнего замера платформы — в скобках после размера
    const bVer = (opt ? (opt.dataset.baselineVersion || '') : '').trim();
    const hasBVer = !!(bVer && bVer !== 'unknown');
    el.textContent = 'Базовый размер ' + formatBytes(b) +
      (hasBVer ? ' ([ver: ' + bVer + '])' : '');
    // Текущая версия прошивки не совпадает с версией базового замера —
    // выделяем размер красным, чтобы было видно, что база устарела.
    const mismatch = hasVer && hasBVer && ver !== bVer;
    el.style.color = mismatch ? 'var(--danger)' : '';
    el.title = mismatch
      ? `Базовый размер замерен на версии ${bVer}, текущая прошивка ${ver} — данные могли устареть`
      : '';
  } else {
    el.style.display = 'none';
  }
}

async function changePlatform(){
  const plat = document.getElementById('platformSelect').value;
  const r = await fetch('/api/platform/change', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({platform:plat})});
  const d = await r.json();
  if(d.success){
    // Перечитываем конфиг с сервера — backend сам снял галочки с несовместимых модулей
    configData = await (await fetch('/api/config')).json();
    await loadCompatibility();
    renderModules();
    updateGauge();
    renderBaselineSize();
    if(d.disabled_count > 0) toast(`Отключено модулей: ${d.disabled_count}`, 'warning');
  }
}

// ==================== Compatibility ====================
async function loadCompatibility(){
  const r = await fetch('/api/modules/compatibility');
  const d = await r.json();
  if(d.success) moduleCompat = d.compatibility || {};
}

// ==================== Content rendering ====================
function renderContent(about){
  const el = document.getElementById('content');
  // Для проекта PlatformIO поле описания скрыто
  const isPio = !!(currentProject && currentProject.name === 'PlatformIO');
  const aboutSection = isPio ? '' : `
    <div class="content-section">
      <h2>📝 Описание проекта</h2>
      <textarea id="aboutText" style="width:100%;min-height:80px" placeholder="Описание проекта..." oninput="debounceSaveAbout()">${esc(about||'')}</textarea>
    </div>`;
  el.innerHTML = `
    <div class="content-section">
      <div class="section-header">
        <h2>⚙️ Настройки устройства</h2>
        <div class="section-tools">
          <button class="btn-sm" title="Скопировать все значения из устройства" id="btnCopyFromDevice" onclick="showCopyFromDeviceModal('','Настройки')" disabled>⤵ Из устройства</button>
          <button class="btn-sm" title="Скопировать все значения (кроме name и apssid) из другого проекта" onclick="showCopyValuesModal('','Настройки')">⤵ Из другого проекта</button>
        </div>
      </div>
      <div id="settingsContainer"></div>
    </div>
    <div class="content-section" id="modulesSection">
      <div class="section-header">
        <h2> 💠 Модули</h2>
        <div class="section-tools">
          <button class="btn-sm" title="Замер размера модулей для этой платформы" onclick="showMeasureScope()">⚖️ Замер размера</button>
          <button class="btn-sm" title="Скопировать состав модулей из устройства" id="btnCopyModulesFromDevice" onclick="showCopyModulesFromDevice()" disabled>⤵ Из устройства</button>
          <button class="btn-sm" title="Скопировать состав модулей из другого проекта" onclick="showCopyModules()">⤵ Из другого проекта</button>
        </div>
      </div>
      <div class="module-list" id="moduleList"></div>
    </div>
  ` + aboutSection + `
    <div class="content-section" id="projectFsSection">
      <h2>🗂️ Файловая система FS</h2>
      <!-- Высота фиксирована (не min-height): длинные результаты «Результаты проверки»
           не должны увеличивать секцию по вертикали — тело проверки скроллится -->
      <div class="devmgr-panel" style="height:420px">
        <div class="devmgr-panel-head">
          <span class="devmgr-panel-title">Файлы из файловой системы</span>
          <button class="btn-sm" id="pfsFetchOneBtn" onclick="showProjectFetchModal(1)" title="Получить выбранный файл из устройства (RAM/FS)">⤵ Получить этот файл</button>
          <button class="btn-sm" id="pfsFetchAllBtn" onclick="showProjectFetchModal(0)" title="Получить файлы из устройства (RAM/FS)">⤵ Получить файлы</button>
        </div>
        <div class="devmgr-panel-body">
          <div class="devmgr-tree" id="pfsTree" onclick="onTreeClick(event)"><div class="empty-state" style="padding:12px">Раздел FS пуст</div></div>
          <div class="devmgr-editor">
            <div class="devmgr-editor-head">
              <div class="file-title">
                <span class="file-name" id="pfsFileName">— не выбран файл —</span>
                <span class="file-size" id="pfsFileSize"></span>
              </div>
              <button class="btn-sm" id="pfsCheckBtn" style="display:none" onclick="checkScenarioLoops('pfs')" title="Проверка: зацикливание, скобки, if/then/else, переменные">🔍 Проверка</button>
              <button class="btn-sm" id="pfsSaveBtn" onclick="saveFile('pfs')" disabled title="Сохранить файл локально в проект">💾 Сохранить</button>
            </div>
            <div class="devmgr-code">
              <div class="devmgr-lines" id="pfsLines"></div>
              <div class="devmgr-code-editor" id="pfsCodeEditor">
                <pre class="devmgr-hl" id="pfsHl"></pre>
                <textarea id="pfsEditor" class="devmgr-textarea" spellcheck="false" wrap="off" oninput="onEditorInput('pfs')" onscroll="onEditorScroll('pfs')" onclick="onEditorCaret('pfs')" onkeyup="onEditorCaret('pfs')" onselect="onEditorCaret('pfs')" placeholder="Выберите файл"></textarea>
              </div>
              <div class="devmgr-check" id="pfsCheck">
                <div class="devmgr-check-head">
                  <span class="devmgr-check-title">Результаты проверки</span>
                  <button class="devmgr-check-close" title="Закрыть" onclick="closeCheck('pfs')">✕</button>
                </div>
                <div class="devmgr-check-body" id="pfsCheckBody"></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  renderSettings();
  renderModules();
  // Обновляем состояние кнопок копирования из устройства (появились в DOM)
  updateCopyFromDeviceButton();
}

// ==================== Settings ====================
const SETTING_GROUPS = [
  { title:'Устройство', fields:[['name','Имя устройства','text'],['wg','WG группа','text']] },
  { title:'Точка доступа (AP)', fields:[['apssid','AP SSID','text'],['appass','AP пароль','password']] },
  { title:'Router (Wi-Fi клиент)', fields:[['routerssid','Router SSID','text'],['routerpass','Router пароль','password']] },
  { title:'Время', fields:[['timezone','Часовой пояс','number'],['ntp','NTP сервер','text']] },
  { title:'Web-интерфейс', fields:[['weblogin','Web логин','text'],['webpass','Web пароль','password']] },
  { title:'MQTT', fields:[['mqttServer','MQTT сервер','text'],['mqttPort','MQTT порт','number'],['mqttPrefix','MQTT префикс','text'],['mqttUser','MQTT пользователь','text'],['mqttPass','MQTT пароль','password'],['mqttin','MQTT in (0/1)','number']] },
  { title:'Сервер', fields:[['serverip','Сервер (IP/URL)','text'],['serverlocal','Локальный сервер','text']] },
  { title:'I2C', fields:[['pinSCL','SCL пин','number'],['pinSDA','SDA пин','number'],['i2cFreq','I2C частота','number']] },
  { title:'Прочее', fields:[['log','Логирование (0/1)','number']] }
];

function renderSettings(){
  const container = document.getElementById('settingsContainer');
  if(!container) return;
  const s = configData?.iotmSettings || {};
  // Ключи, уже покрытые явно заданными группами
  const coveredKeys = new Set();
  for(const g of SETTING_GROUPS) for(const [k] of g.fields) coveredKeys.add(k);
  // Все оставшиеся поля iotmSettings выводим в раздел «Прочее»
  const remaining = Object.keys(s).filter(k => !coveredKeys.has(k));
  let html = '';
  for(const group of SETTING_GROUPS){
    // Показываем только поля, которые есть в конфиге (name — всегда)
    let fields = group.fields;
    if(group.title === 'Прочее' && remaining.length){
      fields = group.fields.concat(remaining.map(k => { const v = s[k]; return [k, k, typeof v === 'number' || typeof v === 'boolean' ? 'number' : 'text']; }));
    }
    const present = fields.filter(([key])=> s.hasOwnProperty(key) || key === 'name');
    if(present.length === 0) continue;
    const keys = present.map(([k])=>k);
    html += `<div class="group-separator">
      <span class="group-title">${group.title}</span>
      <button class="btn-sm" title="Скопировать значения группы «${group.title}» из другого проекта" onclick="showCopyValuesModal('${keys.join(',')}','${group.title}')">⤵ Из другого проекта</button>
    </div>`;
    html += `<div class="form-grid">`;
    for(const [key, label, type] of present){
      const val = s[key] !== undefined ? s[key] : '';
      // Boolean → числовое представление для input type="number"
      const displayVal = (type === 'number' && typeof val === 'boolean') ? (val ? 1 : 0) : val;
      html += `<div class="form-row">
        <label>${label} <small style="color:var(--muted)">(${key})</small></label>`;
      if(type === 'password'){
        html += `<div class="pw-wrap">
          <input type="password" id="set_${key}" value="${esc(String(val))}" onchange="saveSetting('${key}', this.value)">
          <button type="button" class="pw-toggle" id="btn_set_${key}" title="Показать/скрыть пароль" onclick="togglePass('set_${key}')">🔓</button>
        </div>`;
      } else {
        html += `<input type="${type}" id="set_${key}" value="${esc(String(displayVal))}" onchange="saveSetting('${key}', this.value)" oninput="validateField('${key}', this)">`;
      }
      html += `<div class="form-hint" id="hint_${key}"></div></div>`;
    }
    html += '</div>';
  }
  container.innerHTML = html;
  // Валидация при рендере
  const nameEl = document.getElementById('set_name');
  if(nameEl) validateField('name', nameEl);
  const apssidEl = document.getElementById('set_apssid');
  if(apssidEl) validateField('apssid', apssidEl);
}

function togglePass(id){
  const inp = document.getElementById(id);
  const btn = document.getElementById('btn_' + id);
  if(!inp) return;
  if(inp.type === 'password'){ inp.type='text'; btn.textContent='🔒'; }
  else { inp.type='password'; btn.textContent='🔓'; }
}

async function saveSetting(key, value){
  // Преобразуем числа по фактическому типу значения в конфиге
  const current = configData?.iotmSettings?.[key];
  if(typeof current === 'number') value = parseInt(value) || 0;
  const settings = {}; settings[key] = value;
  await fetch('/api/config/settings', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings)});
  if(configData.iotmSettings) configData.iotmSettings[key] = value; else configData.iotmSettings = {[key]:value};
}

// ==================== About autosave ====================
let aboutTimer = null;
function debounceSaveAbout(){
  clearTimeout(aboutTimer);
  aboutTimer = setTimeout(async () => {
    const ta = document.getElementById('aboutText');
    if(!ta || !currentProject) return;
    await fetch('/api/config/about', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:ta.value})});
  }, 800);
}

// ==================== Файловая система FS проекта ====================

// Каталог FS проекта: <проект>/data_svelte. Показывается в разделе «Файловая система FS».
function loadProjectFsTree(){
  const el = document.getElementById('pfsTree');
  if(!el || !currentProject) return Promise.resolve();
  return fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/tree/fs`)
    .then(r => r.json())
    .then(d => {
      if(!d.success){
        el.innerHTML = `<div class="empty-state" style="padding:12px">${esc(d.error || 'Ошибка')}</div>`;
        return;
      }
      const files = d.files || [];
      // Бинарные файлы (*.gz, favicon.ico) видны в дереве, но в редактор не открываются
      if(!files.length){
        el.innerHTML = '<div class="empty-state" style="padding:12px">Раздел FS пуст</div>';
        return;
      }
      el.innerHTML = files.map(f =>
        `<div class="devmgr-tree-item" data-section="pfs" data-path="${esc(f)}">
           <span class="devmgr-tree-name">${esc(f)}</span>
         </div>`
      ).join('');
      // Восстанавливаем выбор файла FS (в рамках сессии) при возврате на проект.
      // Правки в редакторе не затираем: «грязный» файл пропускаем.
      const key = fsRememberKey();
      const remembered = key ? rememberedFsFile.get(key) : null;
      if(remembered && files.includes(remembered) && !isEditorDirty('pfs')){
        const item = Array.from(el.querySelectorAll('.devmgr-tree-item')).find(i => i.dataset.path === remembered);
        if(item){ item.classList.add('active'); selectProjectFile(remembered); }
      }
    })
    .catch(() => {
      el.innerHTML = '<div class="empty-state" style="padding:12px">Ошибка загрузки</div>';
    });
}

async function selectProjectFile(path){
  if(!currentProject) return;
  const treeEl = document.getElementById('pfsTree');
  if(treeEl) treeEl.querySelectorAll('.devmgr-tree-item').forEach(i => i.classList.remove('active'));
  if(treeEl){
    const item = Array.from(treeEl.querySelectorAll('.devmgr-tree-item')).find(i => i.dataset.path === path);
    if(item) item.classList.add('active');
  }
  try{
    // Бинарный файл (*.gz, favicon.ico): имя и размер показываем, содержимое не открываем
    if(isBinaryFsPath(path)){
      const r = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/fs?path=${encodeURIComponent(path)}&meta=1`);
      const d = await r.json();
      if(!d.success){ toast(d.error || 'Ошибка', 'error'); return; }
      showBinaryFileInfo('pfs', path, d.size);
      return;
    }
    const r = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/fs?path=${encodeURIComponent(path)}`);
    const d = await r.json();
    if(!d.success){ toast(d.error || 'Ошибка', 'error'); return; }
    // Любой .json — форматируем с переносами строк, даже если файл однострочный
    if(/\.json$/i.test(path)){
      try{ d.content = JSON.stringify(JSON.parse(d.content), null, 2); }catch(_e){}
    }
    if(!deviceEditors.pfs) deviceEditors.pfs = {path:null, original:''};
    deviceEditors.pfs = {path, original: d.content};
    const checkPanel = document.getElementById('pfsCheck');
    if(checkPanel){
      // Панель «Проверка» закрывается при переходе на другой файл; для scenario.txt
      // ниже она будет автоматически открыта заново (maybeAutoShowCheck).
      checkPanel.classList.remove('active');
      hideLineNumbers('pfs');
    }
    document.getElementById('pfsFileName').textContent = path;
    const sizeEl = document.getElementById('pfsFileSize');
    if(sizeEl) sizeEl.textContent = (typeof d.size === 'number') ? d.size + ' байт' : '';
    const pfsEd = document.getElementById('pfsEditor');
    if(pfsEd){ pfsEd.disabled = false; pfsEd.placeholder = 'Выберите файл'; pfsEd.value = d.content; }
    const isScenario = /scenario\.txt$/i.test(path);
    const checkBtn = document.getElementById('pfsCheckBtn');
    if(checkBtn) checkBtn.style.display = isScenario ? '' : 'none';
    const saveBtn = document.getElementById('pfsSaveBtn');
    if(saveBtn) saveBtn.disabled = false;
    updateHighlight('pfs');
    // Новый файл загружен — состояние «грязного» редактора сбрасываем
    updateDirtyMark('pfs');
    // Запоминаем выбор файла FS проекта (в рамках сессии) — для авто-восстановления при возврате
    rememberFsFile(fsRememberKey(), path);
    // Панель «Результаты проверки» для scenario.txt отображается всегда (пока не закрыли ✕)
    maybeAutoShowCheck('pfs', path);
  }catch(e){
    toast('Ошибка чтения файла', 'error');
  }
}

// Возвращает true, если файл сохранён локально (см. комментарий у saveFile)
async function saveProjectFile(){
  if(!currentProject) return false;
  const ed = deviceEditors.pfs;
  if(!ed || !ed.path || ed.binary) return false;
  const content = document.getElementById('pfsEditor').value;
  try{
    const r = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/fs`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({path: ed.path, content})
    });
    const d = await r.json();
    if(d.success){ ed.original = content; updateDirtyMark('pfs'); toast(`Сохранено локально: ${ed.path}`, 'success'); }
    else toast(d.error || 'Ошибка сохранения', 'error');
    return !!d.success;
  }catch(e){
    toast('Ошибка сохранения', 'error');
    return false;
  }
}

// ==================== Получение файлов из устройства (проект) ====================

// Модалка выбора источника для кнопок «⤵ Получить этот файл» / «⤵ Получить файлы»
// панели FS проекта. single=1 — один выбранный файл, single=0 — весь раздел.
// Пункты меню (устройство/RAM|FS — сохранённые, устройство/RAM|FS — с устройства)
// показываются только если источник доступен: нет сохранённого файла(ов) или нет
// устройств (никаких) — пункт не отображается; «RAM — с устройства» — только для
// файлов, которые прошивка отдаёт по WS (ram_live), «FS — с устройства» — для любых.
async function showProjectFetchModal(single){
  if(!currentProject) return;
  const selPath = single ? (deviceEditors.pfs && deviceEditors.pfs.path) : '';
  if(single && !selPath){ toast('Сначала выберите файл в дереве FS', 'warning'); return; }
  const qp = single
    ? `?path=${encodeURIComponent(selPath)}&mode=file`
    : '?mode=all';
  let d;
  try{
    const r = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/sources${qp}`);
    d = await r.json();
  }catch(e){
    toast('Ошибка связи с сервером', 'error');
    return;
  }
  if(!d.success){ toast(d.error || 'Ошибка', 'error'); return; }
  const opts = [];
  for(const s of d.sources || []){
    const label = s.ip ? `${s.name} (${s.ip})` : s.name;
    if(s.ram_saved) opts.push({v: s.key + '|ram|0', l: `${label} / RAM — сохранённые`});
    if(s.fs_saved) opts.push({v: s.key + '|fs|0', l: `${label} / FS — сохранённые`});
    if(s.ram_live) opts.push({v: s.key + '|ram|1', l: `${label} / RAM — с устройства`});
    if(s.fs_live) opts.push({v: s.key + '|fs|1', l: `${label} / FS — с устройства`});
  }
  if(!opts.length){ toast('Нет доступных источников: нет устройств или сохранённых файлов', 'info'); return; }
  const options = opts.map(o => `<option value="${esc(o.v)}">${esc(o.l)}</option>`).join('');
  showModal(`<h3>⤵ ${single ? 'Получить этот файл' : 'Получить файлы'}</h3>
    ${single ? `<p style="font-size:12px;color:var(--muted);margin-bottom:10px">Файл: <b>${esc(selPath)}</b></p>` : ''}
    <div class="form-row"><label>Источник:</label><select id="pfsFetchSrc">${options}</select></div>
    <div class="modal-actions"><button title="Закрыть без получения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Получить из выбранного источника в проект" onclick="doProjectFetchFromDevice(${single ? 1 : 0})">Получить</button></div>`);
}

async function doProjectFetchFromDevice(single){
  const sel = document.getElementById('pfsFetchSrc');
  if(!sel) return;
  const [deviceKey, section, live] = sel.value.split('|');
  if(!deviceKey){ toast('Выберите источник', 'warning'); return; }
  if(live === '1'){
    // Источник «с устройства»: статус «в сети» мог устареть — пингуем,
    // при неудаче сообщение вместо сырой ошибки WS после таймаута
    const opt = sel.options[sel.selectedIndex];
    const lbl = opt ? opt.textContent : deviceKey;
    if(!await pingDevice(deviceKey)){
      toast(`Устройство «${lbl}» не в сети (ping не отвечает)`, 'warning');
      return;
    }
  }
  const path = single ? (deviceEditors.pfs && deviceEditors.pfs.path) : '';
  if(single && !path){ toast('Сначала выберите файл в дереве FS', 'warning'); return; }
  try{
    const r = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/from-device`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({device_key: deviceKey, section, live: live === '1', all: !single, path})
    });
    const d = await r.json();
    if(!d.success){ toast(d.error || 'Ошибка получения', 'error'); return; }
    closeModal();
    const n = (d.saved || []).length;
    toast(n ? `Получено в проект файлов: ${n}` : 'Получено в проект', 'success');
    await loadProjectFsTree();
    if(single && path) selectProjectFile(path);
  }catch(e){
    toast('Ошибка связи с сервером', 'error');
  }
}

async function validateField(key, input){
  const hint = document.getElementById('hint_' + key);
  if(!hint) return;
  if(key === 'name'){
    const val = input.value.trim();
    if(!val){ hint.textContent='Имя обязательно'; hint.className='form-hint'; input.classList.add('invalid'); return; }
    if(val.length > 64){ hint.textContent='Максимум 64 символа'; hint.className='form-hint'; input.classList.add('invalid'); return; }
    if(val.includes(' ')){ hint.textContent='Без пробелов'; hint.className='form-hint'; input.classList.add('invalid'); return; }
    const r = await fetch(`/api/validate/name?value=${encodeURIComponent(val)}&project=${currentProject?currentProject.category+'/'+currentProject.name:''}`);
    const d = await r.json();
    if(d.valid){ hint.textContent='✓ Уникально'; hint.className='form-hint ok'; input.classList.remove('invalid'); input.removeAttribute('title'); }
    else{ hint.textContent=d.message; hint.className='form-hint'; input.classList.add('invalid'); input.title=d.message; }
  }
  if(key === 'apssid' && input.value.trim()){
    const r = await fetch(`/api/validate/apssid?value=${encodeURIComponent(input.value.trim())}&project=${currentProject?currentProject.category+'/'+currentProject.name:''}`);
    const d = await r.json();
    if(d.valid){ hint.textContent='✓ Уникально'; hint.className='form-hint ok'; input.classList.remove('invalid'); input.removeAttribute('title'); }
    else{ hint.textContent=d.message; hint.className='form-hint'; input.classList.add('invalid'); input.title=d.message; }
  }
}

// ==================== Modules ====================
let moduleCollapsed = {}; // {section: true/false}

function renderModules(){
  const el = document.getElementById('moduleList');
  if(!el || !configData?.modules) return;
  let html = '';
  for(const [section, mods] of Object.entries(configData.modules)){
    if(!Array.isArray(mods) || mods.length === 0) continue;
    const collapsed = moduleCollapsed[section] !== false; // по умолчанию свёрнуты
    const icon = collapsed ? '▶' : '▼';
    html += `<div class="module-section">
      <h3 onclick="toggleModuleGroup('${esc(section)}')">
        <span class="collapse-icon">${icon}</span>
        <input type="checkbox" class="group-check" id="modgroup_${esc(section)}" title="Все / Ни одного / Вернуть как было" onclick="event.stopPropagation();cycleModuleGroup('${esc(section)}')">
        ${esc(section)} <span class="count">(${mods.filter(m=>m.active).length}/${mods.length})</span>
      </h3>
      <div class="module-items ${collapsed?'collapsed':''}" id="moditems_${esc(section)}">`;
    for(const m of mods){
      const name = (m.path||'').split('/').pop();
      const comp = moduleCompat[m.path] || {compatible:true, size:0, sizeState:'ok'};
      const disabled = comp.compatible ? '' : 'disabled';
      const checked = m.active ? 'checked' : '';
      // Статус размера модуля: подсветка строки и всплывающая подсказка
      const sizeState = comp.sizeState || 'ok';
      let rowCls = '', rowTip = '', sizeStr;
      if(sizeState === 'error_platform'){
        rowCls = ' size-error'; rowTip = 'Ошибка компиляции для этой платформы';
        sizeStr = `<span class="size-tag" style="color:var(--danger)">✗ - КБ</span>`;
      } else if(sizeState === 'error_all'){
        rowCls = ' size-error'; rowTip = 'Не компилируется для всех платформ';
        sizeStr = `<span class="size-tag" style="color:var(--danger)">✗ - КБ</span>`;
      } else if(sizeState === 'missing'){
        rowCls = ' size-warn'; rowTip = 'Размер не замерялся';
        sizeStr = `<span class="size-tag" style="color:var(--warn)">- КБ</span>`;
      } else {
        sizeStr = comp.size > 0 ? `<span class="size-tag">${formatBytes(comp.size)}</span>` : `<span class="size-tag">- КБ</span>`;
      }
      const compatTag = comp.compatible ? '' : ' <span class="size-tag" style="color:var(--danger)">не совместим</span>';
      html += `<div class="module-item ${disabled}${rowCls}"${rowTip ? ` title="${rowTip}"` : ''}>
        <input type="checkbox" id="mod_${name}" ${checked} ${comp.compatible?'':'disabled'} onchange="toggleModule('${esc(section)}','${esc(m.path||'')}',this.checked)">
        <label for="mod_${name}">${esc(name)}${compatTag}</label> ${sizeStr}
        <button onclick="showModuleInfo('${esc(m.path||'')}')" title="Подробная информация о модуле">ℹ️</button>
        <button onclick="measureModule('${esc(m.path||'')}')" title="Замер размера модуля">⚖️</button>
      </div>`;
    }
    html += '</div></div>';
  }
  el.innerHTML = html;
  // Инициализация состояний групповых чекбоксов
  for(const section of Object.keys(configData.modules)) refreshModuleGroup(section);
}

function toggleModuleGroup(section){
  const cur = moduleCollapsed[section] !== false; // текущее состояние
  moduleCollapsed[section] = !cur; // переключаем
  const items = document.getElementById('moditems_' + section);
  if(items){
    if(moduleCollapsed[section]) items.classList.add('collapsed');
    else items.classList.remove('collapsed');
  }
  // Обновляем иконку
  const h3 = items?.previousElementSibling?.querySelector('.collapse-icon');
  if(h3) h3.textContent = moduleCollapsed[section] ? '▶' : '▼';
  // При раскрытии прокручиваем страницу, чтобы секция «Модули» была вверху экрана
  if(!moduleCollapsed[section]) scrollModulesToTop();
}

function scrollModulesToTop(){
  const container = document.getElementById('content');
  const section = document.getElementById('modulesSection');
  if(!container || !section) return;
  const top = section.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
  container.scrollTo({top, behavior:'smooth'});
}

// Групповое управление чекбоксами модулей в секции «Модули».
// Цикл при клике на групповой чекбокс: 0=все → 1=ни одного → 2=вернуть как было.
let moduleGroupCycle = {}; // {section: {original:{path:active}, step:0..2}}

function cycleModuleGroup(section){
  const mods = configData?.modules?.[section];
  if(!Array.isArray(mods) || mods.length === 0) return;
  // Снапшот исходного состояния группы при первом клике
  if(!moduleGroupCycle[section]){
    const original = {};
    for(const m of mods) original[m.path] = !!m.active;
    moduleGroupCycle[section] = {original, step:0};
  }
  const st = moduleGroupCycle[section];
  const action = st.step; // 0=все, 1=ни одного, 2=вернуть
  st.step = (st.step + 1) % 3;

  for(const m of mods){
    const comp = moduleCompat[m.path] || {compatible:true};
    if(!comp.compatible) continue; // несовместимые модули не трогаем
    let target;
    if(action === 0) target = true;                 // отметить все
    else if(action === 1) target = false;           // снять все
    else target = st.original[m.path] ?? false;     // вернуть как было
    if(!!m.active !== target){
      m.active = target;
      const name = (m.path||'').split('/').pop();
      const cb = document.getElementById('mod_' + name);
      if(cb && !cb.disabled) cb.checked = target;
      toggleModule(section, m.path, target); // отправка на сервер (без await)
    }
  }
  refreshModuleGroup(section);
  updateGauge();
}

// Обновление индикатора группового чекбокса и счётчика активных модулей
function refreshModuleGroup(section){
  const cb = document.getElementById('modgroup_' + section);
  if(!cb) return;
  const mods = configData?.modules?.[section] || [];
  let active = 0, total = 0;
  for(const m of mods){
    const comp = moduleCompat[m.path] || {compatible:true};
    if(!comp.compatible) continue; // несовместимые не считаем
    total++;
    if(m.active) active++;
  }
  // Галочка только при полном выборе; частичный — просто закрашенный квадрат (без галочки)
  cb.checked = (total > 0 && active === total);
  cb.classList.toggle('partial', (active > 0 && active < total));
  cb.indeterminate = false;
  // Счётчик в заголовке группы
  const h3 = cb.closest('h3');
  const countEl = h3 ? h3.querySelector('.count') : null;
  if(countEl) countEl.textContent = `(${mods.filter(m=>m.active).length}/${mods.length})`;
}

async function toggleModule(section, path, active){
  const r = await fetch('/api/modules/toggle', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({section,path,active})});
  const d = await r.json();
  if(d.success){
    // Обновляем локально
    const mods = configData.modules[section] || [];
    const m = mods.find(x=>x.path===path);
    if(m) m.active = active;
    renderModules();
    updateGauge();
  }
}

// ==================== Gauge ====================
function lerpColor(c1, c2, t){
  const a = [parseInt(c1.slice(1,3),16), parseInt(c1.slice(3,5),16), parseInt(c1.slice(5,7),16)];
  const b = [parseInt(c2.slice(1,3),16), parseInt(c2.slice(3,5),16), parseInt(c2.slice(5,7),16)];
  return 'rgb(' + Math.round(a[0]+(b[0]-a[0])*t) + ',' + Math.round(a[1]+(b[1]-a[1])*t) + ',' + Math.round(a[2]+(b[2]-a[2])*t) + ')';
}
function setGauge(kind, pct, used, total){
  const suffix = kind === 'ram' ? 'Ram' : (kind === 'fs' ? 'Fs' : 'Flash');
  const fill = document.getElementById('gaugeFill' + suffix);
  const text = document.getElementById('gaugeText' + suffix);
  const detail = document.getElementById('gaugeDetail' + suffix);
  if(!fill) return;
  // Заливка физически не выходит за пределы дорожки, но % в тексте считаем честно (может быть >100)
  fill.style.width = Math.min(pct, 100) + '%';
  let color;
  if(kind === 'flash'){
    // Flash: градиент от зелёного к жёлтому пропорционально %, красный при >100%
    if(pct > 100) color = '#f44336';
    else color = lerpColor('#4caf50', '#ffeb3b', Math.min(pct / 100, 1));
  } else {
    color = '#4caf50';
    if(pct > 90) color = '#f44336';
    else if(pct > 70) color = '#ff9800';
  }
  fill.style.background = color;
  text.textContent = pct.toFixed(1) + '%';
  detail.textContent = `${formatBytes(used||0)} / ${formatBytes(total||0)}`;
}

async function updateGauge(){
  const r = await fetch('/api/size');
  const d = await r.json();
  if(!d) return;
  setGauge('flash', d.flash_pct || 0, d.flash_used, d.flash_total);
  setGauge('ram', d.ram_pct || 0, d.ram_used, d.ram_total);
  setGauge('fs', d.fs_pct || 0, d.fs_used, d.fs_total);
}

function formatBytes(b){
  if(b >= 1048576) return (b/1048576).toFixed(1)+' МБ';
  if(b >= 1024) return (b/1024).toFixed(1)+' КБ';
  return b+' б';
}

function pickMeasure(scope){
  closeGenericModal();
  startMeasure(scope, '');
}

// Количество модулей, которые будут обработаны для каждой области замера:
//   all     — все совместимые с текущей платформой модули;
//   profile — активные модули профиля;
//   without — модули без числового размера (нет записи или ошибка сборки).
function measureScopeCounts(){
  const counts = {all:0, profile:0, without:0};
  for(const mods of Object.values(configData?.modules || {})){
    if(!Array.isArray(mods)) continue;
    for(const m of mods){
      const comp = moduleCompat[m.path];
      if(comp && comp.compatible === false) continue;
      counts.all++;
      if(m.active) counts.profile++;
      const sizeState = comp && comp.sizeState
        ? comp.sizeState
        : (comp && comp.size > 0 ? 'ok' : 'missing');
      if(sizeState !== 'ok') counts.without++;
    }
  }
  return counts;
}

function showMeasureScope(){
  const platSel = document.getElementById('platformSelect');
  const counts = measureScopeCounts();
  const modes = [
    {scope:'all', label:`Все модули (${counts.all})`, desc:'Измерить все модули для текущей платформы'},
    {scope:'profile', label:`Модули профиля (${counts.profile})`, desc:'Только активные модули из профиля'},
    {scope:'without', label:`Без размера (${counts.without})`, desc:'Модули без информации о размере'}
  ];
  document.getElementById('modalContent').innerHTML = `
    <h3>⚖️ Замер размера</h3>
    <p style="color:var(--muted);font-size:12px;margin-bottom:12px">Платформа: ${platSel ? esc(platSel.value) : ''}</p>
    <div class="measure-scope-list">
      ${modes.map(m=>`<button class="btn-sm" onclick="pickMeasure('${m.scope}')">${m.label}<span class="ms-desc">${m.desc}</span></button>`).join('')}
    </div>
    <div class="modal-actions"><button onclick="closeGenericModal()">Отмена</button></div>`;
  document.getElementById('modalOverlay').classList.add('active');
}

function measureModule(path){
  startMeasure('module', path, 'Модуль: ' + path.split('/').pop());
}

// Возврат в родительскую модалку после «+» у селекта (см. devCopyPlusCategory,
// copyPlusCategory и др.): {kind:'category'|'project', then} — действие, выполняемое
// после успешного создания; then получает имя созданной категории или (категория, имя проекта)
let _modalPlusReturn = null;

function showCreateCategory(){
  showModal(`<h3>Новая категория</h3>
    <div class="form-row"><label>Имя категории:</label><input type="text" id="catName"></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Создать новую категорию" onclick="createCategory()">Создать</button></div>`);
  setTimeout(()=>document.getElementById('catName')?.focus(), 50);
}
async function createCategory(){
  const name = document.getElementById('catName').value.trim();
  if(!name) return;
  const r = await fetch('/api/projects/category', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  const d = await r.json();
  if(d.success){
    // Хук читаем ДО closeModal() — закрытие сбрасывает _modalPlusReturn
    const hook = _modalPlusReturn; _modalPlusReturn = null;
    closeModal(); loadProjects(); toast('Категория создана', 'success');
    if(hook) hook.then(name);
  }
  else toast(d.error||'Ошибка', 'error');
}

function showRenameCategory(cat){
  showModal(`<h3>Переименовать категорию</h3>
    <div class="form-row"><label>Новое имя:</label><input type="text" id="renameCatInput" value="${esc(cat)}"></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Переименовать категорию" onclick="renameCategory('${esc(cat)}')">Переименовать</button></div>`);
  setTimeout(()=>document.getElementById('renameCatInput')?.focus(), 50);
}
async function renameCategory(oldName){
  const newName = document.getElementById('renameCatInput').value.trim();
  if(!newName) return;
  const r = await fetch(`/api/projects/category/${encodeURIComponent(oldName)}/rename`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:newName})});
  const d = await r.json();
  if(d.success){ closeModal(); loadProjects(); toast('Категория переименована', 'success'); }
  else toast(d.error||'Ошибка', 'error');
}

async function deleteCategory(name){
  showDeleteConfirm('Удалить категорию?',
    `Удалить категорию "${name}" со всеми проектами? Будет создана резервная копия.`,
    async () => {
      const r = await fetch(`/api/projects/category/${encodeURIComponent(name)}`, {method:'DELETE'});
      const d = await r.json();
      if(d.success){
        if(currentProject && currentProject.category === name) resetToInitial();
        loadProjects();
        toast('Категория удалена', 'info');
      }
      else toast(d.error||'Ошибка', 'error');
    });
}

function showCreateProject(defaultCat='', presetName='', presetDesc=''){
  showModal(`<h3>Новый проект</h3>
    <div class="form-row"><label>Категория:</label>
      <div class="sel-plus"><select id="projCat"></select><button class="btn-sm" title="Новая категория" onclick="projPlusCategory()">+</button></div>
    </div>
    <div class="form-row"><label>Имя проекта:</label><input type="text" id="projName" maxlength="16" value="${esc(presetName)}"></div>
    <div class="form-row"><label>Описание:</label><textarea id="projDesc">${esc(presetDesc)}</textarea></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Создать новый проект" onclick="createProject()">Создать</button></div>`);
  // Заполняем категории
  fetch('/api/projects').then(r=>r.json()).then(d=>{
    const sel = document.getElementById('projCat');
    for(const cat of Object.keys(d.tree||{})){
      const o = document.createElement('option');
      o.value = cat; o.textContent = cat;
      if(cat === defaultCat) o.selected = true;
      sel.appendChild(o);
    }
  });
  setTimeout(()=>document.getElementById('projName')?.focus(), 50);
}
async function createProject(){
  const cat = document.getElementById('projCat').value;
  const name = document.getElementById('projName').value.trim();
  const desc = document.getElementById('projDesc').value;
  if(!cat || !name) return;
  const r = await fetch('/api/projects/create', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({category:cat,name,description:desc})});
  const d = await r.json();
  if(d.success){
    // Хук читаем ДО closeModal() — закрытие сбрасывает _modalPlusReturn
    const hook = _modalPlusReturn; _modalPlusReturn = null;
    closeModal(); loadProjects(); openProject(cat, name); toast('Проект создан', 'success');
    if(hook) hook.then(cat, name);
  }
  else toast(d.error||'Ошибка', 'error');
}

// ==================== «+» у селектов в модалках ====================
// Каждый обработчик запоминает состояние полей родительской модалки и после
// создания категории/проекта переоткрывает модалку с выбранным новым пунктом.

// «+ Категория» в модалке «Новый проект»
function projPlusCategory(){
  const name = document.getElementById('projName')?.value || '';
  const desc = document.getElementById('projDesc')?.value || '';
  // Если «Новый проект» открыт по «+» из другой модалки — после создания проекта
  // вернёмся в исходную модалку (цепочка хуков)
  const outer = (_modalPlusReturn && _modalPlusReturn.kind === 'project') ? _modalPlusReturn : null;
  _modalPlusReturn = {kind:'category', then: cat => {
    _modalPlusReturn = outer;
    showCreateProject(cat, name, desc);
  }};
  showCreateCategory();
}

async function deleteProject(cat, name){
  showDeleteConfirm('Удалить проект?',
    `Удалить проект "${name}"? Будет создана резервная копия.`,
    async () => {
      const r = await fetch(`/api/projects/${encodeURIComponent(cat)}/${encodeURIComponent(name)}`, {method:'DELETE'});
      const d = await r.json();
      if(d.success){
        if(currentProject && currentProject.category === cat && currentProject.name === name) resetToInitial();
        loadProjects();
        toast('Проект удалён', 'info');
      }
      else toast(d.error||'Ошибка', 'error');
    });
}

// ==================== Reset to initial ====================
function resetToInitial(){
  currentProject = null;
  configData = null;
  moduleCompat = {};
  document.getElementById('topProjectName').textContent = 'Проект не выбран';
  document.getElementById('platformSelectWrap').style.display = 'none';
  document.getElementById('gaugeBar').style.display = 'none';
  document.getElementById('gaugeBarRam').style.display = 'none';
  document.getElementById('gaugeBarFs').style.display = 'none';
  document.getElementById('content').innerHTML = `
    <div class="empty-state">
      <h2>Добро пожаловать в MagicIoTm</h2>
      <p>Создайте или выберите проект для начала работы</p>
    </div>`;
  updatePlatformioActive();
}

function showRename(cat, name){
  showModal(`<h3>Переименовать проект</h3>
    <div class="form-row"><label>Новое имя:</label><input type="text" id="renameInput" value="${esc(name)}" maxlength="16"></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Переименовать проект" onclick="renameProject('${esc(cat)}','${esc(name)}')">Переименовать</button></div>`);
}
async function renameProject(cat, oldName){
  const newName = document.getElementById('renameInput').value.trim();
  if(!newName) return;
  const r = await fetch(`/api/projects/${encodeURIComponent(cat)}/${encodeURIComponent(oldName)}/rename`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:newName})});
  const d = await r.json();
  if(d.success){ closeModal(); loadProjects(); toast('Переименовано', 'success'); }
  else toast(d.error||'Ошибка', 'error');
}

function showCopy(srcCat, srcName, presetName='', presetCat=''){
  showModal(`<h3>Копировать проект</h3>
    <div class="form-row"><label>В категорию:</label>
      <div class="sel-plus"><select id="copyDstCat"></select><button class="btn-sm" title="Новая категория" onclick="copyPlusCategory('${esc(srcCat)}','${esc(srcName)}')">+</button></div>
    </div>
    <div class="form-row"><label>Имя копии:</label><input type="text" id="copyDstName" value="${esc(presetName || (srcName + '_copy'))}" maxlength="16"></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Создать копию проекта" onclick="copyProject('${esc(srcCat)}','${esc(srcName)}')">Копировать</button></div>`);
  fetch('/api/projects').then(r=>r.json()).then(d=>{
    const sel = document.getElementById('copyDstCat');
    const cats = Object.keys(d.tree||{});
    cats.forEach(cat => {
      const o = document.createElement('option');
      o.value = cat; o.textContent = cat;
      sel.appendChild(o);
    });
    if(presetCat && cats.includes(presetCat)){ sel.value = presetCat; return; }
    // Выбираем категорию источника, если она реальна; иначе первую доступную
    sel.value = srcCat;
    if(!sel.value && cats.length) sel.selectedIndex = 0;
  });
}
// «+ Категория» в модалке «Копировать проект»
function copyPlusCategory(srcCat, srcName){
  const name = document.getElementById('copyDstName')?.value || '';
  _modalPlusReturn = {kind:'category', then: cat => showCopy(srcCat, srcName, name, cat)};
  showCreateCategory();
}
async function copyProject(srcCat, srcName){
  const dstCat = document.getElementById('copyDstCat').value;
  const dstName = document.getElementById('copyDstName').value.trim();
  if(!dstName) return;
  const r = await fetch('/api/projects/copy', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({src_cat:srcCat,src_name:srcName,dst_cat:dstCat,dst_name:dstName})});
  const d = await r.json();
  if(d.success){ closeModal(); loadProjects(); toast('Проект скопирован', 'success'); }
  else toast(d.error||'Ошибка', 'error');
}

// Запись всех настроек текущего проекта в myProfile.json исходного IoTManager.
// Панель по умолчанию пишет только в песочницу; эта кнопка переносит настройки
// в реальный репозиторий IoTManager — поэтому сначала предупреждаем.
function showExportToSource(){
  fetch('/api/platformio/source-path').then(r=>r.json()).then(d=>{
    const path = (d && d.path) ? d.path : 'e:\\GitHub\\IoTManager\\myProfile.json';
    showModal(`<h3>Записать настройки в IoTManager</h3>
      <p style="font-size:13px;color:var(--text);margin:8px 0 16px">
        Все настройки текущего проекта будут скопированы в файл:<br>
        <b style="word-break:break-all">${esc(path)}</b>
      </p>
      <p style="font-size:13px;color:var(--danger,#c00);margin:0 0 16px">
        Внимание: существующий myProfile.json в репозитории IoTManager будет изменён.
      </p>
      <div class="modal-actions">
        <button title="Отменить" onclick="closeModal()">Отмена</button>
        <button class="btn-primary" title="Перезаписать myProfile.json в IoTManager" onclick="doExportToSource()">Записать</button>
      </div>`);
  }).catch(()=>toast('Не удалось получить путь к myProfile.json','error'));
}
async function doExportToSource(){
  const r = await fetch('/api/platformio/export-source', {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  const d = await r.json();
  if(d.success){ closeModal(); toast('Настройки записаны в ' + (d.path||'myProfile.json'), 'success'); }
  else toast(d.error||'Ошибка', 'error');
}

function showMove(srcCat, srcName, presetName='', presetCat=''){
  showModal(`<h3>Перенести проект</h3>
    <div class="form-row"><label>В категорию:</label>
      <div class="sel-plus"><select id="moveDstCat"></select><button class="btn-sm" title="Новая категория" onclick="movePlusCategory('${esc(srcCat)}','${esc(srcName)}')">+</button></div>
    </div>
    <div class="form-row"><label>Имя проекта:</label><input type="text" id="moveDstName" value="${esc(presetName || srcName)}" maxlength="16"></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Перенести проект в выбранную категорию" onclick="moveProject('${esc(srcCat)}','${esc(srcName)}')">Перенести</button></div>`);
  fetch('/api/projects').then(r=>r.json()).then(d=>{
    const sel = document.getElementById('moveDstCat');
    for(const cat of Object.keys(d.tree||{})){
      const o = document.createElement('option');
      o.value = cat; o.textContent = cat;
      if(presetCat ? cat === presetCat : cat !== srcCat) o.selected = true; // по умолчанию — другая категория
      sel.appendChild(o);
    }
  });
  setTimeout(()=>document.getElementById('moveDstName')?.focus(), 50);
}
// «+ Категория» в модалке «Перенести проект»
function movePlusCategory(srcCat, srcName){
  const name = document.getElementById('moveDstName')?.value || '';
  _modalPlusReturn = {kind:'category', then: cat => showMove(srcCat, srcName, name, cat)};
  showCreateCategory();
}
async function moveProject(srcCat, srcName){
  const dstCat = document.getElementById('moveDstCat').value;
  const dstName = document.getElementById('moveDstName').value.trim();
  if(!dstName) return;
  const r = await fetch('/api/projects/move', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({src_cat:srcCat,src_name:srcName,dst_cat:dstCat,dst_name:dstName})});
  const d = await r.json();
  if(d.success){
    closeModal();
    // Если перемещён текущий проект — переоткрыть на новом месте
    if(currentProject && currentProject.category===srcCat && currentProject.name===srcName){
      await openProject(dstCat, dstName);
    } else {
      loadProjects();
    }
    toast('Проект перемещён', 'success');
  }
  else toast(d.error||'Ошибка', 'error');
}

function showCopyValuesModal(fieldsStr, groupTitle){
  fetch('/api/projects/list-all').then(r=>r.json()).then(d=>{
    if(!d.success) return;
    const opts = d.projects.map(p=>`<option value="${p.category}/${p.name}">${p.category} / ${p.name}</option>`).join('');
    showModal(`<h3>Копировать значения</h3>
      <p style="font-size:12px;color:var(--muted);margin-bottom:10px">${groupTitle ? 'Группа: ' + esc(groupTitle) : 'Все поля, кроме name и apssid'}</p>
      <div class="form-row"><label>Из проекта:</label><select id="copyValSrc">${opts}</select></div>
      <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Скопировать значения из выбранного проекта" onclick="doCopyValues('${esc(fieldsStr)}')">Копировать</button></div>`);
  });
}
async function doCopyValues(fieldsStr){
  const val = document.getElementById('copyValSrc').value;
  const [srcCat, srcName] = val.split('/');
  const r = await fetch(`/api/projects/${encodeURIComponent(srcCat)}/${encodeURIComponent(srcName)}/settings`);
  const d = await r.json();
  if(!d.success){ toast(d.error||'Ошибка','error'); return; }
  const src = d.settings || {};
  // Поля для копирования: если не заданы — все, кроме name и apssid
  let fields = fieldsStr ? fieldsStr.split(',').filter(k=>k) : Object.keys(src);
  fields = fields.filter(k=>k !== 'name' && k !== 'apssid');
  const updates = {};
  for(const f of fields){ if(src.hasOwnProperty(f)) updates[f] = src[f]; }
  if(Object.keys(updates).length === 0){ closeModal(); toast('Нечего копировать','info'); return; }
  const sr = await fetch('/api/config/settings', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(updates)});
  const sd = await sr.json();
  if(sd.success){
    if(configData.iotmSettings) Object.assign(configData.iotmSettings, updates); else configData.iotmSettings = {...updates};
    closeModal();
    renderSettings();
    toast('Значения скопированы', 'success');
  } else toast(sd.error||'Ошибка','error');
}

async function showCopyModules(){
  const r = await fetch('/api/projects/list-all');
  const d = await r.json();
  if(!d.success) return;
  let opts = d.projects.map(p=>`<option value="${p.category}/${p.name}">${p.category} / ${p.name}</option>`).join('');
  showModal(`<h3>Копировать модули</h3>
    <div class="form-row"><label>Из проекта:</label><select id="copyModSrc">${opts}</select></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Копировать модули из выбранного проекта" onclick="doCopyModules()">Копировать</button></div>`);
}
async function doCopyModules(){
  const val = document.getElementById('copyModSrc').value;
  const [srcCat, srcName] = val.split('/');
  const r = await fetch('/api/projects/copy-modules', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({src_cat:srcCat,src_name:srcName})});
  const d = await r.json();
  if(d.success){ closeModal(); configData.modules = d.modules; await loadCompatibility(); renderModules(); updateGauge(); toast('Модули скопированы', 'success'); }
  else toast(d.error||'Ошибка', 'error');
}

async function showModuleInfo(path){
  const r = await fetch('/api/modules/info', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path})});
  const d = await r.json();
  if(!d.success){ toast('Информация недоступна','error'); return; }
  const a = d.info.about || {};
  let html = `<h3>${a.title || a.moduleName || path}</h3>`;
  if(a.moduleDesc) html += `<p style="margin:8px 0">${a.moduleDesc}</p>`;
  if(a.moduleVersion) html += `<p><b>Версия:</b> ${a.moduleVersion}</p>`;
  if(a.authorName) html += `<p><b>Автор:</b> ${a.authorName}</p>`;
  if(a.propInfo){
    html += '<h4 style="margin:10px 0 4px">Параметры:</h4><ul style="padding-left:20px;font-size:12px">';
    for(const [k,v] of Object.entries(a.propInfo)) html += `<li><b>${k}</b>: ${v}</li>`;
    html += '</ul>';
  }
  showModal(html + `<div class="modal-actions"><button title="Закрыть окно" onclick="closeModal()">Закрыть</button></div>`);
}

// Отображаемое имя устройства: показывается БЕЗ изменений (подчёркивания сохраняются)
function dispDeviceName(s){ return String(s == null ? '' : s); }
// Отображаемое имя (проекты/прочее): подчёркивания заменяются на пробелы
function dispName(s){ return String(s == null ? '' : s).replace(/_/g, ' '); }
