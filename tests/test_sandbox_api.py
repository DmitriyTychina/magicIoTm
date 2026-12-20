# -*- coding: utf-8 -*-
"""
API-тесты песочницы: гейт синхронизации перед сборкой/замером и /api/sandbox/*.

  * /api/sandbox/status возвращает need_sync;
  * /api/build/start и /api/measure/start возвращают 409 + code=sandbox_sync,
    пока песочница не синхронизирована;
  * с телом {'sync': true} — запуск проходит (синхронизация подтверждена);
  * /api/sandbox/sync фиксирует снимок версий — повторный status не просит sync.

Запуск: python -m unittest tests.test_sandbox_api -v
"""

import os
import shutil
import sys
import tempfile
import unittest

MAGICIOTM_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if MAGICIOTM_DIR not in sys.path:
    sys.path.insert(0, MAGICIOTM_DIR)

from utils import sandbox  # noqa: E402


class SandboxApiGateTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        import app as application
        cls.app = application.app

    def setUp(self):
        self.client = self.app.test_client()
        self.tmp = tempfile.mkdtemp(prefix='iotm_sbapi_')
        self.src = os.path.join(self.tmp, 'src')
        self.sb = os.path.join(self.tmp, 'sb')
        os.makedirs(os.path.join(self.src, 'include'))
        with open(os.path.join(self.src, 'include', 'Const.h'), 'w', encoding='utf-8') as f:
            f.write('#define FIRMWARE_VERSION "1.0.0"\n')

        # Подменяем корни песочницы только для этого теста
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

    def test_status_reports_need_sync_when_sandbox_missing(self):
        r = self.client.get('/api/sandbox/status')
        self.assertEqual(r.status_code, 200)
        d = r.get_json()
        self.assertTrue(d['success'])
        self.assertTrue(d['need_sync'])
        self.assertFalse(d['sandbox_ready'])

    def test_sync_fixes_status(self):
        r = self.client.post('/api/sandbox/sync', json={})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.get_json()['success'])
        # повторный status — синхронизировано
        d = self.client.get('/api/sandbox/status').get_json()
        self.assertFalse(d['need_sync'])

    def test_build_start_blocked_without_sync(self):
        import state.globals as globals_
        globals_.current_project = {'category': 'P', 'name': 'X'}
        globals_.current_config = {'projectProp': {}, 'modules': {}}
        r = self.client.post('/api/build/start', json={})
        self.assertEqual(r.status_code, 409)
        d = r.get_json()
        self.assertEqual(d.get('code'), 'sandbox_sync')
        self.assertIn('sandbox_sync', d)

    def test_measure_start_blocked_without_sync(self):
        import state.globals as globals_
        globals_.current_project = {'category': 'P', 'name': 'X'}
        r = self.client.post('/api/measure/start', json={'scope': 'all'})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(r.get_json().get('code'), 'sandbox_sync')


if __name__ == '__main__':
    unittest.main(verbosity=2)
