"""
Хранилище размеров модулей (Flash/RAM) — отдельно от modinfo.json.

Зачем
-----
modinfo.json принадлежит IoTManager (его синхронизирует песочница из
родительского репозитория) и не должен содержать наших замеров: иначе файл
«грязнится» и при следующей синхронизации наши размеры могут быть
перезаписаны. Поэтому результаты замера хранятся в отдельном JSON:

    <magicIoTm>/measure_size/modinfo_sizes.json

История по версиям
------------------
При смене версии модуля запись НЕ перезаписывается, а добавляется новая —
так сохраняется история размеров по версиям (для будущего показа):

    {
      "<имя_модуля>": [                       # список записей-версий
        {
          "moduleVersion": "1.0",             # версия, для которой снят размер
          "usedFLASH": { "esp32_4mb": 12345, ... },
          "usedRAM":   { "esp32_4mb": 6789, ... }
        },
        {
          "moduleVersion": "2.0",
          "usedFLASH": { "esp32_4mb": 13000 },
          "usedRAM":   { "esp32_4mb": 700 }
        }
      ]
    }

Старый формат (одна запись-словарь на модуль) поддерживается при чтении: он
приводится к списку из одной записи. Записи в списке упорядочены от старой к
новой; актуальная версия — последняя (или та, у которой moduleVersion совпал
с about.moduleVersion модуля).

Ключ — имя модуля (каталог), как и в кэше scan_modinfo (globals.modinfo_cache).
Значение "-" — ошибка компиляции/не удалось измерить (как и раньше).

Чтение / запись — атомарно (temp + os.replace) с блокировкой потока, чтобы
параллельные запросы /api/size не видели полузаписанный файл.
"""

import json
import logging
import os
import threading

from iotm_paths import MAGICIOTM_ROOT

logger = logging.getLogger(__name__)

# Файл размеров — в magicIoTm (рядом с platforms.json), а не в IoTManager.
SIZES_FILE = os.path.join(MAGICIOTM_ROOT, 'measure_size', 'modinfo_sizes.json')

_lock = threading.Lock()


def sizes_file():
    return SIZES_FILE


def _as_history(entry):
    """Приводит запись модуля к списку записей-версий (совместимость форматов)."""
    if isinstance(entry, list):
        return [e for e in entry if isinstance(e, dict)]
    if isinstance(entry, dict):
        # старый плоский формат: {moduleVersion, usedFLASH, usedRAM}
        if "moduleVersion" in entry or "usedFLASH" in entry or "usedRAM" in entry:
            return [entry]
    return []


def load_sizes():
    """Словарь {имя_модуля: [ {moduleVersion, usedFLASH, usedRAM}, ... ]}."""
    try:
        with open(SIZES_FILE, 'r', encoding='utf-8') as f:
            data = json.load(f)
        if isinstance(data, dict):
            return {name: _as_history(entry) for name, entry in data.items()}
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001
        logger.error(f"modinfo_sizes.json: {e}")
    return {}


def save_sizes(data):
    """Атомарная запись всех размеров (temp + replace).

    data — {имя_модуля: [записи-версии]} (или плоский старый формат — он
    тоже запишется как есть).
    """
    path = SIZES_FILE
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with _lock:
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=4, sort_keys=True)
        os.replace(tmp, path)


def _upsert_entry(history, module_version, platform, used_flash, used_ram):
    """Находит/добавляет запись версии в истории и обновляет платформу."""
    entry = None
    for e in history:
        if e.get("moduleVersion") == module_version:
            entry = e
            break
    if entry is None:
        entry = {"moduleVersion": module_version, "usedFLASH": {}, "usedRAM": {}}
        history.append(entry)
    if not isinstance(entry.get("usedFLASH"), dict):
        entry["usedFLASH"] = {}
    if not isinstance(entry.get("usedRAM"), dict):
        entry["usedRAM"] = {}
    entry["usedFLASH"][platform] = used_flash
    entry["usedRAM"][platform] = used_ram
    return entry


def set_module_size(module_name, module_version, platform, used_flash, used_ram):
    """Записывает размер модуля для платформы (с историей по версиям).

    Если версии ещё нет — добавляется новая запись в список (старые версии
    сохраняются). Если запись для этой версии уже есть — обновляются только
    usedFLASH/usedRAM для указанной платформы.
    """
    data = load_sizes()
    history = data.get(module_name)
    if not isinstance(history, list):
        history = _as_history(history)
    entry = _upsert_entry(history, module_version, platform, used_flash, used_ram)
    data[module_name] = history
    save_sizes(data)
    return entry


def merge_into_cache(cache):
    """Подмешивает размеры из файла в кэш scan_modinfo ({имя: {...}}).

    Для модуля из кэша берётся запись его актуальной версии
    (about.moduleVersion); если записи для этой версии нет, размеры модулю
    не подменяются (остаются пустыми). Поддерживается история: ищем запись с
    нужным moduleVersion. Возвращает число применённых записей.
    """
    sizes = load_sizes()
    applied = 0
    for name, history in sizes.items():
        records = _as_history(history)
        if not records:
            continue
        rec = cache.get(name)
        if rec is None:
            # модуля нет в IoTManager — не добавляем фантомный модуль
            continue
        module_version = (rec.get("about") or {}).get("moduleVersion")
        entry = None
        for e in records:
            if e.get("moduleVersion") == module_version:
                entry = e
                break
        if entry is None:
            # записи для актуальной версии нет — размер не показываем
            continue
        rec["usedFLASH"] = dict(entry.get("usedFLASH") or {})
        rec["usedRAM"] = dict(entry.get("usedRAM") or {})
        rec["sizeVersion"] = module_version
        rec["sizeHistory"] = records
        applied += 1
    return applied


def get_size_for_version(module_name, module_version):
    """Запись размеров модуля, если она снята для данной версии (иначе None)."""
    for entry in _as_history(load_sizes().get(module_name)):
        if entry.get("moduleVersion") == module_version:
            return entry
    return None


def get_history(module_name):
    """Все сохранённые записи размеров модуля (история по версиям)."""
    return _as_history(load_sizes().get(module_name))
