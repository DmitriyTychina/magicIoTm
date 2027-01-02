

// ==================== Build ====================
const BUILD_STEPS = [
  {id:1, name:'Подготовка профиля'},
  {id:2, name:'Файловая система (buildfs)'},
  {id:3, name:'Сборка прошивки'}
];
let buildStream = null;
let buildDone = false;

function openBuildModal(){
  document.getElementById('buildSteps').innerHTML = BUILD_STEPS.map(s=>
    `<div class="build-step pending" id="bst_${s.id}"><span class="bs-badge"></span><span class="bs-name">${s.name}</span></div>`
  ).join('');
  buildLogBuf = '';
  document.getElementById('buildLog').textContent = '';
  document.getElementById('buildSizes').style.display = 'none';
  document.getElementById('buildSizes').innerHTML = '';
  document.getElementById('buildSizeCheck').style.display = 'none';
  document.getElementById('buildSizeCheck').innerHTML = '';
  document.getElementById('buildError').style.display = 'none';
  document.getElementById('buildSuccessMsg').style.display = 'none';
  document.getElementById('buildCloseBtn').disabled = true;
  buildDone = false;
  document.getElementById('buildOverlay').classList.add('active');
}

function closeBuildModal(){
  if(buildStream){ buildStream.close(); buildStream = null; }
  buildDone = true;
  clearModalProc();
  document.getElementById('buildOverlay').classList.remove('active');
  const btn = document.querySelector('.btn-build');
  if(btn){ btn.disabled = false; btn.style.opacity = ''; }
}

function setBuildStep(id, status){
  const el = document.getElementById('bst_'+id);
  if(!el) return;
  el.className = 'build-step ' + status;
}

// Буфер лога сборки. При перезагрузке страницы сервер отдаёт весь накопленный
// лог сразу (пакетом из тысяч строк). Если добавлять каждую строку через
// el.textContent += ..., получается O(n²) и страница зависает. Поэтому копим
// строки в буфере и вставляем их в DOM не чаще одного раза за кадр.
let buildLogBuf = '';
let buildLogFlushScheduled = false;

function appendBuildLog(text){
  buildLogBuf += text + '\n';
  if(buildLogFlushScheduled) return;
  buildLogFlushScheduled = true;
  requestAnimationFrame(flushBuildLog);
}

function flushBuildLog(){
  buildLogFlushScheduled = false;
  const el = document.getElementById('buildLog');
  if(!el){ buildLogBuf = ''; return; }
  if(buildLogBuf){
    // appendChild текстового узла — O(1), в отличие от перезаписи всего textContent.
    el.appendChild(document.createTextNode(buildLogBuf));
    buildLogBuf = '';
  }
  el.scrollTop = el.scrollHeight;
}

function sizeClass(pct){
  if(pct > 90) return 'danger';
  if(pct > 70) return 'warn';
  return '';
}

function renderBuildSizes(s){
  const cards = [
    {t:'Прошивка (FLASH)', u:s.flash_used, to:s.flash_total, pct:s.flash_pct},
    {t:'Оперативная память (RAM)', u:s.ram_used, to:s.ram_total, pct:s.ram_pct},
    {t:'Файловая система', u:s.fs_used, to:s.fs_total, pct:s.fs_pct}
  ];
  document.getElementById('buildSizes').innerHTML = cards.map(c=>
    `<div class="size-card ${sizeClass(c.pct)}">
       <span class="sc-title">${c.t}</span>
       <span class="sc-val">${formatBytes(c.u)} / ${formatBytes(c.to)} (${c.pct}%)</span>
       <div class="sc-bar"><div class="sc-fill" style="width:${Math.min(c.pct,100)}%"></div></div>
     </div>`
  ).join('');
  document.getElementById('buildSizes').style.display = 'grid';
}

// Отчёт о проверке размеров после компиляции: сравнение с partition и расчётом,
// предложение пересчитать размеры базы/модулей при их отсутствии.
function renderSizeCheck(d){
  const el = document.getElementById('buildSizeCheck');
  if(!el || !d) return;
  const rows = [];
  const pct = d.partition_total > 0 ? Math.round(d.compiled_flash / d.partition_total * 100) : 0;

  // 1) Сравнение с разделом прошивки (partition)
  if(d.partition_total > 0){
    if(d.fits_partition){
      rows.push(`<div class="sc-ok">✓ Прошивка помещается в раздел прошивки: ${formatBytes(d.compiled_flash)} из ${formatBytes(d.partition_total)} (${pct}%)</div>`);
    }else{
      const over = d.compiled_flash - d.partition_total;
      rows.push(`<div class="sc-bad">✗ Прошивка НЕ помещается в раздел прошивки: ${formatBytes(d.compiled_flash)} &gt; ${formatBytes(d.partition_total)} (переполнение на ${formatBytes(over)})</div>`);
    }
  }

  // 2) Сравнение факта с расчётным размером (база + активные модули)
  if(d.estimated_flash > 0){
    const sign = d.delta >= 0 ? '+' : '−';
    rows.push(`<div class="sc-row">Расчётный размер (база + модули): ${formatBytes(d.estimated_flash)} · факт: ${formatBytes(d.compiled_flash)} · отклонение: ${sign}${formatBytes(Math.abs(d.delta))}</div>`);
  }

  // 3) Предложение пересчёта при отсутствии размеров
  const needBase = !!d.base_missing;
  const needMods = Array.isArray(d.modules_missing) && d.modules_missing.length > 0;
  if(needBase){
    rows.push(`<div class="sc-warn">⚠ Нет замеренного размера базы для платформы ${esc(d.platform || '')}.</div>`);
  }
  if(needMods){
    rows.push(`<div class="sc-warn">⚠ Нет размера для ${d.modules_missing.length} актив. модуль(ей): ${d.modules_missing.map(esc).join(', ')}.</div>`);
  }
  if(needBase || needMods){
    const btns = [];
    if(needBase) btns.push(`<button class="btn-sm" onclick="showBaselineScopeModal()">Пересчитать базу</button>`);
    if(needMods) btns.push(`<button class="btn-sm" onclick="closeBuildModal(); startMeasure('profile','','Активные модули профиля')">Пересчитать модули</button>`);
    rows.push(`<div class="sc-actions">${btns.join('')}</div>`);
  }

  el.innerHTML = rows.join('');
  el.style.display = 'block';
}

function buildFinish(){
  const btn = document.getElementById('buildCloseBtn');
  btn.disabled = false;
  btn.title = 'Закрыть';
  const hbtn = document.querySelector('.btn-build');
  if(hbtn){ hbtn.disabled = false; hbtn.style.opacity = ''; }
  if(buildStream){ buildStream.close(); buildStream = null; }
  buildDone = true;
  clearModalProc();
}

async function startBuild(){
  if(!currentProject){ toast('Сначала откройте проект', 'error'); return; }
  // Сохраняем текущий конфиг перед сборкой
  if(configData){
    await fetch('/api/config/save', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(configData)});
  }
  // Песочница: если IoTManager/модули обновились — спрашиваем пользователя.
  const sb = await ensureSandboxSync();
  if(sb === null){ return; } // пользователь отменил
  const r = await fetch('/api/build/start', {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({sync:true, recheck_sizes: !!sb.recheck_sizes})});
  const d = await r.json();
  if(!d.success){ toast(d.error || 'Ошибка запуска сборки', 'error'); return; }

  openBuildModal();
  saveModalProc({type:'build'});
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
    updateGauge(); // обновляем верхние полосы FLASH/RAM/FS после сборки
    refreshUploadButtons(); // после сборки появилась прошивка — включаем 🚀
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
      document.getElementById('buildError').textContent = '⚠️ Соединение со сборкой потеряно. Если сборка ещё идёт, обновите страницу.';
    }
  };
}

// ==================== Upload (прошивка по USB) ====================
let uploadStream = null;
let uploadDone = false;

const UPLOAD_MODES = {
  fs: ['Загрузка файловой системы FS'],
  firmware: ['Загрузка прошивки'],
  full: ['Загрузка файловой системы FS', 'Загрузка прошивки']
};

function setUploadButtons(enabled){
  ['btnUpload','btnOta'].forEach(id=>{
    const b = document.getElementById(id);
    if(b) b.disabled = !enabled;
  });
}

async function refreshUploadButtons(){
  if(!currentProject){ setUploadButtons(false); return; }
  try{
    const r = await fetch('/api/upload/status');
    const d = await r.json();
    setUploadButtons(!!(d.success && d.has_firmware));
  }catch(e){ setUploadButtons(false); }
}

function initUploadSteps(mode){
  const steps = UPLOAD_MODES[mode] || [];
  const el = document.getElementById('uploadSteps');
  el.innerHTML = steps.map((s,i)=>`<div class="build-step pending" data-step="${i+1}">${i+1}. ${s}</div>`).join('');
}

function setUploadStep(id, status){
  document.querySelectorAll('#uploadSteps [data-step]').forEach(el=>{
    if(parseInt(el.dataset.step,10)===id) el.className = 'build-step ' + status;
  });
}

function openUploadModal(mode, port){
  document.getElementById('uploadSteps').innerHTML = '';
  uploadLogBuf = '';
  document.getElementById('uploadLog').textContent = '';
  document.getElementById('uploadError').style.display = 'none';
  document.getElementById('uploadSuccessMsg').style.display = 'none';
  uploadDone = false;
  document.getElementById('uploadOverlay').classList.add('active');
  initUploadSteps(mode);
  const btn = document.getElementById('uploadCloseBtn');
  btn.disabled = true;
  btn.title = 'Кнопка станет активной после завершения прошивки';
}

function closeUploadModal(){
  if(!uploadDone) return;
  document.getElementById('uploadOverlay').classList.remove('active');
  if(uploadStream){ uploadStream.close(); uploadStream = null; }
}

function uploadFinish(){
  uploadDone = true;
  const btn = document.getElementById('uploadCloseBtn');
  btn.disabled = false;
  btn.title = 'Закрыть';
}

// Буфер лога прошивки (см. комментарий у buildLogBuf): копим строки и
// вставляем их в DOM не чаще одного раза за кадр, чтобы не зависеть от
// перезаписи всего textContent при большом накопленном логе.
let uploadLogBuf = '';
let uploadLogFlushScheduled = false;

function appendUploadLog(text){
  uploadLogBuf += (text||'') + '\n';
  if(uploadLogFlushScheduled) return;
  uploadLogFlushScheduled = true;
  requestAnimationFrame(flushUploadLog);
}

function flushUploadLog(){
  uploadLogFlushScheduled = false;
  const el = document.getElementById('uploadLog');
  if(!el){ uploadLogBuf = ''; return; }
  if(uploadLogBuf){
    el.appendChild(document.createTextNode(uploadLogBuf));
    uploadLogBuf = '';
  }
  el.scrollTop = el.scrollHeight;
}

function startUploadStream(){
  uploadStream = new EventSource('/api/upload/stream');
  uploadStream.addEventListener('log', e => {
    const d = JSON.parse(e.data);
    appendUploadLog(d.text);
  });
  uploadStream.addEventListener('step', e => {
    const d = JSON.parse(e.data);
    setUploadStep(d.id, d.status);
  });
  uploadStream.addEventListener('done', () => {
    const msg = document.getElementById('uploadSuccessMsg');
    msg.style.display = 'block';
    msg.textContent = '✅ Загрузка успешно завершена.';
    uploadFinish();
  });
  uploadStream.addEventListener('error', e => {
    const d = JSON.parse(e.data);
    document.getElementById('uploadError').style.display = 'block';
    document.getElementById('uploadError').textContent = '❌ Ошибка загрузки: ' + (d.error||'неизвестная ошибка');
    uploadFinish();
  });
  uploadStream.addEventListener('finish', () => {
    if(uploadStream){ uploadStream.close(); uploadStream = null; }
  });
  uploadStream.onerror = () => {
    if(!uploadDone){
      document.getElementById('uploadError').style.display = 'block';
      document.getElementById('uploadError').textContent = '⚠️ Соединение с прошивкой потеряно. Если прошивка ещё идёт — обновите страницу.';
      uploadFinish();
    }
  };
}

function pickUploadMode(mode, port){
  closeModal();
  fetch('/api/upload/start', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:mode, port:port})})
    .then(r=>r.json())
    .then(d=>{
      if(!d.success){
        // Устаревший data_dir в platformio.ini — предлагаем починить и повторить
        if(d.code === 'data_dir'){ showDataDirFixModal(d, mode, port); return; }
        toast(d.error||'Ошибка запуска прошивки','error'); return;
      }
      const label = currentProject && currentProject.name === 'PlatformIO'
        ? 'PlatformIO' : `${currentProject.category} / ${currentProject.name}`;
      openUploadModal(mode, port);
      document.getElementById('uploadSub').textContent = 'Проект: ' + label + ' · Порт: ' + port;
      startUploadStream();
    })
    .catch(()=>toast('Ошибка запуска прошивки','error'));
}

// Предпроверка прошивки FS: путь к data_svelte в platformio.ini устарел.
// Показываем, что записано сейчас и что будет записано, предлагаем починить и повторить.
function showDataDirFixModal(d, mode, port){
  const proj = d.project || (currentProject ? {category:currentProject.category, name:currentProject.name} : {});
  const oldPath = d.ini_value || '— не задан —';
  const newPath = d.expected || '—';
  showModal(`<h3>⚠️ Путь к данным ФС в platformio.ini устарел</h3>
    <p style="font-size:13px;color:var(--text);margin:8px 0">Прошивка файловой системы остановлена: каталог данных не найден, поэтому pio не может собрать образ littlefs.</p>
    <p style="font-size:12px;color:var(--muted);margin:4px 0">Сейчас в platformio.ini:<br><code>${esc(oldPath)}</code></p>
    <p style="font-size:12px;color:var(--muted);margin:4px 0">Будет записано:<br><code>${esc(newPath)}</code></p>
    <div class="modal-actions">
      <button onclick="closeModal()">Отмена</button>
      <button id="dataDirFixBtn" title="Перезаписать data_dir и повторить прошивку">Исправить и прошить</button>
    </div>`);
  const btn = document.getElementById('dataDirFixBtn');
  if(btn) btn.addEventListener('click', () => repairDataDirAndFlash(proj.category, proj.name, mode, port));
}

// Починка [platformio] data_dir через API и повторный запуск прошивки
function repairDataDirAndFlash(category, name, mode, port){
  if(!category || !name){ toast('Проект не открыт','error'); return; }
  fetch('/api/projects/repair-data-dir', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({category:category, name:name})})
    .then(r=>r.json())
    .then(d=>{
      if(!d.success){ toast(d.error||'Не удалось исправить platformio.ini','error'); return; }
      toast('platformio.ini исправлен: ' + (d.data_dir||''), 'success');
      closeModal();
      pickUploadMode(mode, port);
    })
    .catch(()=>toast('Не удалось исправить platformio.ini','error'));
}

function showUploadModeModal(port, envLabel){
  const modes = [
    {id:'fs', label:'① Только файловая система', desc:'Записать только FS (littlefs/spiffs)'},
    {id:'firmware', label:'② Только прошивка', desc:'Записать только firmware.bin'},
    {id:'full', label:'③ Полная прошивка', desc:'Сначала FS, затем прошивка'}
  ];
  showModal(`<h3>🚀 Прошивка</h3>
    <p style="color:var(--muted);font-size:12px;margin-bottom:12px">Порт: <b>${esc(port)}</b> · Платформа: <b>${esc(envLabel)}</b></p>
    <div class="measure-scope-list">
      ${modes.map(m=>`<button class="btn-sm" onclick="pickUploadMode('${m.id}','${esc(port)}')">${m.label}<span class="ms-desc">${m.desc}</span></button>`).join('')}
    </div>
    <div class="modal-actions"><button onclick="closeModal()">Отмена</button></div>`);
}

function showManualPortModal(rawPorts){
  const options = rawPorts.map(p=>
    `<button class="btn-sm" onclick="showUploadModeModal('${esc(p.port)}','ручной выбор')">${esc(p.port)} <span class="ms-desc">${esc(p.description||'')}</span></button>`
  ).join('');
  showModal(`<h3>⚠️ Чип не определён автоматически</h3>
    <p style="font-size:13px;color:var(--text);margin:8px 0 4px">Автоопределение чипа через esptool не сработало.</p>
    <p style="font-size:12px;color:var(--muted);margin:0 0 12px">Выберите порт вручную, убедившись, что это ваша плата. Соответствие платформе при этом не проверяется.</p>
    <div class="measure-scope-list">${options || '<p style="color:var(--muted);font-size:12px">Портов не найдено</p>'}</div>
    <div class="modal-actions"><button onclick="closeModal()">Отмена</button></div>`);
}

async function startUpload(){
  if(!currentProject){ toast('Сначала откройте проект','error'); return; }
  const ub = document.getElementById('btnUpload');
  if(ub && ub.disabled){ toast('Сначала соберите прошивку (🔨)','warning'); return; }
  setUploadButtons(false);
  try{
    const r = await fetch('/api/upload/detect', {method:'POST'});
    const d = await r.json();
    if(!d.success){ toast(d.error||'Ошибка определения чипа','error'); return; }
    if(!d.has_firmware){
      toast('Прошивка не собрана. Сначала выполните сборку (🔨)','warning'); return;
    }
    if(d.matched && d.matched.length){
      const m = d.matched[0];
      // Проверка объёма флеш-памяти: реальный объём чипа должен быть >= ожидаемого
      if(m.flash_bytes != null && d.expected_flash && m.flash_bytes < d.expected_flash){
        const msg = 'Чип ' + m.model + ' имеет флеш-память ' + formatBytes(m.flash_bytes)
          + ', что меньше требуемой для платформы ' + d.env + ' (' + formatBytes(d.expected_flash) + '). Прошивка отменена.';
        toast(msg,'error');
        showModal(`<h3 style="color:var(--danger)">⚠️ Недостаточно флеш-памяти</h3>
          <p style="font-size:13px;color:var(--text);margin:8px 0 16px">${esc(msg)}</p>
          <div class="modal-actions"><button onclick="closeModal()">OK</button></div>`);
        return;
      }
      const flashInfo = (m.flash_label || m.flash_bytes != null)
        ? ' · Flash ' + (m.flash_label || formatBytes(m.flash_bytes)) : '';
      showUploadModeModal(m.port, d.env + ' (' + m.model + ')' + flashInfo);
      return;
    }
    // Нет автоматически совпавшего чипа — разделяем случаи
    if(d.ports && d.ports.length){
      // Порты есть, но семейство чипа не совпадает с платформой — блок
      let msg = 'Найдены чипы: ' + d.ports.map(p=>p.port+' ('+p.model+', '+p.family+')').join(', ')
        + '. Ожидается семейство: ' + (d.expected_family||'?') + '.';
      toast(msg,'error');
      showModal(`<h3 style="color:var(--danger)">⚠️ Чип не соответствует платформе</h3>
        <p style="font-size:13px;color:var(--text);margin:8px 0 16px">${esc(msg)}</p>
        <div class="modal-actions"><button onclick="closeModal()">OK</button></div>`);
      return;
    }
    if(d.raw_ports && d.raw_ports.length){
      // Порт есть, но чип не опознан автоматически — ручной выбор
      showManualPortModal(d.raw_ports);
      return;
    }
    const nd = 'ESP-устройство не обнаружено (COM-порт не создается в системе).';
    const hint = 'Проверьте кабель с линиями данных, драйвер USB-UART и отсутствие открытого Serial Monitor '
      + '(Arduino IDE / PlatformIO Monitor / PuTTY). Для ESP32-S2/C3/S3 с нативным USB esptool сбрасывает '
      + 'чип в режим загрузки: если порт пропадает — удержите кнопку BOOT и кратко нажмите RST, затем повторите.';
    toast(nd + ' ' + hint, 'error');
    showModal(`<h3 style="color:var(--danger)">⚠️ Устройство не обнаружено</h3>
      <p style="font-size:13px;color:var(--text);margin:8px 0 16px">${esc(nd)}</p>
      <p style="font-size:12px;color:var(--muted);margin:0 0 16px">${esc(hint)}</p>
      <div class="modal-actions"><button onclick="closeModal()">OK</button></div>`);
  } finally {
    setUploadButtons(true);
  }
}

// ==================== OTA (прошивка по воздуху) ====================
let otaStream = null;
let otaDone = false;
let otaDeviceKey = null;

function otaStepsFor(mode, fsMethod){
  if(mode === 'firmware') return ['Загрузка прошивки'];
  if(mode === 'fs') return [fsMethod === 'copy' ? 'Копирование файлов FS' : 'Загрузка файловой системы FS'];
  // full
  return fsMethod === 'copy'
    ? ['Копирование файлов FS', 'Загрузка прошивки']
    : ['Полная прошивка (FS + прошивка)'];
}

function initOtaSteps(mode, fsMethod){
  const steps = otaStepsFor(mode, fsMethod);
  const el = document.getElementById('otaSteps');
  el.innerHTML = steps.map((s,i)=>`<div class="build-step pending" data-step="${i+1}">${i+1}. ${s}</div>`).join('');
}

function setOtaStep(id, status){
  document.querySelectorAll('#otaSteps [data-step]').forEach(el=>{
    if(parseInt(el.dataset.step,10)===id) el.className = 'build-step ' + status;
  });
}

function openOtaModal(deviceLabel){
  document.getElementById('otaSteps').innerHTML = '';
  otaLogBuf = '';
  document.getElementById('otaLog').textContent = '';
  document.getElementById('otaError').style.display = 'none';
  document.getElementById('otaSuccessMsg').style.display = 'none';
  document.getElementById('otaProgressWrap').style.display = 'none';
  document.getElementById('otaProgressFill').style.width = '0%';
  document.getElementById('otaProgressText').textContent = '';
  otaDone = false;
  document.getElementById('otaOverlay').classList.add('active');
  const btn = document.getElementById('otaCloseBtn');
  btn.disabled = true;
  btn.title = 'Кнопка станет активной после завершения OTA';
  document.getElementById('otaSub').textContent = deviceLabel;
}

function closeOtaModal(){
  if(!otaDone) return;
  clearModalProc();
  document.getElementById('otaOverlay').classList.remove('active');
  if(otaStream){ otaStream.close(); otaStream = null; }
}

async function rebootDevice(deviceKey){
  if(!deviceKey){ toast('Устройство не выбрано','error'); return; }
  showModal(`<h3>🔁 Перезагрузка устройства</h3>
    <p style="font-size:13px;color:var(--text);margin:8px 0 16px">Перезагрузить выбранное устройство?</p>
    <div class="modal-actions">
      <button onclick="closeModal()">Отмена</button>
      <button id="rebootConfirmBtn" title="Перезагрузить устройство">Перезагрузить</button>
    </div>`);
  document.getElementById('rebootConfirmBtn').addEventListener('click', async ()=>{
    closeModal();
    try{
      const r = await fetch(`/api/device/${encodeURIComponent(deviceKey)}/reboot`, {method:'POST'});
      const d = await r.json();
      if(d.success) toast('Команда перезагрузки отправлена','info');
      else toast(d.error || 'Ошибка отправки перезагрузки','error');
    }catch(e){ toast('Ошибка отправки перезагрузки','error'); }
  });
}

function otaFinish(){
  otaDone = true;
  const btn = document.getElementById('otaCloseBtn');
  btn.disabled = false;
  btn.title = 'Закрыть';
  clearModalProc();
}

// Буфер лога OTA (см. комментарий у buildLogBuf): копим строки и вставляем
// их в DOM не чаще одного раза за кадр.
let otaLogBuf = '';
let otaLogFlushScheduled = false;

function appendOtaLog(text){
  otaLogBuf += (text||'') + '\n';
  if(otaLogFlushScheduled) return;
  otaLogFlushScheduled = true;
  requestAnimationFrame(flushOtaLog);
}

function flushOtaLog(){
  otaLogFlushScheduled = false;
  const el = document.getElementById('otaLog');
  if(!el){ otaLogBuf = ''; return; }
  if(otaLogBuf){
    el.appendChild(document.createTextNode(otaLogBuf));
    otaLogBuf = '';
  }
  el.scrollTop = el.scrollHeight;
}

function startOtaStream(){
  otaStream = new EventSource('/api/ota/stream');
  otaStream.addEventListener('log', e => {
    const d = JSON.parse(e.data);
    appendOtaLog(d.text);
  });
  otaStream.addEventListener('step', e => {
    const d = JSON.parse(e.data);
    setOtaStep(d.id, d.status);
  });
  otaStream.addEventListener('progress', e => {
    const d = JSON.parse(e.data);
    document.getElementById('otaProgressWrap').style.display = 'flex';
    const fill = document.getElementById('otaProgressFill');
    const txt = document.getElementById('otaProgressText');
    if(d.total > 0){
      const pct = Math.min(100, Math.round((d.done/d.total)*100));
      fill.style.width = pct + '%';
      txt.textContent = `${d.file || ''} ${formatBytes(d.done)} / ${formatBytes(d.total)} (${pct}%)`;
    } else {
      txt.textContent = (d.file||'') + ' — подготовка...';
    }
  });
  otaStream.addEventListener('done', () => {
    const msg = document.getElementById('otaSuccessMsg');
    msg.style.display = 'block';
    msg.textContent = '✅ OTA успешно завершена.';
    otaFinish();
  });
  otaStream.addEventListener('error', e => {
    const d = JSON.parse(e.data);
    document.getElementById('otaError').style.display = 'block';
    document.getElementById('otaError').textContent = '❌ Ошибка OTA: ' + (d.error||'неизвестная ошибка');
    otaFinish();
  });
  otaStream.addEventListener('finish', () => {
    if(otaStream){ otaStream.close(); otaStream = null; }
  });
  otaStream.onerror = () => {
    if(!otaDone){
      document.getElementById('otaError').style.display = 'block';
      document.getElementById('otaError').textContent = '⚠️ Соединение с OTA потеряно. Если прошивка ещё идёт — обновите страницу.';
      otaFinish();
    }
  };
}

function pickOtaMode(mode, fsMethod, deviceKey, deviceName){
  closeModal();
  otaDeviceKey = deviceKey;
  const fsM = fsMethod || 'flash';
  fetch('/api/ota/start', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({mode:mode, fs_method:fsM, device_key:deviceKey})})
    .then(r=>r.json())
    .then(d=>{
      if(!d.success){ toast(d.error||'Ошибка запуска OTA','error'); return; }
      const parts = [deviceName];
      if(mode === 'firmware') parts.push('прошивка');
      else if(mode === 'fs') parts.push(fsM === 'copy' ? 'копия FS' : 'образ FS');
      else parts.push('FS + прошивка', fsM === 'copy' ? 'копия FS' : 'образ FS');
      openOtaModal(parts.join(' · '));
      saveModalProc({type:'ota', mode, fsMethod: fsM, deviceKey, deviceName, label: parts.join(' · ')});
      initOtaSteps(mode, fsM);
      startOtaStream();
    })
    .catch(()=>toast('Ошибка запуска OTA','error'));
}

function showOtaModeModal(device){
  const actions = [
    {id:'firmware', fs:'', label:'Только прошивка', desc:'Записать только firmware.bin'},
    {id:'fs', fs:'flash', label:'ФС: записать образ', desc:'Записать littlefs.bin, файлы config.json, settings.json, layout.json, scenario.txt не перезаписываются'},
    {id:'fs', fs:'copy', label:'ФС: скопировать файлы', desc:'Загрузить файлы data_svelte пофайлово (/edit)'},
    {id:'full', fs:'flash', label:'Полная (образ ФС + прошивка)', desc:'Сначала littlefs.bin, затем firmware.bin, settings.json, layout.json, scenario.txt не перезаписываются'},
    {id:'full', fs:'copy', label:'Полная (копия ФС + прошивка)', desc:'Скопировать файлы ФС, затем прошивка'}
  ];
  const platHtml = device.platform
    ? `платформа: <b>${esc(device.platform)}</b>`
    : '<span style="color:var(--warn)">платформа неизвестна — возможна несовместимость</span>';
  showModal(`<h3>📡 OTA · Прошивка "по воздуху"</h3>
    <p style="color:var(--muted);font-size:12px;margin-bottom:12px">Устройство: <b>${esc(device.name)}</b> · ${esc(device.ip)} · ${platHtml}</p>
    <div class="measure-scope-list">
      ${actions.map(a=>`<button class="btn-sm" onclick="pickOtaMode('${a.id}','${a.fs}','${esc(device.key)}','${esc(device.name)}')">${a.label}<span class="ms-desc">${a.desc}</span></button>`).join('')}
    </div>
    <div class="modal-actions"><button onclick="closeModal()">Отмена</button></div>`);
}

async function startOta(){
  if(!currentProject){ toast('Сначала откройте проект','error'); return; }
  const ob = document.getElementById('btnOta');
  if(ob && ob.disabled){ toast('Сначала соберите прошивку (🔨)','warning'); return; }
  try{
    const r = await fetch('/api/ota/candidates');
    const d = await r.json();
    if(!d.success){ toast(d.error||'Ошибка получения устройств','error'); return; }
    const online = d.candidates || [];
    if(online.length === 0){
      toast('Нет онлайн-устройств для OTA','warning');
      showModal(`<h3 style="color:var(--danger)">⚠️ Нет устройств</h3>
        <p style="font-size:13px;color:var(--text);margin:8px 0 16px">Не найдено онлайн-устройств для прошивки по воздуху. Платформа проекта: <b>${esc(d.env)}</b>. Проверьте, что устройство в сети.</p>
        <div class="modal-actions"><button onclick="closeModal()">OK</button></div>`);
      return;
    }
    let html = online.map((c,i)=>{
      const compat = !!c.compatible;
      const unknown = !!c.unknown;
      const selectable = compat || unknown;
      const cls = selectable ? 'compatible' + (unknown ? ' unknown' : '') : 'incompatible';
      const tip = !selectable ? 'Несовместимая платформа — выбор заблокирован'
                 : (unknown ? 'Платформа неизвестна — возможна несовместимость' : 'Выбрать для OTA');
      const meta = c.platform
        ? (compat ? esc(c.platform) : `⚠️ ${esc(c.platform)}`)
        : 'платформа неизвестна';
      return `<div class="ota-device-row ${cls}" data-idx="${i}" title="${tip}">
        <span class="ota-dot"></span>
        <span class="ota-dev-name">${esc(c.name)}</span>
        <span style="font-size:11px;color:var(--muted)">${esc(c.ip)}</span>
        <span class="ota-dev-meta">${meta}</span>
      </div>`;
    }).join('');
    showModal(`<h3>📡 Выберите устройство для OTA</h3>
      <p style="color:var(--muted);font-size:12px;margin-bottom:12px">Платформа проекта: <b>${esc(d.env)}</b>. Совместимые и устройства с неизвестной платформой доступны; заведомо несовместимые — заблокированы.</p>
      <div class="measure-scope-list" id="otaDeviceList">${html}</div>
      <div class="modal-actions"><button onclick="closeModal()">Отмена</button></div>`);
    document.querySelectorAll('#otaDeviceList .ota-device-row.compatible').forEach(row=>{
      row.addEventListener('click', ()=>{
        const c = online[parseInt(row.dataset.idx,10)];
        if(c) showOtaModeModal(c);
      });
    });
    document.querySelectorAll('#otaDeviceList .ota-device-row.incompatible').forEach(row=>{
      row.addEventListener('click', ()=>{
        const c = online[parseInt(row.dataset.idx,10)];
        toast(`«${c ? esc(c.name) : ''}»: платформа ${c && c.platform ? esc(c.platform) : '?'} не совпадает с платформой проекта ${esc(d.env)} — OTA заблокирована`, 'warning');
      });
    });
  }catch(e){
    toast('Ошибка получения списка устройств','error');
  }
}

// ==================== Measure (замер размера модулей) ====================
let measureStream = null;
let measureDone = false;
let measureScope = '';
let measurePlatScope = 'current';   // область замера базы: 'current' | 'all' | 'all_old'
let measurePlatform = '';           // платформа, выбранная на момент запуска замера
let measureModulePath = '';         // путь модуля, выбранного на момент запуска замера
let measureBaselineBefore = null;   // снапшот базовых размеров до замера базы
let baselineOldCount = 0;           // платформ без замера текущей версии (для подписи в модалке)
// Прогресс замера (базовые сборки + модули)
let measureTotalSteps = 0;          // всего сборок (baseline + модули)
let measureDoneSteps = 0;           // уже завершено сборок
let measureBaselineSteps = 0;       // сколько из них — базовые сборки
let measureBaselineDone = 0;        // завершено базовых сборок
let measureRunStartTime = null;     // время старта замера (для ETA)
let measureCurrentModuleName = '';  // имя модуля, обрабатываемого сейчас
let measureEtaEndTime = null;       // абсолютное время окончания замера по оценке ETA
let measureEtaForDone = -1;         // measureDoneSteps, для которого посчитана оценка
let measureEtaForTotal = -1;        // measureTotalSteps, для которого посчитана оценка
let measureEtaTimer = null;         // интервал, уменьшающий секунды ETA

// ==================== Замер базы: выбор области ====================
async function showBaselineScopeModal(){
  if(!currentProject){ toast('Сначала откройте проект', 'error'); return; }
  const sel = document.getElementById('platformSelect');
  const cur = sel && sel.value ? sel.value : '';
  const total = sel ? sel.options.length : 0;
  // Платформы без замера текущей версии: сравниваем версию последней записи
  // каждой платформы (baseline_version) с текущей версией прошивки (firmware_version).
  let oldCount = total, fw = '';
  try{
    const d = await (await fetch('/api/platforms')).json();
    fw = (d.firmware_version || '').trim();
    oldCount = (d.platforms || []).filter(p => (p.baseline_version || '').trim() !== fw).length;
  }catch(_){}
  baselineOldCount = oldCount;
  showModal(`<h3>⚖️ Замер базы</h3>
    <p style="color:var(--muted);font-size:12px;margin-bottom:12px">Замер размера прошивки без модулей. Результат дописывается в историю замеров platforms.json.</p>
    <div class="measure-scope-list">
      <button class="btn-sm" onclick="closeModal(); startMeasure('baseline','',null,'current')">Текущая платформа<span class="ms-desc">${esc(cur || '—')} · одна базовая сборка</span></button>
      <button class="btn-sm" onclick="closeModal(); startMeasure('baseline','',null,'all')">Все платформы<span class="ms-desc">${total} платформ · базовая сборка для каждой</span></button>
      <button class="btn-sm" onclick="closeModal(); startMeasure('baseline','',null,'all_old')">Платформы старых версий<span class="ms-desc">${oldCount} платформ без замера${fw ? ' версии ' + esc(fw) : ''} · базовая сборка для каждой</span></button>
    </div>
    <div class="modal-actions"><button onclick="closeModal()">Отмена</button></div>`);
}

// Снапшот базовых размеров всех платформ: {имя: baseline_flash}
async function fetchBaselineMap(){
  try{
    const r = await fetch('/api/platforms');
    const d = await r.json();
    const m = {};
    (d.platforms || []).forEach(p=>{ m[p.name] = p.baseline_flash || 0; });
    return m;
  }catch(_){ return null; }
}

function bytesPlural(n){
  const a = Math.abs(n) % 100, b = a % 10;
  if(a > 10 && a < 20) return 'байт';
  if(b > 1 && b < 5) return 'байта';
  return 'байт';
}

function fmtBytesDelta(d){
  const sign = d > 0 ? '+' : (d < 0 ? '-' : '');
  return sign + Math.abs(d) + ' ' + bytesPlural(d);
}

// Дельта базового размера по завершении замера базы
function baselineDeltaText(before, after){
  if(!before || !after) return '';
  if(measurePlatScope === 'all' || measurePlatScope === 'all_old'){
    const parts = [];
    Object.keys(after).forEach(p=>{
      if(p in before && after[p] !== before[p]){
        parts.push(p + ': ' + fmtBytesDelta(after[p] - before[p]));
      }
    });
    return parts.length
      ? ' Размер базы изменился: ' + parts.join(', ') + '.'
      : ' Размер базы не изменился.';
  }
  const d = (after[measurePlatform] || 0) - (before[measurePlatform] || 0);
  return ' Размер базы изменился на ' + fmtBytesDelta(d) + '.';
}

function setMeasureButton(text, title, enabled, onclick){
  const btn = document.getElementById('measureCloseBtn');
  if(!btn) return;
  btn.textContent = text;
  btn.title = title || '';
  btn.disabled = !enabled;
  btn.onclick = onclick;
}

function setMeasureTitle(title){
  const el = document.getElementById('measureTitle');
  if(el) el.textContent = title;
}

function openMeasureModal(){
  document.getElementById('measureLog').textContent = '';
  measureLogBuf = '';
  measureLogFlushScheduled = false;
  document.getElementById('measureError').style.display = 'none';
  document.getElementById('measureSuccessMsg').style.display = 'none';
  measureDone = false;
  // Сброс прогресса
  const wrap = document.getElementById('measureProgressWrap');
  if(wrap){ wrap.style.display = 'none'; }
  const fill = document.getElementById('measureProgressFill');
  if(fill){ fill.style.width = '0%'; }
  const pt = document.getElementById('measureProgressText');
  if(pt){ pt.textContent = '—'; }
  const et = document.getElementById('measureEtaText');
  if(et){ et.textContent = '—'; }
  const cm = document.getElementById('measureCurrentModule');
  if(cm){ cm.textContent = '—'; }
  measureTotalSteps = 0;
  measureDoneSteps = 0;
  measureBaselineSteps = 0;
  measureBaselineDone = 0;
  measureRunStartTime = null;
  measureCurrentModuleName = '';
  measureEtaEndTime = null;
  measureEtaForDone = -1;
  measureEtaForTotal = -1;
  document.getElementById('measureOverlay').classList.add('active');
  startMeasureEtaTimer();
}

function closeMeasureModal(){
  if(measureStream){ measureStream.close(); measureStream = null; }
  measureDone = true;
  stopMeasureEtaTimer();
  clearModalProc();
  document.getElementById('measureOverlay').classList.remove('active');
}

// Буфер лога замера. При перезагрузке страницы сервер отдаёт весь накопленный
// лог сразу (пакетом из тысяч строк). Если добавлять каждую строку через
// el.textContent += ..., получается O(n²) и страница зависает. Поэтому копим
// строки в буфере и вставляем их в DOM не чаще одного раза за кадр.
let measureLogBuf = '';
let measureLogFlushScheduled = false;

function appendMeasureLog(text){
  measureLogBuf += text + '\n';
  if(measureLogFlushScheduled) return;
  measureLogFlushScheduled = true;
  requestAnimationFrame(flushMeasureLog);
}

function flushMeasureLog(){
  measureLogFlushScheduled = false;
  const el = document.getElementById('measureLog');
  if(!el){ measureLogBuf = ''; return; }
  if(measureLogBuf){
    // appendChild текстового узла — O(1), в отличие от перезаписи всего textContent.
    el.appendChild(document.createTextNode(measureLogBuf));
    measureLogBuf = '';
  }
  el.scrollTop = el.scrollHeight;
}

// Парсит строки лога measure.py и обновляет прогресс-блок замера:
//   «Всего сборок: baseline × N + M модулей» — общее число сборок
//   «● [{idx}/{total}] Платформа: {env}» — обрабатывается базовая сборка платформы
//   «✓ {env}: baseline Flash=...» — завершена базовая сборка платформы
//   «● [{idx}/{total}] {имя} ({env})» — начата компиляция модуля
//   «✓/✗ [{idx}/{total}] {имя} (...)» — прогресс по модулям
function parseMeasureProgress(text){
  // Общее число сборок (базовые + модули)
  const mTotal = text.match(/Всего сборок:\s*baseline\s*×\s*(\d+)\s*\+\s*(\d+)\s*модул/);
  if(mTotal){
    measureBaselineSteps = parseInt(mTotal[1], 10) || 0;
    const mods = parseInt(mTotal[2], 10) || 0;
    measureTotalSteps = measureBaselineSteps + mods;
    measureDoneSteps = 0;
    measureBaselineDone = 0;
    measureRunStartTime = Date.now();
    updateMeasureProgressUI();
    saveMeasureProgress();
    console.log('[measure] total steps:', measureTotalSteps, '(baseline', measureBaselineSteps, '+ modules', mods, ')');
    return;
  }
  // Завершённая базовая сборка платформы
  if(/^\s*✓\s+\S+:\s+baseline Flash=/.test(text)){
    measureBaselineDone += 1;
    measureDoneSteps = Math.min(measureBaselineSteps, measureBaselineDone);
    measureCurrentModuleName = '';
    updateMeasureProgressUI();
    saveMeasureProgress();
    return;
  }
  // Платформа, обрабатываемая в данный момент (базовая сборка без модулей):
  // «● [{idx}/{total}] Платформа: {env}»
  const mPlat = text.match(/\[(\d+)\/(\d+)\]\s*Платформа:\s*(\S+)/);
  if(mPlat){
    const idx = parseInt(mPlat[1], 10);
    measureCurrentModuleName = 'Платформа: ' + mPlat[3].trim();
    measureDoneSteps = Math.max(0, idx - 1);
    updateMeasureProgressUI();
    saveMeasureProgress();
    return;
  }
  // Начало компиляции модуля: «● [idx/total] имя (платформа)»
  const mStart = text.match(/^\s*●\s*\[(\d+)\/(\d+)\]\s*([^—(]+?)\s*(?:\(|—)/);
  if(mStart){
    const idx = parseInt(mStart[1], 10);
    const totalFromLog = parseInt(mStart[2], 10);
    const name = mStart[3].trim();
    if(totalFromLog > 0){
      measureTotalSteps = measureBaselineSteps + totalFromLog;
    }
    measureCurrentModuleName = name;
    measureDoneSteps = measureBaselineSteps + Math.max(0, idx - 1);
    updateMeasureProgressUI();
    saveMeasureProgress();
    return;
  }
  // Строка модуля: «✓ [idx/total] имя (платформа): ...» или «✗ [idx/total] имя — ...»
  const mCur = text.match(/^\s*[✓✗]\s*\[(\d+)\/(\d+)\]\s*([^—(]+?)\s*(?:\(|—)/);
  if(mCur){
    const idx = parseInt(mCur[1], 10);
    const totalFromLog = parseInt(mCur[2], 10);
    const name = mCur[3].trim();
    if(totalFromLog > 0){
      measureTotalSteps = measureBaselineSteps + totalFromLog;
    }
    measureCurrentModuleName = name;
    // Номер из лога — источник истины: завершено (idx-1) модулей после базовых сборок.
    measureDoneSteps = measureBaselineSteps + Math.max(0, idx - 1);
    updateMeasureProgressUI();
    saveMeasureProgress();
    console.log('[measure] module:', idx, '/', totalFromLog, name);
  }
}

function saveMeasureProgress(){
  // Не сохраняем пустой прогресс (ничего не измерялось)
  if(measureTotalSteps === 0 && measureDoneSteps === 0 && measureCurrentModuleName === ''){
    return;
  }
  saveModalProc({type:'measure', scope: measureScope, modulePath: measureModulePath,
    platScope: measurePlatScope, label: document.getElementById('measureSub')?.textContent || '',
    platform: measurePlatform, totalSteps: measureTotalSteps, doneSteps: measureDoneSteps,
    baselineSteps: measureBaselineSteps, baselineDone: measureBaselineDone,
    startedAt: measureRunStartTime, currentModule: measureCurrentModuleName});
}

function updateMeasureProgressUI(){
  const wrap = document.getElementById('measureProgressWrap');
  if(!wrap) return;
  wrap.style.display = '';
  const fill = document.getElementById('measureProgressFill');
  const pt = document.getElementById('measureProgressText');
  const cm = document.getElementById('measureCurrentModule');
  const done = measureDoneSteps;
  const total = measureTotalSteps;
  const pct = total > 0 ? Math.round(done / total * 100) : 0;
  if(fill){ fill.style.width = Math.min(pct,100) + '%'; }
  if(pt){ pt.textContent = total > 0 ? 'Сборка ' + (done + 1) + ' из ' + total + ' сборок' : '—'; }
  if(cm){ cm.textContent = measureCurrentModuleName || '—'; }
  // ETA: среднее время одной сборки по прошедшему времени замера.
  // Оценка фиксируется как абсолютное время окончания (measureEtaEndTime) и
  // пересчитывается только при изменении числа завершённых сборок. Между
  // событиями лога секунды уменьшает таймер (tickMeasureEta).
  if(total > 0 && measureRunStartTime && done > 0){
    if(done !== measureEtaForDone || total !== measureEtaForTotal){
      const avg = (Date.now() - measureRunStartTime) / done;
      const remaining = Math.max(0, total - done);
      measureEtaEndTime = remaining > 0 ? Date.now() + avg * remaining : null;
      measureEtaForDone = done;
      measureEtaForTotal = total;
    }
  } else {
    measureEtaEndTime = null;
    measureEtaForDone = -1;
    measureEtaForTotal = -1;
  }
  renderMeasureEta();
}

function renderMeasureEta(){
  const et = document.getElementById('measureEtaText');
  if(!et) return;
  const total = measureTotalSteps;
  const done = measureDoneSteps;
  if(!(total > 0 && measureRunStartTime)){
    et.textContent = '—';
  } else if(done <= 0){
    et.textContent = 'оценка…';
  } else if(total - done <= 0){
    et.textContent = 'завершение…';
  } else if(measureEtaEndTime === null){
    et.textContent = 'оценка…';
  } else {
    const left = Math.max(0, measureEtaEndTime - Date.now());
    et.textContent = '≈ ' + formatEta(left) + ' осталось';
  }
}

function tickMeasureEta(){
  if(measureDone) return;
  renderMeasureEta();
}

function startMeasureEtaTimer(){
  stopMeasureEtaTimer();
  measureEtaTimer = setInterval(tickMeasureEta, 1000);
}

function stopMeasureEtaTimer(){
  if(measureEtaTimer){ clearInterval(measureEtaTimer); measureEtaTimer = null; }
}

function formatEta(ms){
  if(ms < 1000) return '<1 сек';
  const s = Math.round(ms / 1000);
  if(s < 60) return s + ' сек';
  const m = Math.floor(s / 60);
  const r = s % 60;
  if(m < 60) return m + ' мин ' + (r ? r + ' сек' : '');
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h + ' ч ' + (mm ? mm + ' мин' : '');
}

function measureFinish(){
  if(measureStream){ measureStream.close(); measureStream = null; }
  measureDone = true;
  stopMeasureEtaTimer();
  setMeasureButton('Закрыть', 'Закрыть', true, closeMeasureModal);
  clearModalProc();
  // Скрываем прогресс-блок
  const wrap = document.getElementById('measureProgressWrap');
  if(wrap){ wrap.style.display = 'none'; }
}

async function abortMeasure(){
  try{
    await fetch('/api/measure/abort', {method:'POST'});
  }catch(_){}
  // Сообщение «✗ Прервано» появится по событию error/aborted от потока.
}

async function startMeasure(scope, modulePath, label, platScope){
  if(!currentProject){ toast('Сначала откройте проект', 'error'); return; }
  measureScope = scope;
  measureModulePath = modulePath || '';
  measurePlatScope = platScope || 'current';
  const platSel = document.getElementById('platformSelect');
  measurePlatform = platSel ? platSel.value : '';
  const projLabel = label || ('Проект: ' + (currentProject.name === 'PlatformIO' ? 'PlatformIO' : `${currentProject.category} / ${currentProject.name}`));
  if(scope === 'module') setMeasureTitle('⚖️ Замер размера модуля');
  else if(scope === 'baseline') setMeasureTitle('⚖️ Замер размера прошивки без модулей');
  // Извлекаем имя модуля из пути для отображения в модалке до начала замера
  let currentModuleName = '';
  if(scope === 'module' && modulePath){
    currentModuleName = modulePath.split('/').pop();
  }

  setMeasureTitle(scope === 'module'
    ? '⚖️ Замер размера модуля'
    : scope === 'baseline'
      ? '⚖️ Замер размера прошивки без модулей'
      : '⚖️ Замер размера модулей');

  // Сохраняем состояние модалки до её открытия (чтобы measureCurrentModuleName восстанавливался из saved)
  saveModalProc({type:'measure', scope, modulePath, platScope: measurePlatScope,
    label: currentModuleName || (scope === 'module' ? 'Модуль: ' + modulePath.split('/').pop() : '') + ' · Платформа: ' + measurePlatform, platform: measurePlatform,
    totalSteps: 0, doneSteps: 0, baselineSteps: 0, baselineDone: 0,
    startedAt: Date.now(), currentModule: currentModuleName});

  openMeasureModal();
  // Устанавливаем имя модуля сразу после открытия модалки,
  // чтобы оно отображалось ДО начала компиляции первого модуля.
  measureCurrentModuleName = currentModuleName;
  document.getElementById('measureSub').textContent = currentModuleName || (scope === 'module' ? 'Модуль: ' + modulePath.split('/').pop() : '') + ' · Платформа: ' + measurePlatform;
  const mwrap = document.getElementById('measureProgressWrap');
  if(mwrap) mwrap.style.display = '';
  setMeasureButton('Отмена', 'Прервать замер', false, abortMeasure);
  updateMeasureProgressUI();
  // Снапшот базовых размеров до замера — для расчёта дельты по завершении
  measureBaselineBefore = scope === 'baseline' ? await fetchBaselineMap() : null;
  // Песочница: если IoTManager/модули обновились — спрашиваем пользователя.
  const sb = await ensureSandboxSync();
  if(sb === null){ closeMeasureModal(); return; } // пользователь отменил
  const r = await fetch('/api/measure/start', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ scope: scope, module: modulePath || '', platforms_scope: measurePlatScope,
      sync: true, recheck_sizes: !!sb.recheck_sizes })
  });
  const d = await r.json();
  if(!d.success){
    toast(d.error || 'Ошибка запуска замера', 'error');
    closeMeasureModal();
    return;
  }
  if(scope === 'baseline'){
    if(measurePlatScope === 'all'){
      document.getElementById('measureSub').textContent =
        'Все платформы (' + (measureBaselineBefore ? Object.keys(measureBaselineBefore).length : '?') + ')';
    } else if(measurePlatScope === 'all_old'){
      document.getElementById('measureSub').textContent =
        'Платформы старых версий' + (baselineOldCount ? ' (' + baselineOldCount + ')' : '');
    } else {
      document.getElementById('measureSub').textContent = 'Платформа: ' + measurePlatform;
    }
    saveModalProc({type:'measure', scope, modulePath, platScope: measurePlatScope,
      label: document.getElementById('measureSub').textContent, platform: measurePlatform,
      totalSteps: 0, doneSteps: 0, baselineSteps: 0, baselineDone: 0,
      startedAt: Date.now(), currentModule: ''});
  }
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
    if(failed && measureScope === 'module'){
      msg.textContent = '✗ Не удалось получить размер - модуль не компилируется, обратитесь к разработчику модуля.';
      msg.style.color = 'var(--danger)';
    } else if(failed){
      msg.textContent = '✗ Замер завершился с ошибками для части модулей';
      msg.style.color = 'var(--danger)';
    } else {
      msg.textContent = '✅ Замер размера завершён успешно.';
      msg.style.color = '#4caf50';
    }
    measureFinish();
    // Перечитываем модифицированные modinfo.json и обновляем размеры модулей и индикаторы
    await fetch('/api/modules/reload', {method:'POST'});
    if(measureScope === 'baseline'){
      if(!failed){
        // Дельта базового размера: сравниваем снапшоты платформ до/после замера
        const after = await fetchBaselineMap();
        const deltaText = baselineDeltaText(measureBaselineBefore, after);
        if(deltaText){ msg.textContent += deltaText; }
      }
      loadPlatforms();
    }
    await loadCompatibility();
    renderModules();
    updateGauge();
    // Замер отдельного модуля: показываем его результаты (Flash/RAM)
    if(!failed && measureScope === 'module'){
      const comp = moduleCompat[measureModulePath];
      if(comp && comp.sizeState === 'ok'){
        msg.textContent = `✅ Замер размера модуля завершён успешно; ${comp.size || 0} B Flash, ${comp.ram || 0} B RAM.`;
      }
    }
  });
  measureStream.addEventListener('error', e => {
    // Обрыв соединения (например, перезагрузка страницы) приходит без e.data —
    // замер на сервере продолжается, состояние модалки не очищаем.
    let d = null;
    try{ d = e.data ? JSON.parse(e.data) : null; }catch(_){}
    if(!d) return;
    let aborted = false, txt = 'Ошибка замера';
    if(d.aborted) aborted = true; if(d.error) txt = d.error;
    if(aborted){
      const msg = document.getElementById('measureSuccessMsg');
      msg.style.display = 'block';
      msg.textContent = '✗ Прервано';
      msg.style.color = 'var(--danger)';
    } else {
      const errEl = document.getElementById('measureError');
      errEl.style.display = 'block';
      errEl.textContent = '❌ ' + txt;
    }
    measureFinish();
  });
  measureStream.addEventListener('finish', () => {
    if(measureStream){ measureStream.close(); measureStream = null; }
  });
  measureStream.onerror = () => {
    if(!measureDone){
      const errEl = document.getElementById('measureError');
      errEl.style.display = 'block';
      errEl.textContent = '⚠️ Соединение с замером потеряно. Если замер ещё идёт, обновите страницу.';
    }
  };
}
