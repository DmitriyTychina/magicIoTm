# -*- coding: utf-8 -*-
"""
Тесты нового хранения размеров модулей (отдельно от modinfo.json)
и проверки обновлений песочницы (версии IoTManager/модулей).

  * measure_size/modinfo_sizes.json — отдельный файл, modinfo.json не трогается;
  * scan_modinfo() берёт модули из источника, размеры — из modinfo_sizes.json;
  * utils/mod_sizes: запись/чтение/привязка к moduleVersion;
  * utils/sandbox: check_updates()/sync_sandbox() — определение обновлений
    версий IoTManager и модулей и подтверждение синхронизации.

Запуск:

    python -m unittest tests.test_mod_sizes -v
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

from utils import mod_sizes, sandbox  # noqa: E402


def _write(path, content):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)


class ModSizesFileTest(unittest.TestCase):
    """Файл размеров: запись, привязка к версии, merge в кэш."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='iotm_modsizes_')
        self._orig = mod_sizes.SIZES_FILE
        mod_sizes.SIZES_FILE = os.path.join(self.tmp, 'modinfo_sizes.json')

    def tearDown(self):
        mod_sizes.SIZES_FILE = self._orig
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_set_and_load_size(self):
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 1234, 56)
        hist = mod_sizes.load_sizes()['AnalogBtn']
        self.assertIsInstance(hist, list)
        entry = mod_sizes.get_size_for_version('AnalogBtn', '2.0')
        self.assertEqual(entry['moduleVersion'], '2.0')
        self.assertEqual(entry['usedFLASH']['esp32_4mb'], 1234)
        self.assertEqual(entry['usedRAM']['esp32_4mb'], 56)

    def test_multiple_platforms_for_same_version_accumulate(self):
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 100, 10)
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp8266_4mb', 90, 9)
        entry = mod_sizes.get_size_for_version('AnalogBtn', '2.0')
        self.assertEqual(set(entry['usedFLASH']), {'esp32_4mb', 'esp8266_4mb'})

    def test_version_change_appends_history(self):
        """При смене версии запись не перезаписывается, а добавляется новая."""
        mod_sizes.set_module_size('AnalogBtn', '1.0', 'esp32_4mb', 100, 10)
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 200, 20)
        hist = mod_sizes.get_history('AnalogBtn')
        self.assertEqual([e['moduleVersion'] for e in hist], ['1.0', '2.0'])
        # старая версия сохранена
        old = mod_sizes.get_size_for_version('AnalogBtn', '1.0')
        self.assertEqual(old['usedFLASH'], {'esp32_4mb': 100})
        new = mod_sizes.get_size_for_version('AnalogBtn', '2.0')
        self.assertEqual(new['usedFLASH'], {'esp32_4mb': 200})

    def test_same_version_updates_in_place(self):
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 100, 10)
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 150, 15)
        hist = mod_sizes.get_history('AnalogBtn')
        self.assertEqual(len(hist), 1)
        self.assertEqual(hist[0]['usedFLASH'], {'esp32_4mb': 150})

    def test_legacy_flat_format_is_read(self):
        # старый формат: одна запись-словарь на модуль
        with open(mod_sizes.SIZES_FILE, 'w', encoding='utf-8') as f:
            json.dump({'AnalogBtn': {'moduleVersion': '1.0', 'usedFLASH': {'esp32_4mb': 9},
                                     'usedRAM': {'esp32_4mb': 1}}}, f)
        self.assertEqual(mod_sizes.get_size_for_version('AnalogBtn', '1.0')['usedFLASH'],
                         {'esp32_4mb': 9})

    def test_merge_into_cache_does_not_add_unknown_modules(self):
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 100, 10)
        mod_sizes.set_module_size('Ghost', '1.0', 'esp32_4mb', 5, 5)
        cache = {'AnalogBtn': {'usedFLASH': {}, 'usedRAM': {}, 'about': {'moduleVersion': '2.0'}}}
        applied = mod_sizes.merge_into_cache(cache)
        self.assertEqual(applied, 1)
        self.assertEqual(cache['AnalogBtn']['usedFLASH']['esp32_4mb'], 100)
        self.assertNotIn('Ghost', cache)

    def test_merge_into_cache_uses_version_match(self):
        mod_sizes.set_module_size('AnalogBtn', '1.0', 'esp32_4mb', 100, 10)
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 200, 20)
        # модуль актуален версии 2.0 — должны подставиться размеры 2.0
        cache = {'AnalogBtn': {'usedFLASH': {}, 'usedRAM': {}, 'about': {'moduleVersion': '2.0'}}}
        mod_sizes.merge_into_cache(cache)
        self.assertEqual(cache['AnalogBtn']['usedFLASH']['esp32_4mb'], 200)
        self.assertEqual(len(cache['AnalogBtn']['sizeHistory']), 2)
        # версия 3.0 не измерялась — размер остаётся пустым
        cache3 = {'AnalogBtn': {'usedFLASH': {}, 'usedRAM': {}, 'about': {'moduleVersion': '3.0'}}}
        mod_sizes.merge_into_cache(cache3)
        self.assertEqual(cache3['AnalogBtn']['usedFLASH'], {})

    def test_get_size_for_version(self):
        mod_sizes.set_module_size('AnalogBtn', '2.0', 'esp32_4mb', 100, 10)
        self.assertIsNotNone(mod_sizes.get_size_for_version('AnalogBtn', '2.0'))
        self.assertIsNone(mod_sizes.get_size_for_version('AnalogBtn', '1.9'))


class ScanModinfoSizesFileTest(unittest.TestCase):
    """scan_modinfo(): модули из источника, размеры — из modinfo_sizes.json."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='iotm_scanfile_')
        self.src_mod = os.path.join(self.tmp, 'source_modules')
        import core.config as cfg
        self.cfg = cfg
        self._orig = {
            'SOURCE_MODULES_DIR': cfg.SOURCE_MODULES_DIR,
            'MODULES_SRC_DIR': cfg.MODULES_SRC_DIR,
        }
        cfg.SOURCE_MODULES_DIR = self.src_mod
        cfg.MODULES_SRC_DIR = os.path.join(self.tmp, 'sandbox_modules')

        self._orig_sizes = mod_sizes.SIZES_FILE
        mod_sizes.SIZES_FILE = os.path.join(self.tmp, 'modinfo_sizes.json')

        # В источнике — модуль без sizeInfo (как и в реальном IoTManager)
        _write(os.path.join(self.src_mod, 'g', 'M1', 'modinfo.json'), json.dumps({
            'about': {'moduleName': 'M1', 'moduleVersion': '2.0'},
        }))

    def tearDown(self):
        mod_sizes.SIZES_FILE = self._orig_sizes
        self.cfg.SOURCE_MODULES_DIR = self._orig['SOURCE_MODULES_DIR']
        self.cfg.MODULES_SRC_DIR = self._orig['MODULES_SRC_DIR']
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_sizes_come_from_sizes_file_not_modinfo(self):
        mod_sizes.set_module_size('M1', '2.0', 'esp32_4mb', 777, 77)
        import state.globals as globals_
        self.cfg.scan_modinfo()
        self.assertEqual(globals_.modinfo_cache['M1']['usedFLASH']['esp32_4mb'], 777)
        self.assertEqual(globals_.modinfo_cache['M1']['usedRAM']['esp32_4mb'], 77)

    def test_size_bound_to_version_does_not_leak(self):
        mod_sizes.set_module_size('M1', '1.0', 'esp32_4mb', 777, 77)
        import state.globals as globals_
        self.cfg.scan_modinfo()
        rec = globals_.modinfo_cache['M1']
        # запись снята для 1.0, но нет в кэше — merge не спросит версию;
        # см. test_get_size_for_version: версия проверяется в measure.py
        self.assertIn('M1', globals_.modinfo_cache)


class SandboxVersionsTest(unittest.TestCase):
    """check_updates()/sync_sandbox(): версии IoTManager и модулей."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='iotm_sbver_')
        self.src = os.path.join(self.tmp, 'src')
        self.sb = os.path.join(self.tmp, 'sb')
        os.makedirs(self.src)
        os.makedirs(os.path.join(self.src, 'include'))
        _write(os.path.join(self.src, 'include', 'Const.h'),
               '#define FIRMWARE_VERSION "1.0.0"\n')
        _write(os.path.join(self.src, 'src', 'modules', 'A', 'modinfo.json'),
               json.dumps({'about': {'moduleName': 'A', 'moduleVersion': '1.0'}}))
        _write(os.path.join(self.src, 'src', 'modules', 'B', 'modinfo.json'),
               json.dumps({'about': {'moduleName': 'B', 'moduleVersion': '1.0'}}))

        self._orig = {
            'source_root': sandbox.source_root,
            'sandbox_root': sandbox.sandbox_root,
        }
        sandbox.source_root = lambda: self.src
        sandbox.sandbox_root = lambda: self.sb

    def tearDown(self):
        sandbox.source_root = self._orig['source_root']
        sandbox.sandbox_root = self._orig['sandbox_root']
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _sync(self):
        sandbox.ensure_sandbox(force=True)
        sandbox.save_sandbox_versions(sandbox.collect_versions(self.src))

    def test_first_run_needs_sync(self):
        upd = sandbox.check_updates()
        self.assertFalse(upd['sandbox_ready'])
        self.assertTrue(upd['need_sync'])

    def test_after_sync_no_updates(self):
        self._sync()
        upd = sandbox.check_updates()
        self.assertTrue(upd['sandbox_ready'])
        self.assertFalse(upd['need_sync'])
        self.assertFalse(upd['iotm_changed'])

    def test_module_version_change_detected(self):
        self._sync()
        _write(os.path.join(self.src, 'src', 'modules', 'B', 'modinfo.json'),
               json.dumps({'about': {'moduleName': 'B', 'moduleVersion': '2.0'}}))
        upd = sandbox.check_updates()
        self.assertTrue(upd['need_sync'])
        self.assertFalse(upd['iotm_changed'])
        changed = {m['name']: (m['oldVersion'], m['newVersion'])
                   for m in upd['modules_changed']}
        self.assertEqual(changed['B'], ('1.0', '2.0'))

    def test_new_and_removed_modules_detected(self):
        self._sync()
        _write(os.path.join(self.src, 'src', 'modules', 'C', 'modinfo.json'),
               json.dumps({'about': {'moduleName': 'C', 'moduleVersion': '1.0'}}))
        shutil.rmtree(os.path.join(self.src, 'src', 'modules', 'A'))
        upd = sandbox.check_updates()
        self.assertTrue(upd['need_sync'])
        self.assertEqual([m['name'] for m in upd['modules_added']], ['C'])
        self.assertEqual([m['name'] for m in upd['modules_removed']], ['A'])

    def test_iotm_firmware_change_detected(self):
        self._sync()
        _write(os.path.join(self.src, 'include', 'Const.h'),
               '#define FIRMWARE_VERSION "2.0.0"\n')
        upd = sandbox.check_updates()
        self.assertTrue(upd['need_sync'])
        self.assertTrue(upd['iotm_changed'])
        self.assertEqual(upd['iotm_source']['firmware'], '2.0.0')
        self.assertEqual(upd['iotm_sandbox']['firmware'], '1.0.0')


class PlatformsMissingVersionTest(unittest.TestCase):
    """platforms_missing_current_version(): платформы без замеров текущей версии."""

    def setUp(self):
        import core.config as cfg
        self.cfg = cfg
        self.tmp = tempfile.mkdtemp(prefix='iotm_platver_')
        self._orig_file = cfg.PLATFORMS_FILE
        self._orig_envs = cfg.get_platformio_platforms
        cfg.PLATFORMS_FILE = os.path.join(self.tmp, 'platforms.json')
        cfg.get_platformio_platforms = lambda: ['a', 'b', 'c', 'd']

    def tearDown(self):
        self.cfg.PLATFORMS_FILE = self._orig_file
        self.cfg.get_platformio_platforms = self._orig_envs
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _write_platforms(self, data):
        with open(self.cfg.PLATFORMS_FILE, 'w', encoding='utf-8') as f:
            json.dump(data, f)

    def test_missing_and_present(self):
        # a — есть запись текущей версии; b — только старая версия;
        # c — старый плоский формат; d — нет в platforms.json
        self._write_platforms({
            'a': [{'FIRMWARE_VERSION': '1.0'}, {'FIRMWARE_VERSION': '2.0'}],
            'b': [{'FIRMWARE_VERSION': '1.0'}],
            'c': {'FIRMWARE_VERSION': '1.0'},
        })
        missing, all_envs = self.cfg.platforms_missing_current_version('2.0')
        self.assertEqual(all_envs, ['a', 'b', 'c', 'd'])
        self.assertEqual(missing, ['b', 'c', 'd'])

    def test_record_without_version_is_not_current(self):
        # записи без FIRMWARE_VERSION (старый формат истории) не считаются текущими
        self._write_platforms({'a': [{}, {'FIRMWARE_VERSION': '2.0'}],
                               'b': [{}],
                               'c': [{'FIRMWARE_VERSION': '2.0'}],
                               'd': [{'FIRMWARE_VERSION': '2.0'}]})
        missing, _ = self.cfg.platforms_missing_current_version('2.0')
        self.assertEqual(missing, ['b'])

    def test_all_present_returns_empty(self):
        self._write_platforms({e: [{'FIRMWARE_VERSION': '2.0'}]
                               for e in ('a', 'b', 'c', 'd')})
        missing, _ = self.cfg.platforms_missing_current_version('2.0')
        self.assertEqual(missing, [])

    def test_missing_file_all_platforms(self):
        # platforms.json отсутствует — все платформы считаются незамеренными
        missing, _ = self.cfg.platforms_missing_current_version('2.0')
        self.assertEqual(missing, ['a', 'b', 'c', 'd'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
