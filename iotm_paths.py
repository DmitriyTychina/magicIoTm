"""
Единый источник путей magicIoTm.

magicIoTm — отдельный репозиторий, который лежит РЯДОМ с репозиторием
прошивки IoTManager (на одном уровне, без вложенности в tools/):

    <родитель>/
    ├── IoTManager/      # репозиторий прошивки (src/, include/, platformio.ini, myProfile.json, tools/...)
    └── magiciotm/       # этот репозиторий (панель)

- MAGICIOTM_ROOT   — корень панели (сюда пишутся projects/, devices/, measure_size/).
- IOTM_SOURCE_ROOT — корень настоящего репозитория IoTManager (ТОЛЬКО ЧТЕНИЕ).
                     По умолчанию `<родитель magiciotm>/IoTManager`; можно
                     переопределить переменной окружения IOTM_SOURCE_ROOT.
- IOTM_ROOT        — рабочее дерево прошивки, с которым работают сборка,
                     PrepareProject и замер: песочница внутри magicIoTm
                     (`.iotm_sandbox`, см. utils/sandbox.py). именно сюда
                     пишутся src/modules/API.cpp, platformio.ini, modinfo.json,
                     .pio/build и data_svelte — исходный IoTManager не меняется.
                     Переопределяется переменной окружения IOTM_SANDBOX_ROOT
                     (например, чтобы вынести песочницу на быстрый диск).

ВНИМАНИЕ: старые переменные окружения IOTM_ROOT больше не используются для
чтения из IoTManager — это сделано намеренно, чтобы случайно заданное значение
не привело к записи в исходный репозиторий.
"""

import os

# Корень панели magicIoTm (каталог, где лежит этот файл).
MAGICIOTM_ROOT = os.path.dirname(os.path.abspath(__file__))

# Корень настоящего репозитория IoTManager (источник, только чтение).
_DEFAULT_IOTM_SOURCE_ROOT = os.path.join(os.path.dirname(MAGICIOTM_ROOT), 'IoTManager')
IOTM_SOURCE_ROOT = os.path.abspath(
    os.environ.get('IOTM_SOURCE_ROOT') or _DEFAULT_IOTM_SOURCE_ROOT
)

# Песочница — рабочая копия IoTManager внутри magicIoTm.
_DEFAULT_SANDBOX = os.path.join(MAGICIOTM_ROOT, '.iotm_sandbox')
IOTM_ROOT = os.path.abspath(os.environ.get('IOTM_SANDBOX_ROOT') or _DEFAULT_SANDBOX)
