# Архитектура MagicIoTm

> Объяснение (**Explanation**): как устроена панель MagicIoTm. Инструкции — в
> [guides/](guides/), справочники — в [reference/](reference/).
>
> Документация по самой прошивке IoTManager (её сетевое ядро, модули, веб-сервер)
> — в репозитории `IoTManager`, каталог `docs/`. MagicIoTm — отдельный проект.

## 1. Обзор

**MagicIoTm** — локальная веб-панель (Python **Flask**) для управления
проектами, конфигурацией, сборкой, замером размеров, прошивкой и мониторингом
устройств с прошивкой **IoTManager** (ESP8266 / ESP8285 / ESP32 всех мастей,
BK7231N / LibreTiny).

Панель не заменяет прошивку и PlatformIO, а оркестрирует их:

- готовит проект к сборке (`PrepareProject.py` → `platformio.ini`, `API.cpp`, `data_svelte`);
- запускает сборку FS (`buildfs`) и прошивки (`build`) через PlatformIO;
- измеряет размер прошивки по модулям (`measure_size/measure.py`);
- прошивает устройство по USB (esptool) и по воздуху (OTA);
- находит устройства в сети (multicast-UDP), хранит их файловые системы и
  позволяет править конфигурацию.

**Отдельный проект.** MagicIoTm вынесен в собственный репозиторий, который
лежит **рядом** с репозиторием прошивки (на одном уровне, без вложенности в
`tools/`):

```
<родитель>/
├── IoTManager/      # репозиторий прошивки (src/, include/, platformio.ini, myProfile.json, tools/...)
└── magiciotm/       # этот репозиторий (панель)
```

Пути вычисляются в [`iotm_paths.py`](../iotm_paths.py):

| Переменная | Значение | Назначение |
|---|---|---|
| `MAGICIOTM_ROOT` | корень панели | `projects/`, `devices/`, `measure_size/` |
| `IOTM_SOURCE_ROOT` | `<родитель>/IoTManager` | настоящий IoTManager — **только чтение** |
| `IOTM_ROOT` | `.iotm_sandbox/` внутри панели | песочница: рабочая копия, куда пишут сборка и замер |

Обе переменные переопределяются окружением: `IOTM_SOURCE_ROOT` (другой клон
IoTManager) и `IOTM_SANDBOX_ROOT` (вынести песочницу на быстрый диск). Старое
значение `IOTM_ROOT`, указывавшее на исходный репозиторий, намеренно больше не
используется — чтобы случайно не писать в источник.

## 2. Песочница: IoTManager не изменяется

Сборка и замер по своей природе пишут рядом с исходниками (`src/modules/API.cpp`,
`platformio.ini`, `.pio/build`, `data_svelte`, образы ФС). Чтобы не трогать
смежный репозиторий, панель работает в **рабочей копии** — `.iotm_sandbox/`
(gitignored, см. [`utils/sandbox.py`](../utils/sandbox.py)).

- `IOTM_SOURCE_ROOT` — настоящий IoTManager: список модулей и платформ,
  исходники для синхронизации (только чтение).
- `IOTM_ROOT` — песочница: сюда пишут PrepareProject, PlatformIO и `measure.py`.

**Проверка версий перед синхронизацией.** Перед сборкой/замером панель
сравнивает версии IoTManager (`FIRMWARE_VERSION` из `include/Const.h` и git HEAD)
и `about.moduleVersion` каждого модуля в источнике с тем, что записано в снимке
песочницы (`.iotm_sandbox/.sandbox_versions.json`). Если что-то обновилось, API
возвращает `409` с `code: "sandbox_sync"` и списком изменений
(`GET /api/sandbox/status`), а UI спрашивает: обновить песочницу (и пересчитать
ли размеры — все / только изменившихся модулей) или отменить. Согласие —
`POST /api/sandbox/sync` (или `sync: true` в `/api/build/start`,
`/api/measure/start`). Исходный IoTManager при этом не меняется.

Таблица размеров (`measure_size/*.json`) при пересчёте **не сбрасывается**:
замеры новых версий дописываются в историю, а пересчёт текущих версий обновляет
существующие записи (`utils/mod_sizes.py`).

## 3. Слои приложения

```
app.py            # точка входа: Flask, CORS, регистрация Blueprint'ов, init()
iotm_paths.py     # MAGICIOTM_ROOT, IOTM_SOURCE_ROOT, IOTM_ROOT (песочница)
state/globals.py  # глобальное состояние (проект, кэши, устройства, блокировки)
core/             # бизнес-логика
  config.py       # платформы, modinfo, размеры FLASH/RAM/FS, совместимость
  devices.py      # multicast, пинг, статусы (FSM), папки устройств, сканирование
  devices_header.py # константы и общие заголовки устройств
  wifi.py         # WiFi-антенна: поиск AP-сетей модулей (iotm*) в эфире
  builder.py      # сборка (обёртка над utils/build.py)
  measurer.py     # замер размеров (обёртка над utils/measure_run.py)
  flasher.py      # USB-прошивка / esptool (обёртка)
  ota.py          # OTA-прошивка (обёртка над utils/ota.py)
routes/           # Flask Blueprint'ы (14)
utils/            # реализация
  projects.py     # категории/проекты, валидация, история, бэкапы
  build.py        # сборка через PlatformIO (subprocess), парсинг размеров
  PrepareProject.py # подготовка проекта: platformio.ini, API.cpp, data_svelte
  measure_run.py  # запуск measure.py, прогресс, abort
  ota.py          # OTA: локальный HTTP-сервер .bin, шаги, копирование data_svelte
  flash.py        # USB-прошивка через pio upload / uploadfs
  esptool_tools.py   # проверка/установка/обновление esptool
  platformio_tools.py# проверка/установка/обновление PlatformIO
  ws_client.py    # WebSocket/HTTP-клиент к устройствам (RAM/FS, запись)
  sandbox.py      # рабочая копия IoTManager, проверка и синхронизация версий
  mod_sizes.py    # хранилище размеров модулей (история по версиям)
  app_update.py   # проверка/установка обновлений самой панели (VERSION)
measure_size/     # замер размеров модулей (своя копия, независимая от IoTManager)
static/           # frontend (SPA, vanilla JS)
  index.html      # разметка и подключение css/js; favicon.png
  css/style.css   # стили
  js/*.js         # app, devices, editor, projects, build, copy (подключаются в этом порядке)
projects/         # проекты пользователя (gitignored)
devices/          # папки устройств (gitignored)
.iotm_sandbox/    # рабочая копия IoTManager для сборки/замера (gitignored)
```

Ранее панель была монолитом `app.py` (~1700 строк); декомпозиция на
`state/ + core/ + routes/` — см. [decisions/0001](decisions/0001-magiciotm-blueprint-architecture.md).
По сравнению с моментом выноса панели в отдельный репозиторий добавлены
`core/wifi.py`, `core/devices_header.py`, `utils/sandbox.py`, `utils/mod_sizes.py`,
`utils/app_update.py`, `utils/platformio_tools.py` и Blueprint'ы `sandbox` и `updates`.

## 4. Менеджер устройств

- Обнаружение по multicast-UDP (группа `239.255.255.255`, порт `4210`); прошивка
  рассылает презентацию раз в 60 секунд.
- Папка устройства: `devices/<имя> <id>/` (разделитель — пробел; легаси `_`
  распознаётся) с разделами `RAM/` и `FS/` и метаданными `.device.json`.
- **RAM**: скачивание по WebSocket-командам `/config|` и `/profile|` (порт 81)
  файлов `items.json`, `widgets.json`, `config.json`, `scenario.txt`,
  `settings.json`, `ota.json`, `profile.json`. Запись обратно — только для
  `config.json`, `scenario.txt`, `settings.json` (обратные команды `/gifnoc|`,
  `/oiranecs|`, `/sgnittes|`), плюс `layout.json` (`/tuoyal|`) и `devlist.json`
  (`/tsil|`).
- **FS**: рекурсивное скачивание по HTTP (порт 80): `/list?dir=` и
  `/<path>?download=1`. Обратной записи на устройство для FS нет (только локально).
- Сканирование сети: до 64 пингов параллельно, прогресс по SSE, ручное добавление
  по IP.
- **WiFi-антенна** ([`core/wifi.py`](../core/wifi.py)): панель сканирует эфир
  (`netsh wlan show networks`, на Linux — `nmcli`), находит точки доступа модулей
  с префиксом `iotm*`, умеет подключиться к AP модуля (`192.168.4.1`), найти его
  и вернуться в «домашнюю» сеть. Подробно — [reference/magiciotm-api.md](reference/magiciotm-api.md#wifi-антенна-точки-доступа-модулей-iotm).
- Статусы устройств — конечный автомат (`_next_state` в
  [`core/devices.py`](../core/devices.py)), подробно:
  [reference/device-status-fsm.md](reference/device-status-fsm.md).

## 5. Сборка, замер и прошивка

- **Сборка**: подготовка профиля (`PrepareProject.py`) → сборка FS (`buildfs`) →
  сборка прошивки (`build`); поэтапный SSE-лог, расчёт Flash/RAM/FS. Работает в
  песочнице `IOTM_ROOT`.
- **Замер размеров**: `measure_size/measure.py` в фоне; режимы: все модули /
  отдельный / baseline / профиль / без размера. Результаты пишутся в
  `measure_size/modinfo_sizes.json` (**история по версиям** модуля), базовые
  размеры платформ — в `measure_size/platforms.json`. `modinfo.json` (принадлежит
  IoTManager) панель не изменяет — см. [reference/data-formats.md](reference/data-formats.md#размеры-модулей).
- **USB**: esptool (автоустановка/обновление), определение чипа, режимы
  FS/прошивка/full, защита от нехватки flash.
- **OTA**: режимы firmware/fs/full; запись FS образом (`flash` —
  `littlefs.bin`/`spiffs.bin`) или пофайлово (`copy`); локальный HTTP-сервер `.bin`;
  проверка совместимости платформы. Для LibreTiny (`bk7231n`) OTA **прошивки**
  поддержана, запись образа ФС по воздуху невозможна.
- Ёмкость FS для расчёта размера берётся из `total_fs` в `platforms.json`, иначе —
  из размера собранного образа: `.pio/build/<env>/littlefs.bin` (ESP) либо
  `lt_littlefs.bin` в корне проекта (LibreTiny/bk7231n, таргет `tools/lt_fsbuild.py`).
- Проверка `scenario.txt`: скобки, if/then/else, циклические зависимости,
  неизвестные переменные относительно `config.json`, встроенные функции
  `ID.функция()` по `modinfo.json`/`sceninfo.json`.

## 6. Обновления панели

Версия приложения хранится в файле [`VERSION`](../VERSION) в корне репозитория
(теги и релизы GitHub не используются). При открытии панель читает `VERSION` из
ветки `main` репозитория `DmitriyTychina/magicIoTm`, сравнивает с локальным и
спрашивает пользователя о загрузке обновления. Без согласия файлы не изменяются;
проекты, устройства и локальные секреты остаются на месте. После установки
приложение можно перезапустить автоматически (через `restart.bat`). Реализация —
[`utils/app_update.py`](../utils/app_update.py), маршруты — `/api/app/update`,
`/api/app/restart`.

## 7. Ограничения панели

- Локальный инструмент **без аутентификации**, CORS открыт, возможен path
  traversal — использовать на доверенной машине и в доверенной сети.
- Работает на **Windows** (`.bat`, `netsh` для SSID, `ping -n`); на Unix
  сборка/прошивка работают, часть утилит адаптирована под Windows.
- Замер и сборка не могут выполняться одновременно (взаимная блокировка в API).
- Лимит записи файла на устройство — 50 КБ (один WebSocket-фрейм ESP).
- Требуется соседний репозиторий IoTManager (путь к нему — в `iotm_paths.py`).
