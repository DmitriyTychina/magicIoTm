# MagicIoTm — конфигуратор прошивок IoTManager

Веб-приложение на Python **Flask** для управления проектами и конфигурациями
IoT-устройств (**ESP8266 / ESP32** и совместимых платформ). Запустите `run.bat`
и откройте http://127.0.0.1:5005 — панель найдёт устройства с IoTManager-прошивкой
в локальной сети, позволит настроить и собрать прошивку (**PlatformIO**), записать её
по **USB** или **OTA** и редактировать конфигурацию устройства.

## Возможности

- **Управление проектами**: категории и проекты — создание/удаление/переименование/
  копирование/перенос. Защищённый проект PlatformIO работает напрямую с корневым
  `myProfile.json` (его нельзя переименовать, перенести или удалить). Автобэкап
  в `projects/.backups`, автооткрытие последнего проекта.
- **Конфигурация**: редактирование `iotmSettings`, модули через чекбоксы (`active`),
  копирование настроек/модулей из других проектов, импорт базового конфига из
  корневого `myProfile.json`, экспорт в JSON.
- **Валидация**: имя устройства — ≤ 64 символов, без пробелов, уникально в пределах
  всех проектов; AP SSID — уникален (может быть пустым).
- **Платформы**: выбор из `[env:*]` секций `platformio.ini`; при смене платформы
  несовместимые модули отключаются автоматически (по `usedLibs` в `modinfo.json`).
- **Индикаторы памяти**: FLASH / RAM / FS на основе `modinfo.json` и `platforms.json`.
- **Сборка**: PrepareProject → buildfs → build с поэтапным SSE-логом и расчётом размеров.
- **Замер размеров**: `measure_size/measure.py` в фоне (все/отдельный/baseline/профиль/без),
  SSE-прогресс, обновление кэшей `modinfo`/`platforms`.
- **Прошивка по USB**: esptool (проверка/установка/обновление), определение чипа,
  режимы FS/прошивка/full, защита при нехватке flash.
- **OTA**: режимы `firmware`/`fs`/`full`; запись FS образом (`flash`) или пофайлово
  (`copy`); локальный HTTP-сервер `.bin`; проверка совместимости платформы.
- **Менеджер устройств**: обнаружение по UDP-multicast (239.255.255.255:4210),
  фоновый пинг, сканирование сети, ручное добавление по IP, разделы **RAM** и **FS**
  (дерево + редактор с подсветкой), скачивание файлов с прогрессом, копирование
  настроек с устройства в проект.
- **Статусы устройств**: 🟢 зелёный / ⚪ серый / 🟡 жёлтый / 🔴 красный — конечный
  автомат (подробно: `docs/reference/device-status-fsm.md`).
- **Проверка scenario.txt**: скобки, if/then/else, циклические зависимости,
  неизвестные переменные относительно `config.json`, встроенные функции `ID.функция()`.

## Расположение на диске

magicIoTm — отдельный репозиторий, который лежит **рядом** с репозиторием прошивки
IoTManager (на одном уровне, без вложенности в `tools/`):

```
<родитель>/
├── IoTManager/      # репозиторий прошивки (src/, include/, platformio.ini, myProfile.json, tools/...)
└── magiciotm/       # этот репозиторий (панель)
```

Путь к IoTManager вычисляется относительно (`<родитель magiciotm>/IoTManager`,
см. `iotm_paths.py`). При необходимости его можно переопределить переменной
окружения `IOTM_SOURCE_ROOT` (например, чтобы панель работала с другим клоном/веткой).

### Песочница: IoTManager не изменяется

Сборка и замер размеров по своей природе пишут рядом с исходниками
(`src/modules/API.cpp`, `platformio.ini`, `.pio/build`, `data_svelte`, образы ФС).
Чтобы не трогать смежный репозиторий, панель работает в **рабочей копии** —
`.iotm_sandbox/` внутри magicIoTm (gitignored, см. `utils/sandbox.py`).

- `IOTM_SOURCE_ROOT` — настоящий IoTManager: только чтение (список модулей и
  платформ, исходники для синхронизации).
- `IOTM_ROOT` — песочница: именно сюда пишут PrepareProject, PlatformIO и measure.py.
  Путь можно переопределить переменной `IOTM_SANDBOX_ROOT` (например, на быстрый диск).

**Размеры модулей хранятся отдельно от `modinfo.json`** — в
`measure_size/modinfo_sizes.json` (см. `utils/mod_sizes.py`). `modinfo.json`
принадлежит IoTManager и приходит из него при синхронизации, поэтому панель
его не изменяет (раньше `measure.py` дописывал туда `sizeInfo`).
Формат — **история по версиям** модуля: `{ "<модуль>": [ {moduleVersion,
usedFLASH, usedRAM}, ... ] }`. При смене версии добавляется новая запись
(старая сохраняется) — для будущего показа истории размеров версий.
Актуальной считается запись с `moduleVersion` = `about.moduleVersion` модуля.

**Проверка версий перед синхронизацией.** Перед сборкой/замером панель
сравнивает версии IoTManager (`FIRMWARE_VERSION` из `include/Const.h` и git
HEAD) и `about.moduleVersion` каждого модуля в источнике с тем, что записано
в снимке песочницы (`.iotm_sandbox/.sandbox_versions.json`). Если что-то
обновилось, API возвращает `409` с `code: "sandbox_sync"` и списком изменений
(`/api/sandbox/status`), а UI спрашивает пользователя: обновить песочницу
(и пересчитать ли размеры — все/только изменившихся модулей) или отменить.
Согласие — `POST /api/sandbox/sync` (или `sync: true` в `/api/build/start`,
`/api/measure/start`); исходный IoTManager при этом не меняется.

## Структура проекта

```
magiciotm/
├── app.py                  # Точка входа: Flask, CORS, регистрация Blueprint'ов, init()
├── iotm_paths.py           # MAGICIOTM_ROOT, IOTM_SOURCE_ROOT, IOTM_ROOT (песочница)
├── state/globals.py        # Глобальное состояние (проект, кэши, устройства, блокировки)
├── core/                   # Бизнес-логика
│   ├── config.py           # Платформы, modinfo, размеры FLASH/RAM/FS, совместимость
│   ├── devices.py          # Multicast, пинг, статусы, папки устройств, сканирование сети
│   ├── builder.py          # Сборка (обёртка над utils/build.py)
│   ├── measurer.py         # Замер размеров (обёртка над utils/measure_run.py)
│   ├── flasher.py          # USB-прошивка / esptool (обёртка)
│   └── ota.py              # OTA-прошивка (обёртка над utils/ota.py)
├── routes/                 # Flask Blueprint'ы (12): projects, config, modules, build,
│                           #   measure, platforms, tools, validation, upload, ota, scenario, devices
├── utils/                  # Реализация
│   ├── projects.py         # Категории/проекты, валидация, история, бэкапы
│   ├── build.py            # Сборка через PlatformIO (subprocess), парсинг размеров
│   ├── PrepareProject.py   # Подготовка проекта: platformio.ini, API.cpp, data_svelte
│   ├── measure_run.py      # Запуск measure.py, прогресс, abort
│   ├── ota.py              # OTA: локальный HTTP-сервер .bin, шаги, копирование data_svelte
│   ├── flash.py            # USB-прошивка через pio upload / uploadfs
│   ├── esptool_tools.py    # Проверка/установка/обновление esptool
│   └── ws_client.py        # WebSocket/HTTP-клиент к устройствам (RAM/FS, запись)
├── measure_size/           # Замер размеров модулей (своя копия, независимая от IoTManager)
│   ├── measure.py          # Скрипт замера (работает в песочнице IOTM_ROOT, см. utils/sandbox.py)
│   └── platforms.json      # Кэш платформ (baseline/total)
├── static/index.html       # Frontend (SPA, vanilla JS); favicon.png
├── projects/               # Проекты пользователя (gitignored)
├── devices/                # Папки устройств (gitignored)
├── run.bat / restart.bat / stop.bat / stop.ps1
└── requirements.txt        # flask>=3.0, flask-cors>=4.0
```

## Быстрый старт

```
run.bat        # Windows: запуск сервера (python app.py)
restart.bat    # перезапуск
stop.bat       # остановка
# вручную: pip install -r requirements.txt && python app.py
```

Сервер: **http://127.0.0.1:5005**.

## Ограничения

- Панель — локальный инструмент **без аутентификации**; CORS открыт; возможен path
  traversal. Используйте на доверенной машине и в доверенной сети.
- Работает на **Windows** (`.bat`, `netsh` для SSID, `ping -n`); на Unix сборка/прошивка
  работают, часть утилит адаптирована под Windows.
- Замер и сборка не могут выполняться одновременно (взаимная блокировка в API).
- Размер файла для записи на устройство ограничен 50 КБ (один WebSocket-фрейм ESP).
- Требуется соседний репозиторий IoTManager (путь к нему см. `iotm_paths.py`).

## Документация

Документация проекта прошивки (архитектура, API, FSM) живёт в репозитории IoTManager
(каталог `docs/`): справочник API `docs/reference/magiciotm-api.md`, руководство
`docs/guides/use-magiciotm.md`, FSM `docs/reference/device-status-fsm.md`.