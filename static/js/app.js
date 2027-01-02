
// ==================== State ====================
let configData = null;
let currentProject = null;
let collapsedCats = new Set();
let projectAbout = {};
let moduleCompat = {};

// Состояние галочки «Закрыть после окончания» для каждой модалки
let modalAutoClose = { scan: false, fetch: false };
// Флаг: не закрывать модалку по клику на оверлей
let noCloseOverlay = false;

// Состояние выполняющегося фонового процесса (модалка с прогрессом),
// которое должно пережить перезагрузку страницы. Сервер продолжает выполнять
// действие (сборку, OTA, замер, сканирование, загрузку файлов, подключение
// к WiFi) независимо от страницы, поэтому модалка с прогрессом восстанавливается
// из localStorage и продолжает показывать процесс.
const LS_MODAL_PROC = 'magicIoTm_modal_proc';
let modalProc = null; // {type, ...} — описание активного процесса

function saveModalProc(state){
  modalProc = state;
  try{ localStorage.setItem(LS_MODAL_PROC, JSON.stringify(state)); }catch(_){}
  // Запасной канал: localStorage на файловых/приватных origin может оказаться
  // недоступен или не успеть синхронизироваться при немедленной перезагрузке.
  try{ sessionStorage.setItem(LS_MODAL_PROC, JSON.stringify(state)); }catch(_){}
}
function clearModalProc(){
  modalProc = null;
  try{ localStorage.removeItem(LS_MODAL_PROC); }catch(_){}
  try{ sessionStorage.removeItem(LS_MODAL_PROC); }catch(_){}
}

// ==================== Ширина дерева (сайдбара) ====================
// Разделитель между деревом и основной областью: перетаскивание мышью,
// ширина запоминается в localStorage и восстанавливается при загрузке
(function(){
  const resizer = document.getElementById('sidebarResizer');
  const sidebar = document.querySelector('.sidebar');
  const MIN_W = 180, LS_KEY = 'magicIoTm_sidebar_w';
  const saved = parseInt(localStorage.getItem(LS_KEY), 10);
  if (saved >= MIN_W && saved <= window.innerWidth * 0.6) sidebar.style.width = saved + 'px';
  let dragging = false;
  resizer.addEventListener('mousedown', (e) => {
    dragging = true;
    resizer.classList.add('active');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });
  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    // Ограничение: не уже 180px и не шире 60% окна
    const max = Math.round(window.innerWidth * 0.6);
    sidebar.style.width = Math.min(Math.max(e.clientX, MIN_W), max) + 'px';
  });
  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    resizer.classList.remove('active');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    localStorage.setItem(LS_KEY, String(sidebar.offsetWidth));
  });
})();

// ==================== Модалка процесса: восстановление после перезагрузки ====================
async function restoreModalProc(){
  let saved = null;
  try{ saved = JSON.parse(localStorage.getItem(LS_MODAL_PROC) || sessionStorage.getItem(LS_MODAL_PROC) || 'null'); }catch(_){ return; }
  if(!saved) return;
  try{
    switch(saved.type){
      case 'scan':  restoreScanProc(saved);  break;
      case 'fetch': restoreFetchProc(saved);  break;
      case 'build': restoreBuildProc(saved);  break;
      case 'measure': restoreMeasureProc(saved); break;
      case 'ota':   restoreOtaProc(saved);   break;
      case 'wifi':  restoreWifiProc(saved);  break;
      default: clearModalProc();
    }
  }catch(e){
    console.warn('magicIoTm: не удалось восстановить модалку процесса', e);
    clearModalProc();
  }
}

async function restoreScanProc(saved){
  showScanProgressModal();
  const cb = document.getElementById('scanAutoClose');
  if(cb) cb.checked = !!saved.autoClose;
  openScanStream(); // сервер отдаст текущий/финальный снимок сканирования
}

async function restoreFetchProc(saved){
  const section = saved.section || 'fs';
  const key = saved.key || (activeDevice && (activeDevice.key || activeDevice.ip));
  if(!key){ clearModalProc(); return; }
  showFetchProgress(section);
  const cb = document.getElementById('fetchAutoClose');
  if(cb) cb.checked = !!saved.autoClose;
  await waitFetchDone(section, key); // опрашивает сервер и дорисовывает прогресс до конца
}

async function restoreBuildProc(saved){
  if(!currentProject){ clearModalProc(); return; }
  openBuildModal();
  document.getElementById('buildSub').textContent =
    'Проект: ' + (currentProject.name === 'PlatformIO' ? 'PlatformIO' : `${currentProject.category} / ${currentProject.name}`);
  const hbtn = document.querySelector('.btn-build');
  if(hbtn){ hbtn.disabled = true; hbtn.style.opacity = '0.5'; }
  buildStream = new EventSource('/api/build/stream');
  buildStream.addEventListener('log', e => appendBuildLog(JSON.parse(e.data).text));
  buildStream.addEventListener('step', e => {
    const d = JSON.parse(e.data);
    setBuildStep(d.id, d.status);
  });
  buildStream.addEventListener('done', e => {
    const d = JSON.parse(e.data);
    if(d.sizes) renderBuildSizes(d.sizes);
    renderSizeCheck(d);
    const msg = document.getElementById('buildSuccessMsg');
    msg.style.display = 'block';
    msg.textContent = '✅ Прошивка успешно собрана.';
    buildFinish();
    updateGauge();
    refreshUploadButtons();
  });
  buildStream.addEventListener('error', e => {
    const d = JSON.parse(e.data);
    let txt = 'Ошибка';
    if(d.step) txt += ' на шаге «' + (BUILD_STEPS.find(s=>s.id===d.step)?.name || '') + '»';
    if(d.error) txt += ': ' + d.error;
    document.getElementById('buildError').style.display = 'block';
    document.getElementById('buildError').textContent = '❌ ' + txt;
    buildFinish();
  });
  buildStream.addEventListener('finish', () => {
    if(buildStream){ buildStream.close(); buildStream = null; }
  });
  buildStream.onerror = () => {
    if(!buildDone){
      document.getElementById('buildError').style.display = 'block';
      document.getElementById('buildError').textContent =
        '⚠️ Соединение со сборкой потеряно. Если сборка ещё идёт, обновите страницу.';
    }
  };
}

async function restoreMeasureProc(saved){
  if(!currentProject){ clearModalProc(); return; }
  modalProc = saved;
  openMeasureModal();
  measureScope = saved.scope || 'profile';
  measureModulePath = saved.modulePath || '';
  measurePlatScope = saved.platScope || 'current';
  measurePlatform = saved.platform || '';
  const sub = document.getElementById('measureSub');
  if(sub) sub.textContent = saved.label || 'Замер размера…';
  // Восстанавливаем прогресс из сохранённого состояния, если есть
  if(saved && saved.type === 'measure'){
    if(saved.totalSteps !== undefined && saved.totalSteps !== null){
      measureTotalSteps = saved.totalSteps;
    }
    if(saved.doneSteps !== undefined && saved.doneSteps !== null){
      measureDoneSteps = saved.doneSteps;
    }
    if(saved.baselineSteps !== undefined && saved.baselineSteps !== null){
      measureBaselineSteps = saved.baselineSteps;
    }
    if(saved.baselineDone !== undefined && saved.baselineDone !== null){
      measureBaselineDone = saved.baselineDone;
    }
    if(saved.startedAt){
      measureRunStartTime = saved.startedAt;
    }
    if(saved.currentModule !== undefined && saved.currentModule !== null){
      measureCurrentModuleName = saved.currentModule;
    }
  }
  updateMeasureProgressUI();
  const mwrap = document.getElementById('measureProgressWrap');
  if(mwrap){ mwrap.style.display = ''; }
  setMeasureButton('Отмена', 'Прервать замер', true, abortMeasure);
  measureStream = new EventSource('/api/measure/stream');
  measureStream.addEventListener('log', e => {
    const text = JSON.parse(e.data).text;
    appendMeasureLog(text);
    parseMeasureProgress(text);
  });
  measureStream.addEventListener('done', async e => {
    let failed = false;
    try{ failed = !!(JSON.parse(e.data).failed); }catch(_){}
    const msg = document.getElementById('measureSuccessMsg');
    msg.style.display = 'block';
    msg.textContent = failed ? '✗ Замер завершился с ошибками.' : '✅ Замер размера завершён успешно.';
    msg.style.color = failed ? 'var(--danger)' : '#4caf50';
    measureFinish();
  });
  measureStream.addEventListener('error', e => {
    // Событие 'error' у EventSource приходит и при обрыве соединения
    // (например, перезагрузка страницы) — у него нет e.data. Замер на сервере
    // при этом продолжается, поэтому не завершаем его и не очищаем сохранённое
    // состояние модалки — после перезагрузки она восстановится.
    let d = null;
    try{ d = e.data ? JSON.parse(e.data) : null; }catch(_){}
    if(!d) return;
    document.getElementById('measureError').style.display = 'block';
    document.getElementById('measureError').textContent = '❌ Ошибка замера: ' + (d.error||'неизвестная ошибка');
    measureFinish();
  });
  measureStream.addEventListener('finish', () => {
    if(measureStream){ measureStream.close(); measureStream = null; }
  });
  measureStream.onerror = () => {
    // Обрыв SSE (в т.ч. при перезагрузке страницы) не завершает замер:
    // EventSource переподключится сам, а сохранённое состояние модалки
    // остаётся, чтобы страница снова могла восстановить её после перезагрузки.
    if(!measureDone){
      document.getElementById('measureError').style.display = 'block';
      document.getElementById('measureError').textContent = '⚠️ Соединение с замером потеряно. Идёт переподключение…';
    }
  };
}

async function restoreOtaProc(saved){
  if(!currentProject){ clearModalProc(); return; }
  otaDeviceKey = saved.deviceKey;
  openOtaModal(saved.label || 'OTA');
  initOtaSteps(saved.mode || 'firmware', saved.fsMethod || 'flash');
  startOtaStream();
}

async function restoreWifiProc(saved){
  if(saved.ssid) wifiSelected = {ssid: saved.ssid, secured: !!saved.secured};
  showWifiApModal(true); // connectWifiAntenna() уже запущен при инициализации и обновит модалку
}

// ==================== Init ====================
// Закрытие/обновление страницы при несохранённых правках — нативное окно
// браузера (модалка панели здесь недоступна: документ уже выгружается)
window.addEventListener('beforeunload', (e) => {
  if(dirtyEditorSections().length){
    e.preventDefault();
    e.returnValue = '';
  }
});

document.addEventListener('DOMContentLoaded', async () => {
  if (localStorage.getItem('magicIoTm_dark') === '1') document.body.classList.add('dark');
  loadProjects();
  connectDevicesStream();
  connectWifiAntenna();   // поиск AP-сетей модулей (кнопка 📶 в списке устройств)
  checkAppUpdate();
  loadAppVersion();
  checkEsptoolUpdate();
  checkPlatformio();
  // Открываем последний проект из истории (при отсутствии — PlatformIO)
  await restoreLastProject();
  // Восстановить модалку выполняющегося процесса после перезагрузки страницы
  await restoreModalProc();
  // Инициализация кнопок копирования из устройства
  updateCopyFromDeviceButton();
});

// Восстановление последнего открытого проекта при загрузке страницы:
// выделяет его в дереве и открывает без изменения истории
async function restoreLastProject(){
  let target = null;
  try{
    const r = await fetch('/api/projects/last');
    const d = await r.json();
    if(d.success && d.project) target = d.project;
  }catch(_){}
  if(target && target.name === 'PlatformIO'){
    await openProject(target.category || '_main_', 'PlatformIO', false, true);
  } else if(target && target.category && target.name){
    await openProject(target.category, target.name, false, true);
  } else {
    // Нет истории / проект удалён — по умолчанию PlatformIO
    await openProject('_main_', 'PlatformIO', false, true);
  }
}

// ==================== Theme ====================
function toggleTheme(){
  document.body.classList.toggle('dark');
  localStorage.setItem('magicIoTm_dark', document.body.classList.contains('dark')?'1':'0');
}

// ==================== Toast ====================
function toast(msg, type='info'){
  const c = document.getElementById('toastContainer');
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(()=>{t.style.opacity='0';setTimeout(()=>t.remove(),300)}, 3000);
}

// ==================== Проверка обновлений MagicIoTm и esptool ====================
async function fetchAppVersion(force){
  const response = await fetch('/api/app/update' + (force ? '?force=1' : ''));
  return response.json();
}

function formatAppVersion(version){
  if(!version) return '';
  const text = String(version).trim();
  if(!/\d/.test(text)) return '';
  return /^v/i.test(text) ? text : `v${text}`;
}

// Версия для текста сообщений: если в версии нет цифр (например, «main»),
// показываем её как есть, чтобы сообщение не оставалось с пустым местом.
function appVersionText(version){
  return formatAppVersion(version) || (version ? String(version).trim() : 'новой версии');
}

async function loadAppVersion(){
  try{
    const info = await fetchAppVersion();
    const el = document.getElementById('appVersion');
    if(el) el.textContent = formatAppVersion(info.current_version) || 'v?';
  }catch(_){ /* сервер недоступен */ }
}

async function checkAppUpdate(opts){
  const manual = !!(opts && opts.manual);
  const el = document.getElementById('appVersion');
  const initialText = el ? el.textContent : '';
  if(manual && el){
    if(el.classList.contains('checking')) return;
    el.classList.add('checking');
    el.textContent = 'Проверка...';
  }
  try{
    const info = await fetchAppVersion(manual);
    if(el){
      el.classList.remove('checking');
      el.textContent = formatAppVersion(info.current_version) || initialText || 'v?';
    }
    if(!info.success){
      toast('Не удалось проверить обновление: ' + (info.message || 'нет связи с сервером'), manual ? 'error' : 'warning');
      return;
    }
    if(info.latest_version && el){
      el.title = `Текущая: ${formatAppVersion(info.current_version)||'?'} · последняя: ${formatAppVersion(info.latest_version)}`;
    }
    if(!info.update_available){
      if(manual){
        if(info.latest_version && el) el.classList.remove('update-available');
        toast(info.latest_version
          ? `Установлена последняя версия (${formatAppVersion(info.current_version)})`
          : (info.message || 'Обновлений нет'), 'info');
      }
      return;
    }
    if(el) el.classList.add('update-available');
    const accepted = confirm(`Доступна новая версия MagicIoTm: ${formatAppVersion(info.latest_version)} (установлена: ${formatAppVersion(info.current_version) || 'неизвестна'}).\n\nУстановить обновление сейчас?`);
    if(!accepted){
      if(info.repository_url && confirm('Открыть репозиторий на GitHub?')) window.open(info.repository_url, '_blank', 'noopener');
      return;
    }
    toast('Установка обновления...');
    const result = await (await fetch('/api/app/update', {method:'POST'})).json();
    if(result.success){
      if(el){ el.classList.remove('update-available'); }
      const filesCount = Array.isArray(result.files) ? result.files.length : 0;
      const doneText = `Обновление до ${appVersionText(result.version)} установлено`
        + (filesCount ? ` (обновлено файлов: ${filesCount})` : '') + '.';
      const restart = confirm(`${doneText}\n\nПерезапустить приложение сейчас?`);
      if(restart){
        try{
          const r = await (await fetch('/api/app/restart', {method:'POST'})).json();
          if(r.success){
            toast('Приложение перезапускается...');
            const timer = setInterval(async ()=>{
              try{
                const info = await fetchAppVersion();
                if(info && info.success){
                  clearInterval(timer);
                  location.reload();
                }
              }catch(_){ /* сервер ещё не поднялся */ }
            }, 1500);
            return;
          }
        }catch(_){ /* перезапуск не запустился */ }
      }
      alert(`${doneText} Перезапустите приложение.`);
    }else alert(`Не удалось обновить приложение: ${result.error || 'неизвестная ошибка'}`);
  }catch(error){
    if(el){ el.classList.remove('checking'); el.textContent = initialText || 'v?'; }
    toast('Не удалось проверить обновление: ' + (error.message || 'ошибка сети'), manual ? 'error' : 'warning');
  }
}

function checkEsptoolUpdate(){
  fetch('/api/tools/esptool').then(r=>r.json()).then(d=>{
    if(d && d.needs_update && d.latest_version &&
       !localStorage.getItem('magicIoTm_esptool_skip_' + d.latest_version)){
      showModal(`<h3>🛠️ Обновление esptool</h3>
        <p style="font-size:13px;color:var(--text);margin:8px 0 16px">Доступна новая версия esptool: <b>${esc(d.latest_version)}</b> (текущая: ${esc(d.installed_version||'—')}). Обновить?</p>
        <div class="modal-actions">
          <button onclick="closeModal(); localStorage.setItem('magicIoTm_esptool_skip_${d.latest_version}','1')">Позже</button>
          <button id="esptoolUpdateBtn" title="Обновить esptool до последней версии">Обновить</button>
        </div>`);
      document.getElementById('esptoolUpdateBtn').addEventListener('click', async ()=>{
        closeModal();
        toast('Обновление esptool...');
        try{
          const rr = await fetch('/api/tools/esptool/update', {method:'POST'});
          const dd = await rr.json();
          toast(dd.success ? 'esptool обновлён' : ('Ошибка: '+(dd.error||'')), dd.success?'info':'error');
        }catch(e){ toast('Ошибка обновления esptool','error'); }
      });
    }
  }).catch(()=>{});
}

// ==================== Проверка PlatformIO на старте ====================
// В отличие от esptool, pio не ставится молча: панель показывает модалку
// и устанавливает только по согласию пользователя.
function checkPlatformio(){
  fetch('/api/tools/platformio').then(r=>r.json()).then(d=>{
    // Фоновая проверка на сервере ещё не завершилась — спросим позже
    if(d && d.last_checked == null){ setTimeout(checkPlatformio, 1500); return; }
    if(d && d.available===false && !localStorage.getItem('magicIoTm_pio_skip')){
      showModal(`<h3>🧰 PlatformIO не найден</h3>
        <p style="font-size:13px;color:var(--text);margin:8px 0 16px">Для сборки и прошивки нужен PlatformIO (pio). Панель может установить его автоматически в своё окружение — это займёт несколько минут. Установить?</p>
        <div class="modal-actions">
          <button onclick="closeModal(); localStorage.setItem('magicIoTm_pio_skip','1')">Позже</button>
          <button id="pioInstallBtn" title="Установить PlatformIO в окружение панели">Установить</button>
        </div>`);
      document.getElementById('pioInstallBtn').addEventListener('click', async ()=>{
        document.getElementById('pioInstallBtn').disabled = true;
        toast('Установка PlatformIO... это может занять несколько минут');
        try{
          const rr = await fetch('/api/tools/platformio/install', {method:'POST'});
          const dd = await rr.json();
          if(dd.success){
            closeModal();
            localStorage.removeItem('magicIoTm_pio_skip');
            toast('PlatformIO установлен: ' + esc(dd.status?.path || ''), 'info');
          }else{
            document.getElementById('pioInstallBtn').disabled = false;
            toast('Ошибка: ' + (dd.error || 'установка не удалась'), 'error');
          }
        }catch(e){
          document.getElementById('pioInstallBtn').disabled = false;
          toast('Ошибка установки PlatformIO','error');
        }
      });
    }
  }).catch(()=>{});
}

function closeGenericModal(){
  document.getElementById('modalOverlay').classList.remove('active');
}

// ==================== Copy values (settings) ====================

// ==================== Modals ====================
function showModal(html){
  if(!noCloseOverlay) document.getElementById('modalOverlay').removeAttribute('data-no-close-overlay');
  document.getElementById('modalContent').innerHTML = html;
  document.getElementById('modalOverlay').classList.add('active');
}

// Подтверждение удаления: единое модальное окно для всех действий

// ==================== Песочница: подтверждение синхронизации ====================
// Если API вернул 409 с code='sandbox_sync' (IoTManager или версии модулей
// обновились), показываем пользователю список изменений и спрашиваем, что делать:
//   * «Обновить и пересчитать размеры» — синхронизация + пересчёт размеров (база и модули);
//     таблица размеров не сбрасывается: новые версии дописываются в историю;
//   * «Обновить без пересчёта» — только синхронизация (размеры останутся как были);
//   * «Отмена» — ничего не делаем.
// Возвращает Promise: resolve({sync:false}) — отмена; resolve({sync:true, recheck_sizes:bool}).
function showSandboxSyncDialog(info){
  return new Promise(resolve => {
    const changed = info.modules_changed || [];
    const added = info.modules_added || [];
    const removed = info.modules_removed || [];
    const src = info.iotm_source || {};
    const sb = info.iotm_sandbox || {};
    const lines = [];
    if(info.iotm_changed){
      lines.push(`<li><b>IoTManager:</b> ${esc(sb.firmware || '—')} → ${esc(src.firmware || '—')}`
        + (src.git ? ` <span style="color:var(--muted)">(${esc(src.git)})</span>` : '') + `</li>`);
    }
    if(changed.length){
      lines.push(`<li><b>Модули изменились (${changed.length}):</b> `
        + changed.slice(0, 20).map(m => `${esc(m.name)} ${esc(m.oldVersion||'?')}→${esc(m.newVersion||'?')}`).join(', ')
        + (changed.length > 20 ? ', …' : '') + `</li>`);
    }
    if(added.length) lines.push(`<li><b>Новые модули (${added.length}):</b> ${added.slice(0,20).map(m=>esc(m.name)).join(', ')}${added.length>20?', …':''}</li>`);
    if(removed.length) lines.push(`<li><b>Удалённые модули (${removed.length}):</b> ${removed.slice(0,20).map(m=>esc(m.name)).join(', ')}${removed.length>20?', …':''}</li>`);
    const listHtml = lines.length ? `<ul style="margin:8px 0 12px;padding-left:18px;font-size:12px">${lines.join('')}</ul>` : '';
    showModal(`<h3>🔄 Обновление песочницы</h3>
      <p style="font-size:13px;color:var(--text);margin:8px 0">В IoTManager обновились компоненты для сборки. Синхронизировать их в рабочую копию?</p>
      ${listHtml}
      <p style="font-size:12px;color:var(--muted);margin:0 0 12px">Исходный IoTManager не изменяется — синхронизируется только песочница. Размеры модулей, если у модулей изменилась версия, для новых версий нужно пересчитать.</p>
      <div class="modal-actions" style="flex-wrap:wrap">
        <button onclick="closeModal(); __sbSyncResolve({sync:false})">Отмена</button>
        <button onclick="closeModal(); __sbSyncResolve({sync:true, recheck_sizes:false})" title="Синхронизировать без пересчёта размеров">Обновить без пересчёта</button>
        <button class="btn-primary" onclick="closeModal(); __sbSyncResolve({sync:true, recheck_sizes:true})" title="Синхронизировать и пересчитать размеры (база и модули)">Обновить и пересчитать размеры</button>
      </div>`);
    window.__sbSyncResolve = resolve;
  });
}

// Вызывается перед сборкой/замером: если песочница устарела — нужно ли
// синхронизировать (пользователь решил в диалоге). Возвращает объект опций для
// повторного запроса: {sync:true, ...} или {sync:false} — отменить действие.
async function ensureSandboxSync(){
  try{
    const r = await fetch('/api/sandbox/status');
    const d = await r.json();
    if(d && d.success && d.need_sync){
      const opt = await showSandboxSyncDialog(d);
      if(!opt.sync) return null;
      // Синхронизация (фиксирует снимок версий); при recheck_sizes размеры
      // пересчитываются (новые версии дописываются в историю, без сброса).
      await fetch('/api/sandbox/sync', {method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({recheck_sizes: !!opt.recheck_sizes})});
      return opt;
    }
  }catch(e){ /* не блокируем сборку, если статус недоступен */ }
  return {sync:true, recheck_sizes:false};
}

function showDeleteConfirm(title, message, onConfirm){
  showModal(`<h3 style="color:var(--danger)">⚠️ ${title}</h3>
    <p style="font-size:13px;color:var(--text);margin:8px 0 16px">${message}</p>
    <div class="modal-actions">
      <button onclick="closeModal()">Отмена</button>
      <button class="btn-danger" id="deleteConfirmBtn" title="Подтвердить удаление">Удалить</button>
    </div>`);
  document.getElementById('deleteConfirmBtn').addEventListener('click', () => {
    closeModal();
    onConfirm();
  });
}
function closeModal(e){
  const overlay = document.getElementById('modalOverlay');
  // Незавершённая модалка «несохранённых изменений»: закрытие мимо её кнопок
  // (Escape, клик по фону, чужая showModal) — отмена, уход не разрешён
  if(_unsavedLeaveResolve){
    const r = _unsavedLeaveResolve;
    _unsavedLeaveResolve = null;
    r(false);
  }
  // Если event не передан — клик по кнопке "Закрыть/Отмена"
  if(!e){
    clearModalProc();
    overlay.classList.remove('active');
    noCloseOverlay = false;
    _modalPlusReturn = null; // отмена возврата в родительскую модалку
    if(overlay) overlay.removeAttribute('data-no-close-overlay');
    releaseScanBtn();
    return;
  }
  // Закрываем ТОЛЬКО клик по фону (сам оверлей).
  // ВАЖНО: прежняя проверка e.target.closest('.modal') ненадёжна — если клик по
  // содержимому модалки сам открывает другую модалку (innerHTML заменён), target
  // оказывается отсоединённым от DOM, closest('.modal') возвращает null, и модалка
  // закрывалась в том же клике, которым открывалась (OTA: модалка выбора режима
  // закрывалась мгновенно и невидимо — прошивка не запускалась).
  if(e.target !== overlay) return;
  if(noCloseOverlay) return;
  // Закрываем модалку
  clearModalProc();
  overlay.classList.remove('active');
  noCloseOverlay = false;
  _modalPlusReturn = null; // отмена возврата в родительскую модалку
  if(overlay) overlay.removeAttribute('data-no-close-overlay');
  releaseScanBtn();
}

// ==================== Utils ====================
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;'); }
