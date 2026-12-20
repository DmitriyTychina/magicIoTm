# measure_size

Скрипт замеряет прирост размера прошивки (flash/RAM) для каждого модуля и
сохраняет результат в отдельный файл **`measure_size/modinfo_sizes.json`**
(не в `modinfo.json`).

## Где хранятся результаты

**`measure_size/modinfo_sizes.json`** (рядом с `platforms.json`, в репозитории magicIoTm):

```json
{
  "DwinI": [
    {
      "moduleVersion": "1.0",
      "usedFLASH": { "esp32s2_4mb": 12000 },
      "usedRAM":   { "esp32s2_4mb": 650 }
    },
    {
      "moduleVersion": "1.0.1",
      "usedFLASH": { "esp32s2_4mb": 12345 },
      "usedRAM":   { "esp32s2_4mb": 678 }
    }
  ]
}
```

- Ключ — имя папки модуля (basename, как в `scan_modinfo`).
- Значение — **список записей по версиям** (история для будущего показа).
  При смене `moduleVersion` новая запись **добавляется**, старая сохраняется.
  Для той же версии обновляются только `usedFLASH`/`usedRAM` нужной платформы.
- `moduleVersion` — версия модуля, для которой снят размер.
- Значение `"-"` — ошибка компиляции / не удалось измерить.
- Актуальной считается запись, у которой `moduleVersion` совпадает с
  `about.moduleVersion` модуля (см. `utils/mod_sizes.py:merge_into_cache`).
- Базовые размеры платформ (прошивка без модулей) — в `measure_size/platforms.json`.
  Это **история по версиям** прошивки: каждая запись содержит `FIRMWARE_VERSION`,
  `datetime`, `baseline_flash`/`baseline_ram` и лимиты (`total_*`). Панель берёт
  последнюю (актуальную) запись; её `FIRMWARE_VERSION` показывается в топбаре как
  версия базового замера. Если она не совпадает с текущей версией прошивки
  (`FIRMWARE_VERSION` из `include/Const.h`), надпись «Базовый размер» в топбаре
  выделяется красным.

Почему не `modinfo.json`: он принадлежит IoTManager и синхронизируется из
родительского репозитория. Панель его не изменяет; `scan_modinfo()` берёт из
него состав модулей (`about`, `usedLibs`, версии), а размеры подмешивает из
`modinfo_sizes.json` (см. `utils/mod_sizes.py`).

## Среда (venv)

```bash
cd measure_size
python3 -m venv venv
source venv/bin/activate   # Linux/macOS
# или: venv\Scripts\activate  # Windows
python measure.py --dry-run
```

## Запуск

```bash
# из корня magicIoTm
measure_size/venv/bin/python measure_size/measure.py --dry-run
measure_size/venv/bin/python measure_size/measure.py --env esp32_4mb
```

Или из папки measure_size (после активации venv):

```bash
cd measure_size && source venv/bin/activate && python measure.py --dry-run
```

## Песочница (IoTManager не изменяется)

Замер работает в рабочей копии `<magiciotm>/.iotm_sandbox` (а не в
смежном репозитории IoTManager): туда пишутся API.cpp, platformio.ini,
`.pio/build` и data_svelte. Скрипт при старте сам синхронизирует
песочницу с IoTManager (или получает путь от панели через `IOTM_ROOT`).
Результаты замера (`modinfo_sizes.json`) панель сразу видит в UI; исходный
IoTManager остаётся чистым (из него читаются только модули и исходники).
Пути можно переопределить: `IOTM_SANDBOX_ROOT` (рабочая копия) и
`IOTM_SOURCE_ROOT` (настоящий IoTManager, только чтение).
