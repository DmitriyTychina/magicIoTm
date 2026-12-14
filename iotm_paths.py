"""
Единый источник путей magicIoTm.

magicIoTm — отдельный репозиторий, который лежит РЯДОМ с репозиторием
прошивки IoTManager (на одном уровне, без вложенности в tools/):

    <родитель>/
    ├── IoTManager/      # репозиторий прошивки (src/, include/, platformio.ini, myProfile.json, tools/...)
    └── magiciotm/       # этот репозиторий (панель)

- MAGICIOTM_ROOT — корень панели (сюда пишутся projects/, devices/, measure_size/).
- IOTM_ROOT      — корень IoTManager. По умолчанию это соседняя папка
                   `<родитель magiciotm>/IoTManager`; можно переопределить
                   переменной окружения IOTM_ROOT (например, для работы
                   с другой веткой/клоном).
"""

import os

# Корень панели magicIoTm (каталог, где лежит этот файл).
MAGICIOTM_ROOT = os.path.dirname(os.path.abspath(__file__))

# Корень репозитория IoTManager. По умолчанию — соседняя папка IoTManager.
# Переопределяется переменной окружения IOTM_ROOT.
_DEFAULT_IOTM_ROOT = os.path.join(os.path.dirname(MAGICIOTM_ROOT), 'IoTManager')
IOTM_ROOT = os.path.abspath(os.environ.get('IOTM_ROOT') or _DEFAULT_IOTM_ROOT)
