# Руководство: запуск панели, сборка и прошивка

> How-to документ. Устройство панели — [architecture.md](../architecture.md),
> справочник API — [reference/magiciotm-api.md](../reference/magiciotm-api.md).

## Требования

- **Панель MagicIoTm**: Python 3 и зависимости из `requirements.txt`
  (`flask>=3.0`, `flask-cors>=4.0`).
- **Сборка прошивки**: PlatformIO (CLI или VSCode-расширение). Панель умеет
  обнаружить отсутствие `pio` при старте и предложить установку из UI.
- **Соседний репозиторий IoTManager** (источник прошивки, только чтение) — путь
  см. [`iotm_paths.py`](../../iotm_paths.py).

## Запуск панели

Из корня репозитория MagicIoTm:

```
run.bat        # Windows: запуск сервера (python app.py)
restart.bat    # перезапуск
stop.bat       # остановка
stop.ps1       # остановка (PowerShell)
```

Либо вручную:

```bat
pip install -r requirements.txt
python app.py
```

Сервер доступен: **http://127.0.0.1:5005**

## Расположение на диске

MagicIoTm — отдельный репозиторий **рядом** с репозиторием прошивки:

```
<родитель>/
├── IoTManager/      # прошивка (src/, include/, platformio.ini, myProfile.json, tools/...)
└── magiciotm/       # панель (этот репозиторий)
```

Сборка и замер идут в **песочнице** `.iotm_sandbox/` внутри панели — исходный
IoTManager не изменяется. Пути переопределяются переменными окружения
`IOTM_SOURCE_ROOT` (настоящий IoTManager) и `IOTM_SANDBOX_ROOT` (рабочая копия).

## Обычный рабочий цикл в панели

1. Открыть проект (автоматически открывается последний открытый).
2. Подготовить проект к сборке — этап «Подготовка профиля (PrepareProject)».
3. **Сборка**: сначала «Сборка файловой системы (buildfs)», затем «Сборка
   прошивки (build)».
4. Подключиться к устройству (раздел «Устройства»).
5. Записать файловую систему (FS) и/или прошивку (кнопка «🚀 Загрузка»).

Перед сборкой/замером панель сверяет версии IoTManager и модулей с песочницей.
Если источник обновился, появится вопрос о синхронизации песочницы (и
пересчёте размеров) — см. [architecture.md](../architecture.md#2-песочница-iotmanager-не-изменяется).

## Сборка прошивки вручную (PlatformIO)

То же самое можно сделать без панели — прямо в песочнице `IOTM_ROOT`. Окружения
заданы секциями `[env:*]` в `platformio.ini`; `default_envs` определяет профиль
проекта (`myProfile.json` → `projectProp.platformio.default_envs`).

```bash
# Установить зависимости
pio pkg install

# Сборка окружения по умолчанию
pio run

# Сборка конкретной платы
pio run -e esp8266_4mb
pio run -e esp32s2_4mb
pio run -e bk7231n

# Загрузка на устройство
pio run -e esp32s2_4mb --target upload

# Мониторинг порта
pio device monitor
```

Ручные шаги для конкретного окружения:

1. Подготовить проект: `python PrepareProject.py -p myProfile.json`.
2. Собрать файловую систему: `pio run -t buildfs -e esp32_4mb`.
3. Собрать прошивку: `pio run -e esp32_4mb`.
4. Записать на устройство (по USB/сети).

> Подробности по самой прошивке (варианты веб-сервера, особенности платформ,
> список `[env:*]`) — в документации репозитория **IoTManager** (каталог `docs/`).

> **Важно про `extra_scripts`.** Проектный `platformio.ini` не должен
> подключать через `extra_scripts` скрипты, которых нет в `tools/` рабочего
> дерева (песочницы). Если ссылка указывает на отсутствующий файл, PlatformIO
> падает ещё на шаге `buildfs` с ошибкой `missing SConscript file
> 'tools\\<имя>.py'`. Пример: `pre:tools/version_bump.py` — скрипт авто-версии
> есть только в отдельных ветках IoTManager; в текущей ветке его нет, поэтому
> из `extra_scripts` проектного `platformio.ini` такие строки нужно убрать.

## Замер размеров прошивки

```bash
# из папки measure_size (после активации venv):
python measure.py --dry-run
python measure.py --env esp32_4mb

# или из корня magicIoTm:
measure_size/venv/bin/python measure_size/measure.py --env esp32_4mb
```

Скрипт замеряет прирост размера прошивки (flash/RAM) для каждого модуля и
сохраняет результат в **`measure_size/modinfo_sizes.json`** (история по версиям
модуля), а не в `modinfo.json`. Базовые размеры платформ — в
`measure_size/platforms.json`. Форматы — [reference/data-formats.md](../reference/data-formats.md).
