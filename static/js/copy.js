

document.addEventListener('keydown', e => {
  if(e.key === 'Escape'){
    // Не закрывать сканирование/получение файлов по Escape
    if(noCloseOverlay) return;
    closeModal();
    return;
  }
  // Enter в модалке = клик по главной кнопке (Создать/Копировать/Переименовать)
  if(e.key === 'Enter'){
    const overlay = document.getElementById('modalOverlay');
    if(overlay.classList.contains('active')){
      const primary = overlay.querySelector('.modal-actions .btn-primary');
      if(primary){ e.preventDefault(); primary.click(); }
    }
  }
});

// ==================== Копирование из устройства ====================
async function loadDeviceListForCopy(){
  try {
    const r = await fetch('/api/devices/list-all');
    const d = await r.json();
    if(!d.success) return [];
    return d.devices || [];
  } catch(e) {
    return [];
  }
}

function updateCopyFromDeviceButton(){
  loadDeviceListForCopy().then(devices => {
    const btn = document.getElementById('btnCopyFromDevice');
    if(!btn) return;
    // Кнопка настроек: есть хотя бы один settings.json в RAM/FS
    const hasSettings = devices && devices.some(d => d.ram_settings || d.fs_settings);
    btn.disabled = !hasSettings;
    btn.title = hasSettings ? 'Скопировать все значения из устройства' : 'Нет устройств с settings.json';
    // Кнопка модулей: есть хотя бы один profile.json (RAM) или flashProfile.json (FS)
    const btnMod = document.getElementById('btnCopyModulesFromDevice');
    if(!btnMod) return;
    const hasProfile = devices && devices.some(d => d.ram_profile || d.fs_profile);
    btnMod.disabled = !hasProfile;
    btnMod.title = hasProfile ? 'Скопировать состав модулей из устройства' : 'Нет устройств с profile.json/flashProfile.json';
  });
}

// Пункты вида "имя (ip) / RAM|FS" только для устройств с нужным файлом
function deviceSourceOptions(devices, fileFlag){
  const opts = [];
  for(const d of devices || []){
    const label = d.ip ? `${d.name} (${d.ip})` : d.name;
    if(d[fileFlag('ram')]) opts.push({key: d.key, section: 'ram', label: `${label} / RAM`});
    if(d[fileFlag('fs')]) opts.push({key: d.key, section: 'fs', label: `${label} / FS`});
  }
  return opts;
}

async function showCopyFromDeviceModal(fieldsStr, groupTitle){
  const devices = await loadDeviceListForCopy();
  const opts = deviceSourceOptions(devices, sec => sec + '_settings');
  if(opts.length === 0){ toast('Нет устройств с settings.json в RAM/FS','info'); return; }
  const options = opts.map(o => `<option value="${esc(o.key)}|${o.section}">${esc(o.label)}</option>`).join('');
  showModal(`<h3>Копировать значения</h3>
    <p style="font-size:12px;color:var(--muted);margin-bottom:10px">${groupTitle ? 'Группа: ' + esc(groupTitle) : 'Все поля, кроме id, ip и root'}</p>
    <div class="form-row"><label>Из устройства:</label><select id="copyDevSrc">${options}</select></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Скопировать значения из выбранного устройства" onclick="doCopyFromDevice('${esc(fieldsStr)}')">Копировать</button></div>`);
}

async function doCopyFromDevice(fieldsStr){
  const [deviceKey, section] = document.getElementById('copyDevSrc').value.split('|');
  if(!deviceKey) { toast('Выберите устройство','warning'); return; }
  const r = await fetch(`/api/device/settings?key=${encodeURIComponent(deviceKey)}&section=${section}`);
  const d = await r.json();
  if(!d.success){ toast(d.error||'Ошибка','error'); return; }
  const src = d.settings || {};
  // Поля для копирования: если fieldsStr задан — только указанные, иначе все поля
  // Исключаем служебные поля устройства
  const skipKeys = new Set(['id', 'ip', 'root']);
  let fields = fieldsStr ? fieldsStr.split(',').filter(k=>k) : Object.keys(src).filter(k => !skipKeys.has(k));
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

async function showCopyModulesFromDevice(){
  const devices = await loadDeviceListForCopy();
  const opts = deviceSourceOptions(devices, sec => sec + '_profile');
  if(opts.length === 0){ toast('Нет устройств с profile.json/flashProfile.json в RAM/FS','info'); return; }
  const options = opts.map(o => `<option value="${esc(o.key)}|${o.section}">${esc(o.label)}</option>`).join('');
  showModal(`<h3>Копировать модули</h3>
    <div class="form-row"><label>Из устройства:</label><select id="copyModDevSrc">${options}</select></div>
    <div class="modal-actions"><button title="Закрыть без сохранения" onclick="closeModal()">Отмена</button><button class="btn-primary" title="Копировать модули из выбранного устройства" onclick="doCopyModulesFromDevice()">Копировать</button></div>`);
}

async function doCopyModulesFromDevice(){
  const [deviceKey, section] = document.getElementById('copyModDevSrc').value.split('|');
  if(!deviceKey) { toast('Выберите устройство','warning'); return; }
  const r = await fetch(`/api/device/profile?key=${encodeURIComponent(deviceKey)}&section=${section}`);
  const d = await r.json();
  if(!d.success){ toast(d.error||'Ошибка','error'); return; }
  // 1) Платформа из default_envs (если указана) — включает/отключает несовместимые модули
  if(d.default_envs){
    const pr = await fetch('/api/platform/change', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({platform:d.default_envs})});
    const pd = await pr.json();
    if(!pd.success){ toast(pd.error||'Ошибка смены платформы','error'); return; }
  }
  // 2) Активные модули с устройства.
  // Профиль устройства хранит {section: [{path, active}]}, а /api/modules/sync
  // ждёт {section: {path: bool}} — конвертируем.
  const syncMap = {};
  for(const [sec, arr] of Object.entries(d.modules || {})){
    if(Array.isArray(arr)){
      syncMap[sec] = {};
      for(const m of arr) syncMap[sec][m.path] = !!m.active;
    } else syncMap[sec] = arr;
  }
  const sr = await fetch('/api/modules/sync', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({modules: syncMap})});
  const sd = await sr.json();
  if(sd.success){
    closeModal();
    // Перечитываем конфиг — бэкенд обновил платформу и модули
    configData = await (await fetch('/api/config')).json();
    await loadCompatibility();
    renderModules();
    updateGauge();
    const sel = document.getElementById('platformSelect');
    if(sel) sel.value = configData?.projectProp?.platformio?.default_envs || sel.value;
    toast('Модули скопированы' + (d.default_envs ? ` (платформа: ${d.default_envs})` : ''), 'success');
  } else toast(sd.error||'Ошибка','error');
}


