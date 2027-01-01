# Документация MagicIoTm

Индекс документации репозитория панели **MagicIoTm** — локального веб-конфигуратора
прошивок IoTManager. Организована по модели **Diátaxis** — разные типы документов
для разных задач.

> Документация по **прошивке IoTManager** (`src/`, `include/`, `platformio.ini`,
> модули, форматы `data_svelte` на устройстве) живёт в отдельном репозитории
> `IoTManager` (каталог `docs/`). Здесь — только про панель MagicIoTm.

| Раздел | Тип | Назначение |
|---|---|---|
| [architecture.md](architecture.md) | Explanation | Как устроена панель: слои, песочница, устройства, сборка |
| [guides/build-and-run.md](guides/build-and-run.md) | How-to | Запуск панели и рабочий цикл сборки/прошивки |
| [guides/use-magiciotm.md](guides/use-magiciotm.md) | How-to | Работа с веб-панелью MagicIoTm |
| [reference/magiciotm-api.md](reference/magiciotm-api.md) | Reference | Справочник HTTP/SSE API панели |
| [reference/device-status-fsm.md](reference/device-status-fsm.md) | Reference | Конечный автомат статусов устройств |
| [reference/data-formats.md](reference/data-formats.md) | Reference | Форматы данных панели: проекты, устройства, размеры |
| [decisions/](decisions/) | Explanation | Архитектурные решения (ADR) |
| [articles/](articles/) | Article | Разъясняющие статьи |
| [promo/](promo/) | Article | Рекламные статьи |

## Кратко о проекте

MagicIoTm — веб-приложение на **Python Flask** (порт `5005`), которое работает
**рядом** с репозиторием прошивки IoTManager и закрывает весь цикл работы с
устройством: проекты → конструктор модулей с контролем памяти → проверка
`scenario.txt` → сборка (PlatformIO) → USB/OTA-прошивка → менеджер устройств.

Сборка и замер выполняются в **песочнице** `.iotm_sandbox/` — исходный репозиторий
IoTManager не изменяется (см. [architecture.md](architecture.md)).

## Как вести документацию

- Меняете API или поведение — обновите соответствующий справочник (`reference/`).
- Крупное архитектурное решение — добавьте ADR в `docs/decisions/`
  (шаблон: `NNNN-kratkoe-nazvanie.md`, статус «предложено/принято/устарело»).
- Факт должен жить в одном месте; остальные файлы ссылаются на него.
