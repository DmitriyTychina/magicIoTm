

// ==================== Devices (multicast) ====================
let deviceStream = null;
let deviceListCache = null;

function renderDevices(devices){
  const el = document.getElementById('deviceTree');
  if(!el) return;
  if(!devices || devices.length === 0){
    el.innerHTML = '<div class="empty-state" style="padding:16px"><p>Устройства не найдены</p></div>';
    return;
  }
  const STATUS_TIP = {green:'Online', yellow:'Нет отклика (1-3 проверки)', red:'Нет отклика более 3 проверок', grey:'Статус не подтверждён'};
  let html = '';
  for(const d of devices){
    const cls = d.net || (d.online ? 'green' : 'yellow');
    const shown = dispDeviceName(d.name);
    const label = shown;
    const tip = `${d.ip} · ${shown}` +
      (d.wg ? ` · группа: ${d.wg}` : '') +
      (d.fv !== '' && d.fv !== undefined ? ` · fw: ${d.fv}` : '') +
      (d.id ? ` · id: ${d.id}` : '');
    const active = activeDevice && (activeDevice.key === d.key || (!d.key && activeDevice.ip === d.ip)) ? ' active' : '';
    html += `<div class="device-item${active}" data-key="${esc(d.key || '')}" data-ip="${esc(d.ip)}" data-name="${esc(d.name)}" data-net="${cls}" data-online="${d.online?1:0}" title="${esc(tip)}">
      <span class="device-status ${cls}" title="${STATUS_TIP[cls] || ''}"></span>
      <span class="device-name">${esc(label)}</span>
      <div class="device-actions">
        <button class="btn-sm" title="Копировать устройство в проект" onclick="event.stopPropagation();showCopyDeviceToProject('${esc(d.key || '')}', ${d.online ? 1 : 0})">⧉</button>
        <button class="btn-sm btn-danger" title="Удалить устройство" onclick="event.stopPropagation();deleteDevice('${esc(d.key || '')}')">✕</button>
      </div>
    </div>`;
  }
  el.innerHTML = html;
  // Синхронизируем статус активного устройства (для индикатора в devmgr)
  const act = devices.find(x => activeDevice && (x.key === activeDevice.key || (!x.key && x.ip === activeDevice.ip)));
  if(act){
    if(activeDevice.online !== act.online) activeDevice.online = act.online;
    if(activeDevice.net !== act.net) activeDevice.net = act.net;
  }
}

// Единое выделение для всех деревьев сайдбара (PlatformIO, проекты, устройства)
function clearSidebarSelection(){
  document.querySelectorAll('.tree-project.active').forEach(el => el.classList.remove('active'));
  const pio = document.getElementById('platformioEntry');
  if(pio) pio.classList.remove('active');
  document.querySelectorAll('#deviceTree .device-item.active').forEach(el => el.classList.remove('active'));
}

// Клик по устройству в списке (делегирование — список перерисовывается по SSE)
document.getElementById('deviceTree').addEventListener('click', async (e) => {
  const item = e.target.closest('.device-item');
  if(!item) return;
  if(e.target.closest('.device-actions')) return; // удаление обрабатывается в deleteDevice
  // Смена устройства закрывает редакторы RAM/FS и панель проекта — проверяем правки
  if(!await confirmLeaveEditors()) return;
  clearSidebarSelection();
  item.classList.add('active');
  selectDevice(item.dataset.key, item.dataset.ip, item.dataset.name, item.dataset.online === '1', item.dataset.net);
});

// Удаление устройства (папка + записи)
async function deleteDevice(key){
  if(!key) return;
  const name = dispDeviceName(key);
  showDeleteConfirm('Удалить устройство?',
    `Удалить устройство "${name}" вместе с папкой скачанных файлов?`,
    async () => {
      const r = await fetch(`/api/device/${encodeURIComponent(key)}`, {method:'DELETE'});
      const d = await r.json();
      if(d.success){
        if(activeDevice && activeDevice.key === key){
          activeDevice = null;
          // Устройство и его файлы удалены — сохранять правки некуда, без модалки
          exitDevice(true);
        }
        toast(d.warning || 'Устройство удалено', d.warning ? 'info' : 'success');
      } else {
        toast(d.error || 'Не удалось удалить устройство', 'error');
      }
    });
}

// Копирование устройства в проект (существующий или новый) — правила кнопок «⤵ Из устройства».
// Если раздел FS локально пуст, а устройство в сети — сначала предлагаем скачать FS на диск.
async function showCopyDeviceToProject(key, online){
  if(!key) return;
  const devices = await loadDeviceListForCopy();
  const dev = devices.find(x => x.key === key);
  if(dev && !(dev.fs_settings || dev.fs_profile)){
    if(online){
      offerFetchFsForCopy(key);
    } else {
      toast('Раздел FS устройства не скопирован на диск, устройство не в сети', 'warning');
      openCopyDeviceModal(key);
    }
    return;
  }
  openCopyDeviceModal(key);
}

// Предложение скачать раздел FS с устройства на диск, затем продолжить копирование в проект
function offerFetchFsForCopy(key){
  showModal(`<h3>Копировать устройство в проект</h3>
    <p style="font-size:13px;color:var(--text);margin:8px 0 16px">Раздел FS устройства «${esc(dispDeviceName(key))}» не скопирован на диск. Скачать его с устройства (в фоне), затем продолжить копирование в проект?</p>
    <div class="modal-actions">
      <button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button>
      <button title="Продолжить копирование без раздела FS" onclick="openCopyDeviceModal('${esc(key)}')">Продолжить без FS</button>
      <button class="btn-primary" title="Скопировать раздел FS с устройства на диск и продолжить" onclick="copyDeviceFetchFsThen('${esc(key)}')">⤵ Скопировать FS и продолжить</button>
    </div>`);
}

// Скачивание раздела FS с устройства на диск (прогресс — как в менеджере устройства),
// затем обычное копирование в проект
async function copyDeviceFetchFsThen(key){
  if(!key) return;
  showFetchProgress('fs');
  saveModalProc({type:'fetch', section:'fs', key, autoClose: !!modalAutoClose.fetch});
  const unlockClose = () => { const b = document.getElementById('fetchCloseBtn'); if(b) b.disabled = false; };
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(key)}/fetch/fs`, {method:'POST'});
    const d = await r.json();
    if(!d.success){ updateFetchProgress(d.error || 'Ошибка запуска', 0); unlockClose(); toast(d.error || 'Ошибка', 'error'); return; }
    const result = await waitFetchDone('fs', key);
    if(result && result.success){
      toast(`Получено файлов FS: ${(result.files || []).length}`, 'success');
      closeModal();
      openCopyDeviceModal(key);
    } else {
      toast((result && result.error) || 'Ошибка получения файлов', 'error');
    }
  }catch(e){
    updateFetchProgress('Ошибка связи с сервером', 0);
    unlockClose();
    toast('Ошибка связи с сервером', 'error');
  }
}

// Модалка копирования в проект: источник (RAM/FS), категория и проект (создание — по «+»)
async function openCopyDeviceModal(key, presetSection='', presetCat='', presetPrj=''){
  const devices = await loadDeviceListForCopy();
  const dev = devices.find(x => x.key === key);
  const srcOpts = [];
  if(dev){
    if(dev.ram_settings || dev.ram_profile) srcOpts.push({section:'ram', label:'RAM (с устройства)'});
    if(dev.fs_settings || dev.fs_profile) srcOpts.push({section:'fs', label:'FS (сохранённая копия)'});
  }
  if(srcOpts.length === 0){ toast('Нет сохранённых settings.json/profile.json в RAM/FS устройства', 'info'); return; }
  const secOpts = srcOpts.map(o => `<option value="${o.section}"${o.section === presetSection ? ' selected' : ''}>${o.label}</option>`).join('');
  showModal(`<h3>Копировать устройство в проект</h3>
    <div class="form-row"><label>Источник:</label><select id="copyPrjSrc">${secOpts}</select></div>
    <div class="form-row"><label>В категорию:</label>
      <div class="sel-plus"><select id="copyPrjCat"></select><button class="btn-sm" title="Новая категория" onclick="devCopyPlusCategory('${esc(key)}')">+</button></div>
    </div>
    <div class="form-row"><label>Проект:</label>
      <div class="sel-plus"><select id="copyPrjSel"></select><button class="btn-sm" title="Новый проект в выбранной категории" onclick="devCopyPlusProject('${esc(key)}')">+</button></div>
    </div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Скопировать устройство в выбранный проект" onclick="copyDeviceToProject('${esc(key)}')">Копировать</button></div>`);
  const pd = await fetch('/api/projects').then(r=>r.json());
  const tree = pd.tree || {};
  const catSel = document.getElementById('copyPrjCat');
  Object.keys(tree).forEach(cat => {
    const o = document.createElement('option');
    o.value = cat; o.textContent = cat;
    catSel.appendChild(o);
  });
  if(presetCat && tree[presetCat]) catSel.value = presetCat;
  catSel.onchange = () => fillCopyPrjProjects(tree, '');
  fillCopyPrjProjects(tree, presetPrj);
}

// Список проектов выбранной категории (создание проекта — по «+» рядом с селектом)
function fillCopyPrjProjects(tree, presetPrj=''){
  const sel = document.getElementById('copyPrjSel');
  const cat = document.getElementById('copyPrjCat').value;
  sel.innerHTML = '';
  const projs = tree[cat] || [];
  for(const p of projs){
    const o = document.createElement('option');
    o.value = p; o.textContent = p;
    if(p === presetPrj) o.selected = true;
    sel.appendChild(o);
  }
  if(projs.length === 0){
    const o = document.createElement('option');
    o.value = ''; o.textContent = '— нет проектов, создайте «+» —';
    sel.appendChild(o);
  }
}

async function copyDeviceToProject(key){
  const section = document.getElementById('copyPrjSrc').value;
  const dstCat = document.getElementById('copyPrjCat').value;
  const dstName = document.getElementById('copyPrjSel').value;
  if(!dstCat || !dstName){ toast('Выберите категорию и проект (или создайте их кнопкой «+»)', 'warning'); return; }
  const r = await fetch(`/api/device/${encodeURIComponent(key)}/copy-to-project`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dst_cat:dstCat,dst_name:dstName,section})});
  const d = await r.json();
  if(!d.success){ toast(d.error||'Ошибка', 'error'); return; }
  closeModal();
  loadProjects(); // обновить дерево проектов (мог быть создан новый)
  // Если целевой проект открыт — перезагружаем панель, чтобы показать скопированные данные
  if(currentProject && currentProject.category === dstCat && currentProject.name === dstName){
    await openProject(dstCat, dstName);
  }
  toast(d.created ? `Создан проект ${dstCat}/${dstName} из устройства` : `Устройство скопировано в проект ${dstCat}/${dstName}`, 'success');
}

// «+ Категория» и «+ Проект» в модалке копирования устройства
function devCopyPlusCategory(key){
  const section = document.getElementById('copyPrjSrc')?.value || '';
  _modalPlusReturn = {kind:'category', then: cat => openCopyDeviceModal(key, section, cat, '')};
  showCreateCategory();
}
function devCopyPlusProject(key){
  const section = document.getElementById('copyPrjSrc')?.value || '';
  const cat = document.getElementById('copyPrjCat')?.value || '';
  _modalPlusReturn = {kind:'project', then: (c, n) => openCopyDeviceModal(key, section, c, n)};
  showCreateProject(cat);
}

function connectDevicesStream(){
  if(deviceStream) deviceStream.close();
  deviceStream = new EventSource('/api/devices/stream');
  deviceStream.onmessage = (e) => {
    try{
      const d = JSON.parse(e.data);
      if(d.success) renderDevices(d.devices);
      // Сбрасываем кеш при обновлении списка устройств
      deviceListCache = null;
    }catch(_){}
  };
  deviceStream.onerror = () => {
    if(deviceStream){ deviceStream.close(); deviceStream = null; }
    setTimeout(connectDevicesStream, 3000);
  };
}

// ==================== WiFi-антенна: AP-сети модулей (iotm*) ====================
// Сервер раз в минуту сканирует эфир (core/wifi.py). Если видит сети iotm*,
// в заголовке списка устройств загорается кнопка 📶; по нажатию — список AP,
// подключение к выбранной сети и поиск модуля (подсеть 192.168.4.0/24, ping
// 192.168.4.1, /devlist.json) — устройство добавляется на сервере и приходит
// по SSE-потоку списка устройств.
let wifiStream = null;             // EventSource /api/devices/wifi/stream
let wifiState = null;              // последний снимок состояния сканера
let wifiSelected = null;           // {ssid, secured} — выбранная в модалке сеть
let wifiConnectPoll = null;        // таймер опроса статуса подключения
let wifiConnectWasRunning = false;

function connectWifiAntenna(){
  if(wifiStream) wifiStream.close();
  wifiStream = new EventSource('/api/devices/wifi/stream');
  wifiStream.onmessage = (e) => {
    try{ onWifiState(JSON.parse(e.data)); }catch(_){}
  };
  wifiStream.onerror = () => {
    if(wifiStream){ wifiStream.close(); wifiStream = null; }
    setTimeout(connectWifiAntenna, 5000);
  };
}

function onWifiState(st){
  if(!st || typeof st !== 'object') return;
  wifiState = st;
  updateWifiAlert(st);
  updateWifiTitleNet(st);
  handleWifiConnect(st.connect || {});
  renderWifiApModal();
}

// Текущая сеть WiFi панели — в скобках после «💡 Устройства» (поле connected
// из /devices/wifi; до первого кадра SSE скобки скрыты)
function updateWifiTitleNet(st){
  const el = document.getElementById('treeWifiNet');
  if(!el) return;
  const ssid = (st && st.connected) || '';
  el.textContent = ssid ? ` (${ssid})` : '';
  el.title = ssid ? `Панель подключена к сети WiFi «${ssid}»` : '';
}

// Кнопка «📶» в правом углу заголовка «Устройства»: всегда видима, ведёт к списку
// AP-сетей модулей. Подсвечивается, когда есть новые сети или панель «в гостях»;
// счётчик новых сетей — число рядом с иконкой.
function updateWifiAlert(st){
  const btn = document.getElementById('wifiAlertBtn');
  if(!btn) return;
  const nets = st.networks || [];
  const fresh = (st.new || []).length;
  const home = st.home || {};
  // мы не в домашней сети
  const away = !!home.ssid && st.connected !== home.ssid;
  btn.textContent = fresh ? `📶 ${fresh}` : '📶';
  btn.classList.toggle('wifi-alert-new', fresh > 0 || away);
  const total = st.total || 0;
  btn.title = (fresh ? `Новых точек доступа модулей: ${fresh}. ` : '') +
              (nets.length ? `Точек доступа модулей: ${nets.length}. ` : '') +
              (away ? `Панель не в домашней сети «${home.ssid}» — можно вернуться. `
                    : (total ? `Сейчас видно сетей в эфире: ${total}. ` : '')) +
              'Показать список сетей';
}

function showWifiApModal(keepSel){
  if(keepSel !== true) wifiSelected = null;   // клик по «!» в шапке — чистый выбор сети
  // Клик по фону модалку НЕ закрывает: подключение к сети идёт фоном, случайный
  // клик мимо окна не должен уносить прогресс и выбор сети (закрытие — «Закрыть»)
  noCloseOverlay = true;
  showModal(`<h3>📶 Сети WiFi</h3>
    <div id="wifiApList" class="wifi-ap-list"><div class="wifi-ap-empty">Ожидание данных сканера…</div></div>
    <div class="wifi-ap-stage" id="wifiApStage"></div>
    <div class="wifi-ap-error" id="wifiApError"></div>
    <div class="wifi-ap-note" id="wifiApNote" style="display:none"></div>
    <div class="modal-actions">
      <button onclick="closeModal()">Закрыть</button>
      <button id="wifiReturnBtn" onclick="returnToHomeNetwork()" style="display:none" title="Вернуться в домашнюю сеть">🏠 Домашняя сеть</button>
      <button id="wifiScanBtn" onclick="wifiScanNow(this)" title="Отсканировать эфир прямо сейчас">🔄 Обновить</button>
      <button class="btn-primary" id="wifiConnectBtn" title="Подключиться к выбранной сети и найти модуль">Подключиться</button>
    </div>`);
  bindWifiApHandlers();
  renderWifiApModal();
  acknowledgeWifiNetworks();   // счётчик «новых» гасим: список пользователь уже видит
}

function bindWifiApHandlers(){
  const list = document.getElementById('wifiApList');
  if(list) list.onclick = (e) => {
    const row = e.target.closest('.wifi-ap-item');
    if(!row || !row.dataset.ssid) return;
    wifiSelected = {ssid: row.dataset.ssid, secured: row.dataset.secured === '1'};
    renderWifiApModal();
  };
  const btn = document.getElementById('wifiConnectBtn');
  if(btn) btn.onclick = () => startWifiConnect();
}
function wifiApListHtml(st){
  if(!st) return '<div class="wifi-ap-empty">Ожидание данных сканера…</div>';
  if(st.error) return `<div class="wifi-ap-empty">${esc(st.error)}</div>`;
  if(!st.supported) return '<div class="wifi-ap-empty">WiFi-подсистема этой ОС недоступна.</div>';
  // Показываем ВСЕ сети эфира, но сети модулей (iotm*) — впереди остальных
  // (backend уже кладёт их так в st.all). Так до точки доступа модуля рукой подать,
  // а подключиться можно и к любой обычной сети (пароль — в отдельной модалке).
  const nets = (st.all && st.all.length) ? st.all : (st.networks || []);
  const total = st.total || 0;
  if(!nets.length){
    // Различаем «скан не работает» и «эфир не сканируется» — по общему числу сетей
    const hint = st.error ? esc(st.error)
      : (total ? `В эфире видно сетей: ${total} — обновите список ещё раз`
               : 'Эфир пуст — сеть не сканируется или WiFi-адаптер выключен');
    return `<div class="wifi-ap-empty">Сетей в эфире не найдено.<br><span style="font-size:12px">${hint}</span></div>`;
  }
  const conn = st.connected || '';
  const sel = wifiSelected ? wifiSelected.ssid : '';
  let html = '';
  for(const n of nets){
    const sig = (n.signal === null || n.signal === undefined) ? '?' : n.signal;
    const isAp = n.iotm || (n.ssid || '').toLowerCase().startsWith('iotm');
    const sub = (isAp ? '📶 модуль · ' : '') +
      `${esc(n.auth || (n.secured ? 'защищённая' : 'открытая'))} · сигнал ${sig}%` +
      (n.channel ? ` · канал ${n.channel}` : '') +
      (n.ssid === conn ? ' · <span style="color:var(--accent2)">подключено</span>' : '');
    html += `<div class="wifi-ap-item${n.ssid === sel ? ' sel' : ''}${n.ssid === conn ? ' cur' : ''}"` +
            ` data-ssid="${esc(n.ssid)}" data-secured="${n.secured ? 1 : 0}" title="Выбрать сеть">` +
            `<div><div class="wifi-ap-ssid">${esc(n.ssid)}</div><div class="wifi-ap-sub">${sub}</div></div></div>`;
  }
  return html;
}

// Обновление открытой модалки (кадры SSE и ответы on-demand запросов)
function renderWifiApModal(){
  const box = document.getElementById('wifiApList');
  if(!box) return;                        // модалка закрыта — обновлять нечего
  box.innerHTML = wifiApListHtml(wifiState);
  // Сетей < 2 — список мог устареть: подсказываем обновить его средствами ОС
  // (netsh показывает кэш драйвера; активный поиск WlanScan доступен не всегда).
  const noteEl = document.getElementById('wifiApNote');
  if(noteEl){
    const allNets = (wifiState && (wifiState.all || wifiState.networks)) || [];
    const few = !!wifiState && allNets.length < 2;
    noteEl.textContent = few
      ? 'Попробуйте обновить список сетей WiFi вручную средствами операционной системы.'
      : '';
    noteEl.style.display = few ? '' : 'none';
  }
  const c = (wifiState && wifiState.connect) || {};
  const conn = (wifiState && wifiState.connected) || '';
  const stage = document.getElementById('wifiApStage');
  const err = document.getElementById('wifiApError');
  const btn = document.getElementById('wifiConnectBtn');
  if(stage) stage.textContent = c.running ? (c.stage || 'Подключение…') : '';
  if(err) err.textContent = (!c.running && c.error) ? ('WiFi: ' + c.error) : '';
  if(btn){
    btn.disabled = !!c.running || !wifiSelected;
    btn.textContent = (wifiSelected && wifiSelected.ssid === conn) ? 'Искать модуль' : 'Подключиться';
  }
  const ret = document.getElementById('wifiReturnBtn');
  if(ret){
    const home = (wifiState && wifiState.home) || {};
    const away = !!home.ssid && conn !== home.ssid;
    ret.style.display = away ? '' : 'none';
    ret.disabled = !!c.running;
    ret.textContent = '🏠 ' + (home.ssid || 'Домашняя сеть');
    ret.title = `Вернуться в домашнюю сеть «${home.ssid}» (сохранённый профиль, пароль не нужен)`;
  }
}

function acknowledgeWifiNetworks(){
  fetch('/api/devices/wifi/seen', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'})
    .then(r => r.ok ? r.json() : null)
    .then(st => { if(st && st.networks !== undefined) onWifiState(st); })
    .catch(()=>{});
}

async function wifiScanNow(btn){
  if(btn) btn.disabled = true;
  try{
    const r = await fetch('/api/devices/wifi/scan', {method:'POST'});
    const st = await r.json().catch(() => null);
    if(!r.ok || !st || st.success === false){ toast((st && st.error) || 'Сканирование не удалось', 'error'); return; }
    onWifiState(st);
  }catch(_){ toast('Ошибка запроса сканирования', 'error'); }
  finally{ if(btn) btn.disabled = false; }
}

// Защищённая сеть: после «Подключиться» показывается отдельная модалка ввода
// пароля (см. showWifiPassModal). Открытая сеть и уже активное подключение —
// подключаемся сразу, без модалки (профиль уже есть, пароль не перезаписываем).
function startWifiConnect(){
  if(!wifiSelected){ toast('Сначала выберите сеть из списка', 'error'); return; }
  const conn = (wifiState && wifiState.connected) || '';
  if(wifiSelected.secured && wifiSelected.ssid !== conn){ showWifiPassModal(''); return; }
  doWifiConnect('');
}

async function doWifiConnect(pass){
  const body = {ssid: wifiSelected.ssid, password: pass || ''};
  try{
    const r = await fetch('/api/devices/wifi/connect', {
      method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => null);
    if(!r.ok || !d || d.success === false){
      toast((d && d.error) || 'Не удалось запустить подключение', 'error');
      showWifiApModal(true);   // к списку сетей — там видны статус и ошибки
      return;
    }
    wifiConnectWasRunning = true;
    toast(`Подключение к «${body.ssid}»…`, 'info');
    startWifiConnectPoll();
    showWifiApModal(true);     // стадии подключения — в основной модалке сетей
    saveModalProc({type:'wifi', ssid: wifiSelected?.ssid, secured: wifiSelected?.secured});
  }catch(_){ toast('Ошибка запроса подключения', 'error'); }
}

// ==================== Модалка ввода пароля WiFi ====================
let wifiPassDraft = '';             // черновик пароля (возврат из модалки выбора)
let wifiPickData = null;            // ответ /devices/wifi/passwords + _items (плоский список)

function showWifiPassModal(draft){
  wifiPassDraft = (typeof draft === 'string') ? draft : '';
  const ssid = wifiSelected ? wifiSelected.ssid : '';
  showModal(`<h3>🔒 Пароль сети «${esc(ssid)}»</h3>
    <div class="form-row"><label>Пароль сети</label>
      <div class="wifi-pass-row">
        <div class="pw-wrap">
          <input type="password" id="wifiPassInput" value="${esc(wifiPassDraft)}">
          <button type="button" class="pw-toggle" id="wifiPassEye" title="Показать пароль">🔒</button>
        </div>
        <button type="button" class="wifi-pass-btn" id="wifiPassDef" title="Пароль по умолчанию 12341234">!</button>
        <button type="button" class="wifi-pass-btn" id="wifiPassPick" title="Взять пароль из проектов или устройств">📁</button>
      </div>
    </div>
    <div class="wifi-ap-note">🔒 — показать/скрыть пароль · «!» — пароль по умолчанию 12341234 · 📁 — взять из проектов/устройств</div>
    <div class="modal-actions">
      <button id="wifiPassBack">← К сетям</button>
      <button class="btn-primary" id="wifiPassOk">Подключиться</button>
    </div>`);
  const input = document.getElementById('wifiPassInput');
  document.getElementById('wifiPassEye').onclick = (e) => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    e.currentTarget.textContent = show ? '🔓' : '🔒';
    e.currentTarget.title = show ? 'Скрыть пароль' : 'Показать пароль';
    input.focus();
  };
  document.getElementById('wifiPassDef').onclick = () => { input.value = '12341234'; input.focus(); };
  document.getElementById('wifiPassPick').onclick = () => showWifiPickModal(input.value);
  document.getElementById('wifiPassBack').onclick = () => showWifiApModal(true);
  document.getElementById('wifiPassOk').onclick = () => doWifiConnect(input.value);
  input.addEventListener('keydown', (e) => { if(e.key === 'Enter') doWifiConnect(input.value); });
  input.focus();
}

// Выбор пароля из существующих: проекты (myProfile.json) и устройства (settings.json)
function showWifiPickModal(draft){
  wifiPassDraft = (typeof draft === 'string') ? draft : '';
  showModal(`<h3>📁 Пароли из проектов и устройств</h3>
    <div class="wifi-pick-list" id="wifiPickList"><div class="wifi-ap-empty">Загрузка…</div></div>
    <div class="modal-actions">
      <button id="wifiPickBack">← Назад</button>
    </div>`);
  document.getElementById('wifiPickBack').onclick = () => showWifiPassModal(wifiPassDraft);
  fetch('/api/devices/wifi/passwords')
    .then(r => r.json())
    .then(d => { wifiPickData = d; renderWifiPickList(); })
    .catch(() => {
      const box = document.getElementById('wifiPickList');
      if(box) box.innerHTML = '<div class="wifi-ap-empty">Не удалось загрузить список паролей</div>';
    });
}

function renderWifiPickList(){
  const box = document.getElementById('wifiPickList');
  if(!box || !wifiPickData) return;
  wifiPickData._items = [];        // плоский список строк — индексы для data-idx
  let html = '';
  // PlatformIO (корневой myProfile.json) — всегда первой строкой, ДО групп
  const pio = wifiPickData.platformio;
  if(pio && typeof pio === 'object') html += wifiPickRowHtml(pio);
  for(const [title, items] of [['📁 Проекты', wifiPickData.projects || []],
                               ['💾 Устройства', wifiPickData.devices || []]]){
    if(!items.length) continue;
    html += `<div class="wifi-pick-group">${title}</div>`;
    for(const it of items) html += wifiPickRowHtml(it);
  }
  if(!wifiPickData._items.length)
    html = '<div class="wifi-ap-empty">Ни в проектах, ни в устройствах AP-сетей не найдено</div>';
  box.innerHTML = html;
  box.onclick = (e) => {
    const row = e.target.closest('.wifi-ap-item');
    if(!row || row.dataset.idx === undefined) return;
    const it = wifiPickData._items[+row.dataset.idx];
    showWifiPassModal(it ? (it.pass || '') : wifiPassDraft);   // подстановка и возврат
  };
}

function wifiPickRowHtml(it){
  const idx = wifiPickData._items.length;
  wifiPickData._items.push(it);
  return `<div class="wifi-ap-item" data-idx="${idx}" title="Подставить этот пароль">
        <div><div class="wifi-ap-ssid">${esc(it.label || '')}</div>
        <div class="wifi-ap-sub">apssid: ${esc(it.ssid || '—')} · appass: ${esc(it.pass || '—')}</div></div></div>`;
}

// Возврат в домашнюю сеть (сохранённый профиль): панель выйдет из AP модуля
async function returnToHomeNetwork(){
  const home = (wifiState && wifiState.home) || {};
  if(!home.ssid){ toast('Домашняя сеть неизвестна — панель ещё не была в обычной сети', 'error'); return; }
  try{
    const r = await fetch('/api/devices/wifi/return', {method:'POST'});
    const d = await r.json().catch(() => null);
    if(!r.ok || !d || d.success === false){
      toast((d && d.error) || 'Не удалось вернуться в домашнюю сеть', 'error');
      return;
    }
    wifiConnectWasRunning = true;
    toast(`Возврат в сеть «${home.ssid}»…`, 'info');
    startWifiConnectPoll();
    renderWifiApModal();
  }catch(_){ toast('Ошибка запроса возврата в домашнюю сеть', 'error'); }
}

// Во время подключения состояние опрашивается чаще, чем раз в минуту по SSE
function startWifiConnectPoll(){
  if(wifiConnectPoll) return;
  wifiConnectPoll = setInterval(async () => {
    try{
      const r = await fetch('/api/devices/wifi');
      if(r.ok) onWifiState(await r.json());
    }catch(_){}
  }, 1500);
}

function stopWifiConnectPoll(){
  if(wifiConnectPoll){ clearInterval(wifiConnectPoll); wifiConnectPoll = null; }
}

// Завершение смены сети: итог — в тост, и сразу обновляем список устройств
function handleWifiConnect(c){
  const running = !!c.running;
  if(wifiConnectWasRunning && !running){
    stopWifiConnectPoll();
    if(c.error) toast('WiFi: ' + c.error, 'error');
    else if(c.mode === 'return') toast(`Панель вернулась в домашнюю сеть «${c.ssid || ''}»`, 'success');
    else if(c.result) toast(`Устройство «${dispDeviceName(c.result.name)}» добавлено (${c.result.ip})`, 'success');
    else toast('Подключение к WiFi выполнено', 'success');
    connectDevicesStream();   // подтягиваем свежий список устройств
  }
  wifiConnectWasRunning = running;
}
// ==================== Сканирование сети / добавление по IP ====================
let scanStreamSource = null;
let scanBtnState = null;   // {btn, original} — для разблокировки кнопки 🔍 после отмены

function scanNetwork(btn){
  if(btn && btn.disabled) return;
  const original = btn ? btn.textContent : '';
  if(btn) btn.disabled = true;
  scanBtnState = {btn, original};
  
  // Загружаем список интерфейсов
  fetch('/api/devices/interfaces')
    .then(r=>r.json())
    .then(d=>{
      if(!d || !d.success || !d.interfaces.length){
        toast('Нет доступных сетевых интерфейсов', 'error');
        finishScanProgress();
        return;
      }
      showInterfaceSelectModal(d.interfaces);
    })
    .catch(()=>{
      toast('Ошибка загрузки интерфейсов', 'error');
      finishScanProgress();
    });
}

// Разблокирует кнопку 🔍 (после отмены выбора интерфейса)
function releaseScanBtn(){
  const st = scanBtnState;
  scanBtnState = null;
  if(st && st.btn){ st.btn.disabled = false; st.btn.textContent = st.original; }
}

function showInterfaceSelectModal(interfaces){
  let html = `<h3>🔍 Сканирование сети</h3>
    <p style="font-size:12px;color:var(--muted);margin:8px 0">Выберите сетевой интерфейс для сканирования:</p>
    <div class="scan-host-list" id="interfaceList">`;
  
  // Кнопка "Сканировать все"
  html += `<div class="device-item interface-item" data-ip="__all__" style="cursor:pointer; background:rgba(74,144,217,0.1);">
      <span style="flex:1">📡 Сканировать все подсети</span>
      <span style="font-size:11px;color:var(--accent)">→ все интерфейсы</span>
    </div>`;
  
  for(let i = 0; i < interfaces.length; i++){
    const ifc = interfaces[i];
    const isPrivate = isPrivateIP(ifc.ip);
    const typeIcon = isPrivate ? '🏠' : '🌐';
    const typeLabel = isPrivate ? 'локальная' : 'внешняя';
    html += `<div class="device-item interface-item" data-ip="${esc(ifc.ip)}" style="cursor:pointer">
      <span style="flex:1">${esc(ifc.label)}</span>
      <span style="font-size:11px;color:var(--muted)">${typeIcon} ${typeLabel}</span>
    </div>`;
  }
  
  html += `</div>
    <div class="modal-actions">
      <button onclick="closeModal();releaseScanBtn();">Отмена</button>
    </div>`;
  
  showModal(html);
  
  // Делегирование событий — вешаем один обработчик на контейнер.
  // Подсветка выбора не нужна: hover-эффект есть из CSS, клик сразу запускает скан.
  const listEl = document.getElementById('interfaceList');
  if(listEl){
    listEl.addEventListener('click', (e) => {
      const item = e.target.closest('.interface-item');
      if(!item) return;
      // Выбор сделан — ссылка на кнопку больше не нужна
      scanBtnState = null;
      startScanFromInterface(item.dataset.ip);
    });
  }
}

function isPrivateIP(ip){
  try{
    const parts = ip.split('.').map(Number);
    if(parts.length !== 4) return false;
    // 10.0.0.0/8
    if(parts[0] === 10) return true;
    // 172.16.0.0/12
    if(parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    // 192.168.0.0/16
    if(parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }catch(_){
    return false;
  }
}

function startScanFromInterface(subnet){
  if(!subnet) return;
  
  // Закрываем модалку выбора и показываем прогресс
  closeModal();
  showScanProgressModal();
  
  fetch('/api/devices/scan', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({subnet: subnet}),
  })
    .then(r=>r.json())
    .then(d=>{
      if(!d || !d.success){
        toast((d && d.error) || 'Не удалось запустить сканирование', 'error');
        finishScanProgress();
        return;
      }
      openScanStream();
    })
    .catch(()=>{
      toast('Ошибка сканирования сети', 'error');
      finishScanProgress();
    });
}

function showScanProgressModal(){
  const ac = modalAutoClose.scan ? 'checked' : '';
  showModal(`<h3>🔍 Сканирование сети</h3>
    <div class="progress-wrap">
      <div class="progress-track"><div class="progress-fill" id="scanProgressFill"></div></div>
      <div class="progress-label" id="scanProgressLabel">Определение подсети...</div>
    </div>
    <div class="scan-host-list" id="scanHosts"><div class="scan-empty">Ожидание данных...</div></div>
    <div style="display:flex;align-items:center;gap:6px;margin:4px 0 10px">
      <input type="checkbox" id="scanAutoClose" ${ac} onchange="modalAutoClose.scan=this.checked">
      <label for="scanAutoClose" style="font-size:12px">Закрыть после окончания</label>
    </div>
    <div class="modal-actions"><button id="scanCloseBtn" disabled title="Дождитесь завершения сканирования" onclick="closeModal()">Закрыть</button></div>`);
  noCloseOverlay = true;
  saveModalProc({type:'scan', autoClose: !!modalAutoClose.scan});
}

function openScanStream(){
  if(scanStreamSource) scanStreamSource.close();
  const es = new EventSource('/api/devices/scan/stream');
  scanStreamSource = es;
  es.onmessage = (e)=>{
    let st; try{ st = JSON.parse(e.data); }catch(_){ return; }
    updateScanProgress(st);
    if(!st.running){
      es.close();
      if(scanStreamSource === es) scanStreamSource = null;
      finishScanProgress(st);
    }
  };
  es.onerror = ()=>{
    es.close();
    if(scanStreamSource === es) scanStreamSource = null;
    finishScanProgress();
  };
}

function renderScanHosts(devices, emptyMsg){
  const hosts = document.getElementById('scanHosts');
  if(!hosts) return;
  const list = (devices || []);
  hosts.innerHTML = list.length
    ? list.map(x=>`<div>🟢 ${esc(dispDeviceName(x.name))} (${x.ip})</div>`).join('')
    : `<div class="scan-empty">${emptyMsg}</div>`;
}

function updateScanProgress(st){
  const fill = document.getElementById('scanProgressFill');
  if(fill && st.total){
    const pct = Math.min(100, Math.round((st.done / st.total) * 100));
    fill.style.width = pct + '%';
  }
  const label = document.getElementById('scanProgressLabel');
  if(label){
    label.textContent = `Проверено ${st.done || 0} из ${st.total || 0} адресов. Найдено устройств: ${(st.found||[]).length}`;
  }
  if(st.found && st.found.length) renderScanHosts(st.found, '');
}

function finishScanProgress(st){
  st = st || {};
  const btn = document.getElementById('scanNetBtn');
  if(btn) btn.disabled = false;
  const closeBtn = document.getElementById('scanCloseBtn');
  if(closeBtn) closeBtn.disabled = false;
  const fill = document.getElementById('scanProgressFill');
  if(fill) fill.style.width = '100%';
  const label = document.getElementById('scanProgressLabel');
  if(label){
    if(st.error) label.textContent = 'Ошибка: ' + st.error;
    else label.textContent = `Готово. Проверено ${st.done || 0} адресов. Найдено и добавлено устройств: ${(st.found||[]).length}`;
  }
  renderScanHosts(st.found, 'IoTManager-устройства не найдены');
  const found = st.found || [];
  if(st.error) toast(st.error, 'error');
  else if(found.length) toast(`Найдено устройств: ${found.length} — ${found.map(x=>dispDeviceName(x.name)).join(', ')}`, 'success');
  else toast('Сканирование завершено. Устройств не найдено.', 'info');
  clearModalProc();
  // Автозакрытие
  if(modalAutoClose.scan) closeModal();
}

function showAddDeviceModal(){
  showModal(`
    <h3>➕ Добавить устройство по IP</h3>
    <div class="form-row"><label>IP-адрес:</label><input type="text" id="addDevIp" placeholder="192.168.1.100" autocomplete="off"></div>
    <p style="font-size:12px;color:var(--muted);margin:4px 0">Устройство будет проверено по /devlist.json (IoTmanager). Настоящее имя подхватится автоматически.</p>
    <div class="modal-actions"><button title="Закрыть" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Добавить устройство" onclick="addDeviceByIp()">Добавить</button></div>`);
  setTimeout(()=>document.getElementById('addDevIp')?.focus(), 50);
  document.getElementById('addDevIp').addEventListener('keydown', (e)=>{
    if(e.key === 'Enter') addDeviceByIp();
  });
}

function addDeviceByIp(){
  const ip = (document.getElementById('addDevIp') || {}).value || '';
  if(!ip.trim()){
    toast('Введите IP-адрес', 'error');
    return;
  }
  fetch('/api/devices/add', {
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ip: ip.trim()}),
  })
    .then(r=>r.json())
    .then(d=>{
      if(d && d.success){
        closeModal();
        toast(`Устройство добавлено: ${dispDeviceName(d.device.name)} (${d.device.ip})`, 'success');
      }else{
        toast((d && d.error) || 'Не удалось добавить устройство', 'error');
      }
    })
    .catch(()=>toast('Ошибка при добавлении устройства', 'error'));
}

// ==================== Device manager ====================
let activeDevice = null;            // {ip, name, online}
let deviceEditors = {
  ram: {path:null, original:''},
  fs:  {path:null, original:''},
};

// Запоминание выбранного файла в «🗂️ Файловая система FS» (в рамках сессии):
// при переходе на другое устройство/проект выбор сохраняется, при возврате файл
// выбирается автоматически. Ключ — устройство (ключ/ip) или проект (категория/имя).
const rememberedFsFile = new Map();

function fsRememberKey(){
  if(activeDevice) return 'device:' + (activeDevice.key || activeDevice.ip);
  if(currentProject) return 'project:' + currentProject.category + '/' + currentProject.name;
  return null;
}

function rememberFsFile(key, path){
  if(!key || !path) return;
  rememberedFsFile.set(key, path);
}

function forgetFsFile(key){
  if(key) rememberedFsFile.delete(key);
}

function selectDevice(key, ip, name, online, net){
  activeDevice = {key, ip, name, online, net: net || (online ? 'green' : 'grey')};
  deviceEditors = {ram:{path:null,original:''}, fs:{path:null,original:''}};
  // Скрываем верхний тулбар, выбор платформы и датчики, пока открыт менеджер устройства
  const tb = document.querySelector('.topbar');
  if(tb) tb.style.display = 'none';
  document.getElementById('topProjectName').textContent = `💡 ${dispName(name)}`;
  document.getElementById('platformSelectWrap').style.display = 'none';
  document.getElementById('gaugeBar').style.display = 'none';
  document.getElementById('gaugeBarRam').style.display = 'none';
  document.getElementById('gaugeBarFs').style.display = 'none';
  renderDeviceManager();
  loadTree('ram');
  loadTree('fs');
}

function openDeviceWeb(){
  if(!activeDevice || !activeDevice.ip){
    toast('IP устройства не найден', 'warning');
    return;
  }
  // Открываем веб-страницу устройства в новой вкладке браузера
  window.open('http://' + activeDevice.ip, '_blank', 'noopener');
}

async function exitDevice(skipConfirm){
  // Выход закрывает редакторы RAM/FS (и панель проекта с её редактором FS).
  // skipConfirm — вызов после удаления активного устройства: его файлы уже
  // удалены, сохранять некуда, а правки теряются вместе с папкой осознанно.
  if(!skipConfirm && !await confirmLeaveEditors()) return;
  activeDevice = null;
  clearSidebarSelection();
  document.getElementById('topProjectName').textContent = 'Проект не выбран';
  document.getElementById('platformSelectWrap').style.display = 'none';
  document.getElementById('gaugeBar').style.display = 'none';
  document.getElementById('gaugeBarRam').style.display = 'none';
  document.getElementById('gaugeBarFs').style.display = 'none';
  if(currentProject){
    // переоткрываем проект — восстановит тулбар, платформы, датчики и контент.
    // Правки уже проверены выше — openProject без повторной модалки.
    openProject(currentProject.category, currentProject.name, true);
  } else {
    const tb = document.querySelector('.topbar');
    if(tb) tb.style.display = '';
    document.getElementById('content').innerHTML =
      '<div class="empty-state"><h2>Добро пожаловать в MagicIoTm</h2><p>Создайте или выберите проект для начала работы</p></div>';
  }
}

function renderDeviceManager(){
  const el = document.getElementById('content');
  if(!el) return;
  el.innerHTML = `
  <div class="devmgr">
    <div class="devmgr-top">
      <span class="devmgr-title"><span class="device-status ${activeDevice.net || (activeDevice.online?'green':'grey')}" title="${activeDevice.online?'Online':'Нет отклика'}"></span>${esc(dispDeviceName(activeDevice.name))}<span class="devmgr-ip">${esc(activeDevice.ip || '')}</span><button class="btn-sm" style="margin-left:6px" onclick="openDeviceWeb()" title="Открыть веб-страницу устройства">🌐</button><button class="btn-sm" style="margin-left:4px" onclick="rebootActiveDevice()" title="Перезагрузить устройство">🔁</button></span>
      <div class="devmgr-top-actions">
        <button class="btn-sm" onclick="reloadDeviceTrees()" title="Обновить деревья">🔄</button>
      </div>
    </div>
    <div class="devmgr-panels">
      <div class="devmgr-panel">
        <div class="devmgr-panel-head">
          <span class="devmgr-panel-title">Файлы из RAM по WebSockets</span>
          <button class="btn-sm" onclick="fetchRam()" title="Получить файлы с устройства">⤵ Получить файлы</button>
        </div>
        <div class="devmgr-panel-body">
          <div class="devmgr-tree" id="ramTree" onclick="onTreeClick(event)"><div class="empty-state" style="padding:12px">Файлы не загружены</div></div>
          <div class="devmgr-editor">
            <div class="devmgr-editor-head">
              <div class="file-title">
                <span class="file-name" id="ramFileName">— не выбран файл —</span>
                <span class="file-size" id="ramFileSize"></span>
              </div>
              <button class="btn-sm" id="ramCheckBtn" style="display:none" onclick="checkScenarioLoops('ram')" title="Проверка: зацикливание, скобки, if/then/else, переменные">🔍 Проверка</button>
              <button class="btn-sm" id="ramPushBtn" onclick="saveFile('ram')" disabled title="Выберите файл">💾 Сохранить</button>
            </div>
            <div class="devmgr-code">
              <div class="devmgr-lines" id="ramLines"></div>
              <div class="devmgr-code-editor" id="ramCodeEditor">
                <pre class="devmgr-hl" id="ramHl"></pre>
                <textarea id="ramEditor" class="devmgr-textarea" spellcheck="false" wrap="off" oninput="onEditorInput('ram')" onscroll="onEditorScroll('ram')" onclick="onEditorCaret('ram')" onkeyup="onEditorCaret('ram')" onselect="onEditorCaret('ram')" placeholder="Выберите файл"></textarea>
              </div>
              <div class="devmgr-check" id="ramCheck">
                <div class="devmgr-check-head">
                  <span class="devmgr-check-title">Результаты проверки</span>
                  <button class="devmgr-check-close" title="Закрыть" onclick="closeCheck('ram')">✕</button>
                </div>
                <div class="devmgr-check-body" id="ramCheckBody"></div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="devmgr-panel">
        <div class="devmgr-panel-head">
          <span class="devmgr-panel-title">Файлы из файловой системы</span>
          <button class="btn-sm" id="fsFetchOneBtn" onclick="fetchFsFile()" title="Получить выбранный файл с устройства">⤵ Получить этот файл</button>
          <button class="btn-sm" onclick="fetchFs()" title="Получить файлы из FS устройства">⤵ Получить файлы</button>
        </div>
        <div class="devmgr-panel-body">
          <div class="devmgr-tree" id="fsTree" onclick="onTreeClick(event)"><div class="empty-state" style="padding:12px">Раздел FS пуст</div></div>
          <div class="devmgr-editor">
            <div class="devmgr-editor-head">
              <div class="file-title">
                <span class="file-name" id="fsFileName">— не выбран файл —</span>
                <span class="file-size" id="fsFileSize"></span>
              </div>
              <button class="btn-sm" id="fsCheckBtn" style="display:none" onclick="checkScenarioLoops('fs')" title="Проверка: зацикливание, скобки, if/then/else, переменные">🔍 Проверка</button>
              <button class="btn-sm" id="fsSaveBtn" onclick="saveFile('fs')" disabled title="Сохранить файл локально">💾 Сохранить</button>
            </div>
            <div class="devmgr-code">
              <div class="devmgr-lines" id="fsLines"></div>
              <div class="devmgr-code-editor" id="fsCodeEditor">
                <pre class="devmgr-hl" id="fsHl"></pre>
                <textarea id="fsEditor" class="devmgr-textarea" spellcheck="false" wrap="off" oninput="onEditorInput('fs')" onscroll="onEditorScroll('fs')" onclick="onEditorCaret('fs')" onkeyup="onEditorCaret('fs')" onselect="onEditorCaret('fs')" placeholder="Выберите файл"></textarea>
              </div>
              <div class="devmgr-check" id="fsCheck">
                <div class="devmgr-check-head">
                  <span class="devmgr-check-title">Результаты проверки</span>
                  <button class="devmgr-check-close" title="Закрыть" onclick="closeCheck('fs')">✕</button>
                </div>
                <div class="devmgr-check-body" id="fsCheckBody"></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

// ==================== Загрузка сохранённого config.json ====================
// config.json берётся из сохранённой папки — той же, где лежит проверяемый
// scenario.txt (RAM/FS устройства на диске панели или data_svelte проекта),
// поэтому проверкам не нужно ни подключение устройства, ни его выбор.
// [DEPRECATED] прямые вызовы заменены на fetchConfigItems (возвращает null,
// если файл загрузить не удалось) — функция оставлена для совместимости.
async function fetchConfigFromDevice(section, deviceKey, configPath = 'config.json'){
  const items = (await fetchConfigItems(section, deviceKey, configPath)) || [];
  const ids = new Set();
  for(const item of items){
    if(item && typeof item === 'object' && item.id){
      ids.add(String(item.id));
    }
  }
  return Array.from(ids);
}

// Сырой список элементов config.json (id + subtype) из сохранённой папки
// (RAM/FS устройства на диске панели) или из data_svelte проекта.
// Возвращает null, если файл загрузить не удалось (нет файла/папки), [] — если файл пуст.
async function fetchConfigItems(section, deviceKey, configPath){
  try{
    // Для секции проекта config.json берём из data_svelte проекта
    if(section === 'pfs'){
      if(!currentProject) return null;
      const pr = await fetch(`/api/projects/${encodeURIComponent(currentProject.category)}/${encodeURIComponent(currentProject.name)}/file/fs?path=${encodeURIComponent(configPath)}`);
      const pd = await pr.json();
      if(!pd.success || !pd.content) return null;
      const pitems = JSON.parse(pd.content);
      return Array.isArray(pitems) ? pitems : [];
    }
    const r = await fetch(`/api/device/${encodeURIComponent(deviceKey)}/file/${section}?path=${encodeURIComponent(configPath)}`);
    const d = await r.json();
    if(!d.success || !d.content) return null;
    const items = JSON.parse(d.content);
    return Array.isArray(items) ? items : [];
  }catch(e){
    return null;
  }
}

// Ручной пинг устройства через сервер (ICMP). Возвращает true, если хост ответил.
async function pingDevice(key){
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(key)}/ping`, {method:'POST'});
    const d = await r.json();
    return !!(d.success && d.online);
  }catch(e){ return false; }
}

// Перед «⤵ Получить файлы/этот файл»: если устройство «не в сети» — сначала пинг;
// при неудаче сообщение и отмена (вместо долгого зависания на WS/HTTP-таймауте).
async function ensureDeviceReachable(){
  if(!activeDevice) return false;
  if(activeDevice.online) return true;
  const ok = await pingDevice(activeDevice.key || activeDevice.ip);
  if(ok){ activeDevice.online = true; return true; }
  toast(`Устройство «${dispDeviceName(activeDevice.name)}» не в сети (ping не отвечает)`, 'warning');
  return false;
}

async function fetchRam(){
  if(!activeDevice) return;
  if(!await ensureDeviceReachable()) return;
  showFetchProgress('ram');
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/fetch/ram`, {method:'POST'});
    const d = await r.json();
    if(!d.success){ updateFetchProgress(d.error || 'Ошибка запуска', 0); toast(d.error || 'Ошибка', 'error'); return; }
    const result = await waitFetchDone('ram');
    if(result && result.success){ loadTree('ram'); toast(`Получено файлов RAM: ${(result.files || []).length}`, 'success'); }
    else toast((result && result.error) || 'Ошибка получения файлов', 'error');
  }catch(e){
    updateFetchProgress('Ошибка связи с сервером', 0);
    toast('Ошибка связи с сервером', 'error');
  }
}

async function fetchFs(){
  if(!activeDevice) return;
  if(!await ensureDeviceReachable()) return;
  showFetchProgress('fs');
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/fetch/fs`, {method:'POST'});
    const d = await r.json();
    if(!d.success){ updateFetchProgress(d.error || 'Ошибка запуска', 0); toast(d.error || 'Ошибка', 'error'); return; }
    const result = await waitFetchDone('fs');
    if(result && result.success){ loadTree('fs'); toast(`Получено файлов FS: ${(result.files || []).length}`, 'success'); }
    else toast((result && result.error) || 'Ошибка получения файлов', 'error');
  }catch(e){
    updateFetchProgress('Ошибка связи с сервером', 0);
    toast('Ошибка связи с сервером', 'error');
  }
}

// Получить с устройства только выбранный файл FS (без обхода всего раздела).
// Файл сохраняется в папку устройства (FS), затем дерево обновляется.
async function fetchFsFile(){
  if(!activeDevice) return;
  const ed = deviceEditors.fs;
  const path = ed && ed.path;
  if(!path){ toast('Сначала выберите файл в дереве FS', 'warning'); return; }
  // Полученный файл заменит содержимое редактора — при несохранённых правках модалка
  if(!await confirmLeaveEditors(['fs'])) return;
  if(!await ensureDeviceReachable()) return;
  const btn = document.getElementById('fsFetchOneBtn');
  if(btn) btn.disabled = true;
  try{
    const r = await fetch(`/api/device/${encodeURIComponent(activeDevice.key || activeDevice.ip)}/fetch/fs/file`, {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({path})
    });
    const d = await r.json();
    if(d.success){
      toast(`Получен файл: ${d.path || path}`, 'success');
      loadTree('fs');
      selectFile('fs', path);
    }
    else toast(d.error || 'Ошибка получения файла', 'error');
  }catch(e){
    toast('Ошибка связи с сервером', 'error');
  }
  finally{
    if(btn) btn.disabled = false;
  }
}

let fetchPollTimer = null;

function showFetchProgress(section){
  const title = section === 'ram' ? 'Получение файлов RAM' : 'Получение файлов FS';
  const ac = modalAutoClose.fetch ? 'checked' : '';
  showModal(`<h3>⤵ ${title}</h3>
    <div class="progress-wrap">
      <div class="progress-track"><div class="progress-fill" id="fetchProgressFill"></div></div>
      <div class="progress-label" id="fetchProgressLabel">Подключение к устройству...</div>
    </div>
    <div style="display:flex;align-items:center;gap:6px;margin:4px 0 10px">
      <input type="checkbox" id="fetchAutoClose" ${ac} onchange="modalAutoClose.fetch=this.checked">
      <label for="fetchAutoClose" style="font-size:12px">Закрыть после окончания</label>
    </div>
    <div class="modal-actions"><button id="fetchCloseBtn" disabled title="Дождитесь завершения получения файлов" onclick="closeModal()">Закрыть</button></div>`);
  noCloseOverlay = true;
  const fill = document.getElementById('fetchProgressFill');
  if(fill) fill.style.width = '2%';
}

function updateFetchProgress(label, pct){
  const fill = document.getElementById('fetchProgressFill');
  const lb = document.getElementById('fetchProgressLabel');
  if(fill) fill.style.width = Math.max(0, Math.min(100, Math.round(pct))) + '%';
  if(lb) lb.textContent = label;
}

function waitFetchDone(section, keyOpt){
  return new Promise(resolve => {
    const devKey = keyOpt || (activeDevice && (activeDevice.key || activeDevice.ip));
    const poll = async () => {
      try{
        const r = await fetch(`/api/device/${encodeURIComponent(devKey || '')}/fetch/${section}/status`);
        const d = await r.json();
        if(!d.success){
          // Разблокируем кнопку «Закрыть» при ошибке
          const closeBtn = document.getElementById('fetchCloseBtn');
          if(closeBtn) closeBtn.disabled = false;
          // Автозакрытие при ошибке
          if(modalAutoClose.fetch) closeModal();
          clearModalProc();
          resolve(d);
          return;
        }
        if(d.stage === 'running'){
          if(d.total > 0){
            updateFetchProgress(`Скачивание: ${d.name || ''} (${d.done}/${d.total})`, (d.done / d.total) * 100);
          } else {
            updateFetchProgress(d.name || 'Перечисление файлов...', 4);
          }
          fetchPollTimer = setTimeout(poll, 300);
        } else {
          updateFetchProgress(`Готово: получено файлов ${(d.files || []).length}`, 100);
          // Разблокируем кнопку «Закрыть»
          const closeBtn = document.getElementById('fetchCloseBtn');
          if(closeBtn) closeBtn.disabled = false;
          clearModalProc();
          resolve(d);
          // Автозакрытие
          if(modalAutoClose.fetch) closeModal();
        }
      }catch(e){
        updateFetchProgress('Ошибка связи с сервером', 0);
        const closeBtn = document.getElementById('fetchCloseBtn');
        if(closeBtn) closeBtn.disabled = false;
        // Автозакрытие при ошибке
        if(modalAutoClose.fetch) closeModal();
        clearModalProc();
        resolve({success:false, error:'Ошибка связи с сервером'});
      }
    };
    fetchPollTimer = setTimeout(poll, 200);
  });
}

function reloadDeviceTrees(){
  loadTree('ram');
  loadTree('fs');
}

async function rebootActiveDevice(){
  if(!activeDevice){ toast('Сначала выберите устройство','error'); return; }
  const key = activeDevice.key || activeDevice.ip;
  if(!key){ toast('У устройства нет ключа/IP','error'); return; }
  await rebootDevice(key);
}
