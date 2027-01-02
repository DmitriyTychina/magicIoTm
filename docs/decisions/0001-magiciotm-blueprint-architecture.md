# ADR-0001: Декомпозиция app.py MagicIoTm на blueprint'ы

- **Статус**: принято (коммит `f28e7cf1`, 2026-09-09)
- **Дата**: 2026-09-09
- **Контекст**

  `app.py` панели MagicIoTm вырос в монолит (~1700 строк): Flask-маршруты,
  сетевой слой (multicast, ping, HTTP), глобальное состояние и фоновые
  потоки/SSE в одном файле. Аудит (авг 2026) отметил:
  - гонки данных по глобальному состоянию при `threaded=True` (нет единой блокировки);
  - сложность навигации и тестирования;
  - рекомендацию декомпозиции на модули `state/devices/network/metrics/catalog` и blueprints.

- **Решение**

  Разделить панель на слои:

  ```
  app.py      — точка входа: Flask, CORS, регистрация Blueprint'ов, init()
  state/      — глобальное состояние (globals.py: проект, кэши, устройства, блокировки)
  core/       — бизнес-логика (config, devices, wifi, builder, measurer, flasher, ota)
  routes/     — Flask Blueprint'ы (проекты, конфигурация, модули, сборка, замер,
                платформы, инструменты, валидация, загрузка, OTA, сценарии,
                устройства, песочница, обновления)
  utils/      — реализация (subprocess, WS/HTTP-клиенты, esptool, песочница, размеры)
  static/     — фронтенд (index.html, css/style.css, js/*.js, favicon.png)
  ```

  HTTP-маршруты группируются по Blueprint'ам, сетевая логика устройств — в
  `core/devices.py`.

- **Следствия**

  - Плюсы: каждый маршрут легко найти; `core/devices.py` получил чистую функцию FSM
    `_next_state(...)`; снижена связанность.
  - Минусы: часть глобального состояния осталась в `state/globals.py` — гонки полностью
    не устранены, нужна единая блокировка.
  - Справочник API: [`docs/reference/magiciotm-api.md`](../reference/magiciotm-api.md).

- **Развитие (после выноса в отдельный репозиторий)**

  К моменту выноса MagicIoTm в собственный проект к слоям добавились
  `core/wifi.py` (WiFi-антенна), `core/devices_header.py`, `utils/sandbox.py`
  (рабочая копия IoTManager), `utils/mod_sizes.py` (размеры отдельно от
  `modinfo.json`), `utils/app_update.py` (обновления панели),
  `utils/platformio_tools.py` и Blueprint'ы `sandbox` и `updates` (итого 14).
