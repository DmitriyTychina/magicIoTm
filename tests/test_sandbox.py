# -*- coding: utf-8 -*-
"""
Тесты песочницы сборки (.iotm_sandbox) и разделения путей.

Проверяется главное требование: magicIoTm ничего не меняет в смежном
репозитории IoTManager.

  * IOTM_ROOT (рабочее дерево) != IOTM_SOURCE_ROOT (источник, только чтение);
  * синхронизация песочницы копирует слепок источника, исключая .git/.pio/iotm/
    .venv и tools/magicIoTm, и удаляет лишнее;
  * типичные операции сборки/замера, выполненные в песочнице (запись API.cpp,
    modinfo.json, platformio.ini), НЕ меняют источник;
  * scan_modinfo видит новые размеры из песочницы, но модули — из источника.

Запуск:

    python -m unittest tests.test_sandbox -v
"""

import json
import os
import shutil
import sys
import tempfile
import unittest

MAGICIOTM_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if MAGICIOTM_DIR not in sys.path:
    sys.path.insert(0, MAGICIOTM_DIR)

import iotm_paths  # noqa: E402
from utils import sandbox  # noqa: E402


def _write(path, content):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)


class SandboxPathsTest(unittest.TestCase):
    """Разделение путей: источник (IoTManager) и песочница (рабочая копия)."""

    def test_source_and_work_are_different(self):
        self.assertNotEqual(
            os.path.normcase(os.path.abspath(iotm_paths.IOTM_SOURCE_ROOT)),
            os.path.normcase(os.path.abspath(iotm_paths.IOTM_ROOT)),
        )

    def test_default_sandbox_inside_magiciotm(self):
        expected = os.path.join(iotm_paths.MAGICIOTM_ROOT, '.iotm_sandbox')
        self.assertEqual(
            os.path.normcase(os.path.abspath(sandbox.sandbox_root())),
            os.path.normcase(os.path.abspath(expected)),
        )


class SandboxSyncTest(unittest.TestCase):
    """Механика _sync_tree / ensure_sandbox на временных каталогах."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='iotm_sandbox_test_')
        self.src = os.path.join(self.tmp, 'src')
        self.dst = os.path.join(self.tmp, 'dst')
        _write(os.path.join(self.src, 'platformio.ini'), '[platformio]\n')
        _write(os.path.join(self.src, 'src', 'modules', 'API.cpp'), '// src')
        _write(os.path.join(self.src, 'src', 'modules', 'M1', 'modinfo.json'), '{"about": {}}')
        _write(os.path.join(self.src, 'tools', 'prebuildscript.py'), 'print(1)')
        _write(os.path.join(self.src, 'tools', 'magicIoTm', 'app.py'), 'old panel')
        _write(os.path.join(self.src, '.git', 'HEAD'), 'ref')
        _write(os.path.join(self.src, '.pio', 'build', 'x.bin'), 'bin')
        _write(os.path.join(self.src, '.venv', 'py.exe'), 'exe')
        _write(os.path.join(self.src, 'data_full', 'index.html'), '<html>')

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_sync_copies_working_tree_and_skips_service_dirs(self):
        copied = sandbox._sync_tree(self.src, self.dst, sandbox.EXCLUDE_TOP_DIRS)
        self.assertGreater(copied, 0)

        def exists(rel):
            return os.path.exists(os.path.join(self.dst, rel))

        # Нужное для сборки — скопировано
        self.assertTrue(exists('platformio.ini'))
        self.assertTrue(exists(os.path.join('src', 'modules', 'API.cpp')))
        self.assertTrue(exists(os.path.join('src', 'modules', 'M1', 'modinfo.json')))
        self.assertTrue(exists(os.path.join('tools', 'prebuildscript.py')))
        self.assertTrue(exists(os.path.join('data_full', 'index.html')))
        # Служебное и старая панель внутри tools/ — не копируются
        self.assertFalse(exists('.git'))
        self.assertFalse(exists('.pio'))
        self.assertFalse(exists('.venv'))
        self.assertFalse(exists(os.path.join('tools', 'magicIoTm')))

    def test_resync_copies_changes_and_deletes_removed_files(self):
        sandbox._sync_tree(self.src, self.dst, sandbox.EXCLUDE_TOP_DIRS)
        # источник изменился: файл удалён, другой — изменён
        os.remove(os.path.join(self.src, 'tools', 'prebuildscript.py'))
        _write(os.path.join(self.src, 'platformio.ini'), '[platformio]\n; updated\n')

        n = sandbox._sync_tree(self.src, self.dst, sandbox.EXCLUDE_TOP_DIRS)
        self.assertGreater(n, 0)
        self.assertFalse(os.path.exists(os.path.join(self.dst, 'tools', 'prebuildscript.py')))
        with open(os.path.join(self.dst, 'platformio.ini'), encoding='utf-8') as f:
            self.assertIn('updated', f.read())

    def test_writes_in_sandbox_do_not_touch_source(self):
        """Сборка/замер пишут в песочницу — источник должен остаться прежним."""
        sandbox._sync_tree(self.src, self.dst, sandbox.EXCLUDE_TOP_DIRS)

        # имитируем PrepareProject и measure.py: правки только в dst
        _write(os.path.join(self.dst, 'src', 'modules', 'API.cpp'), '// generated')
        _write(os.path.join(self.dst, 'src', 'modules', 'M1', 'modinfo.json'),
               '{"about": {}, "sizeInfo": [{"moduleVersion": "1.0",'
               ' "usedFLASH": {"esp32_4mb": 1000}, "usedRAM": {"esp32_4mb": 10}}]}')
        _write(os.path.join(self.dst, 'platformio.ini'), '[platformio]\n; dirtied\n')

        with open(os.path.join(self.src, 'src', 'modules', 'API.cpp'), encoding='utf-8') as f:
            self.assertEqual(f.read(), '// src')
        with open(os.path.join(self.src, 'src', 'modules', 'M1', 'modinfo.json'), encoding='utf-8') as f:
            self.assertNotIn('sizeInfo', f.read())
        with open(os.path.join(self.src, 'platformio.ini'), encoding='utf-8') as f:
            self.assertNotIn('dirtied', f.read())


class ScanModinfoSizesSourceTest(unittest.TestCase):
    """
    scan_modinfo(): модули берутся из источника (IoTManager), размеры — из
    отдельного файла measure_size/modinfo_sizes.json (а не из modinfo.json).
    """

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='iotm_scan_test_')
        self.src_mod = os.path.join(self.tmp, 'source_modules')
        self.sb_mod = os.path.join(self.tmp, 'sandbox_modules')

        import core.config as cfg
        from utils import mod_sizes
        self.cfg = cfg
        self.mod_sizes = mod_sizes

        self._orig = {
            'SOURCE_MODULES_DIR': cfg.SOURCE_MODULES_DIR,
            'MODULES_SRC_DIR': cfg.MODULES_SRC_DIR,
        }
        cfg.SOURCE_MODULES_DIR = self.src_mod
        cfg.MODULES_SRC_DIR = self.sb_mod

        self._orig_sizes = mod_sizes.SIZES_FILE
        mod_sizes.SIZES_FILE = os.path.join(self.tmp, 'modinfo_sizes.json')

        # В источнике — модули БЕЗ sizeInfo (как и в реальном IoTManager)
        _write(os.path.join(self.src_mod, 'g', 'M1', 'modinfo.json'), json.dumps({
            'about': {'moduleName': 'M1', 'moduleVersion': '1.0'},
        }))
        _write(os.path.join(self.src_mod, 'g', 'M2', 'modinfo.json'), json.dumps({
            'about': {'moduleName': 'M2', 'moduleVersion': '1.0'},
        }))

        # Файл размеров (результат замера) — отдельно от modinfo.json
        mod_sizes.set_module_size('M1', '1.0', 'esp32_4mb', 500, 50)
        mod_sizes.set_module_size('M2', '1.0', 'esp32_4mb', 200, 20)

    def tearDown(self):
        self.mod_sizes.SIZES_FILE = self._orig_sizes
        self.cfg.SOURCE_MODULES_DIR = self._orig['SOURCE_MODULES_DIR']
        self.cfg.MODULES_SRC_DIR = self._orig['MODULES_SRC_DIR']
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_sizes_come_from_sizes_file(self):
        import state.globals as globals_
        self.cfg.scan_modinfo()
        cache = globals_.modinfo_cache
        self.assertEqual(cache['M1']['usedFLASH'].get('esp32_4mb'), 500)
        self.assertEqual(cache['M1']['usedRAM'].get('esp32_4mb'), 50)
        self.assertEqual(cache['M2']['usedFLASH'].get('esp32_4mb'), 200)
        self.assertEqual(cache['M2']['usedRAM'].get('esp32_4mb'), 20)

    def test_modinfo_json_is_not_modified_by_scan(self):
        # modinfo.json принадлежит IoTManager — панель не пишет в него размеры
        import state.globals as globals_
        self.cfg.scan_modinfo()
        with open(os.path.join(self.src_mod, 'g', 'M1', 'modinfo.json'), encoding='utf-8') as f:
            self.assertNotIn('sizeInfo', f.read())

    def test_modules_are_taken_from_source_even_if_absent_in_sandbox(self):
        _write(os.path.join(self.src_mod, 'g', 'M3', 'modinfo.json'), json.dumps({
            'about': {'moduleName': 'M3'},
        }))
        import state.globals as globals_
        self.cfg.scan_modinfo()
        self.assertIn('M3', globals_.modinfo_cache)


class RootFilesFallbackTest(unittest.TestCase):
    """root_config_file/root_ini_file: песочница или (пока нет) — источник."""

    def test_falls_back_to_source_until_sandbox_ready(self):
        import core.config as cfg
        tmp = tempfile.mkdtemp(prefix='iotm_rootfb_')
        try:
            sb, src = os.path.join(tmp, 'sb'), os.path.join(tmp, 'src')
            os.makedirs(sb)
            os.makedirs(src)
            _write(os.path.join(src, 'myProfile.json'), '{"from": "source"}')
            _write(os.path.join(src, 'platformio.ini'), '[platformio]\n')

            old = {k: getattr(cfg, k) for k in (
                'ROOT_CONFIG_FILE', 'ROOT_SOURCE_CONFIG_FILE',
                'PLATFORMIO_INI_FILE', 'SOURCE_PLATFORMIO_INI_FILE')}
            cfg.ROOT_CONFIG_FILE = os.path.join(sb, 'myProfile.json')
            cfg.ROOT_SOURCE_CONFIG_FILE = os.path.join(src, 'myProfile.json')
            cfg.PLATFORMIO_INI_FILE = os.path.join(sb, 'platformio.ini')
            cfg.SOURCE_PLATFORMIO_INI_FILE = os.path.join(src, 'platformio.ini')
            try:
                # песочница пуста — читаем из источника (только чтение)
                self.assertEqual(cfg.root_config_file(), cfg.ROOT_SOURCE_CONFIG_FILE)
                self.assertEqual(cfg.root_ini_file(), cfg.SOURCE_PLATFORMIO_INI_FILE)
                # после синхронизации приоритет у песочницы
                _write(os.path.join(sb, 'myProfile.json'), '{"from": "sandbox"}')
                _write(os.path.join(sb, 'platformio.ini'), '[platformio]\n; sb\n')
                self.assertEqual(cfg.root_config_file(), cfg.ROOT_CONFIG_FILE)
                self.assertEqual(cfg.root_ini_file(), cfg.PLATFORMIO_INI_FILE)
            finally:
                for k, v in old.items():
                    setattr(cfg, k, v)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    unittest.main(verbosity=2)
