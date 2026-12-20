"""
Песочница сборки: рабочая копия репозитория IoTManager внутри magicIoTm.

Зачем
-----
Сборка, подготовка профиля (PrepareProject.py) и замер размеров модулей
(measure_size/measure.py) по своей природе ПИШУТ рядом с исходниками:

  * PrepareProject.py переписывает src/modules/API.cpp;
  * PrepareProject.py и platformio.ini проекта меняют опции (build_flags,
    lib_deps, build_src_filter, data_dir) и создают секцию env:*_fromitems;
  * measure.py пишет результаты в src/modules/<модуль>/modinfo.json;
  * PlatformIO создаёт .pio/build/<env>/, а кастомные скрипты (tools/lt_fsbuild.py,
    tools/lt_fsflash.py) кладут образы ФС в корень проекта;
  * buildfs/upload копирует data_full/data_lite в data_svelte.

Если делать это в настоящем IoTManager, смежный репозиторий становится грязным
после каждой сборки/замера. Поэтому панель работает в отдельной копии.

Как устроено
------------
* Корень IoTManager (источник) — IOTM_ROOT (см. iotm_paths.py).
* Песочница — <magicIoTm>/.iotm_sandbox (или путь из env IOTM_SANDBOX_ROOT).
  Она синхронизируется с источником перед использованием: новые/изменённые
  файлы копируются, лишние удаляются (зеркало), чтобы правки в IoTManager
  подхватывались.
* Исключаются только служебные/бинарные каталоги: .git, .pio, iotm, devices.
  Всё остальное (src, include, lib, tools, data_full, data_lite, data_svelte,
  platformio.ini, myProfile.json, ...) попадает в песочницу.
* Своё зеркало modinfo.json (sandbox_modinfo): measure.py пишет размеры в
  песочницу, а панель видит их сразу, не трогая IoTManager. Список модулей
  при этом берётся из настоящего IoTManager (модули добавляются туда).
"""

import json
import logging
import os
import re
import shutil
import threading
import time

logger = logging.getLogger(__name__)

# Имя каталога песочницы внутри magicIoTm (скрытый, в .gitignore).
SANDBOX_DIR_NAME = '.iotm_sandbox'

# Только эти каталоги верхнего уровня не копируются: они большие и/или
# не нужны для сборки (виртуальные окружения, служебные каталоги IDE,
# старые панели внутри tools/).
EXCLUDE_TOP_DIRS = {
    '.git', '.pio', 'iotm', 'devices',
    '.venv', '.venv-1', '.gigacode_vsc', '.idea', '.vscode', '.github',
}

# Исключения, действующие на любом уровне вложенности (относительные пути
# с '/'): старая панель внутри репозитория прошивки — в песочнице не нужна.
EXCLUDE_REL_DIRS = {
    'tools/magiciotm',
}



# Файлы-«следы» сборки, появление которых в корне источника означает, что
# в IoTManager всё же что-то писалось (напр., tools/lt_fsbuild.py кладёт
# lt_littlefs.bin в PROJECT_DIR). Используется для диагностики.
DIRTY_MARKERS = (
    'src/modules/API.cpp',
    'platformio.ini',
    'myProfile.json',
    'platformio.ini.measure.bak',
    'lt_littlefs.bin',
)

_sync_lock = threading.Lock()
_sync_state = {'root': None, 'source': None, 'ts': 0.0}

# Минимальный интервал между полными сверками зеркала (секунды). Синхронизация
# вызывается часто (перед каждым шагом сборки) — полная сверка дерева дорогая.
_SYNC_TTL = 20.0


def sandbox_root():
    """Каталог песочницы (путь может ещё не существовать)."""
    env = os.environ.get('IOTM_SANDBOX_ROOT')
    if env:
        return os.path.abspath(env)
    from iotm_paths import MAGICIOTM_ROOT
    return os.path.join(MAGICIOTM_ROOT, SANDBOX_DIR_NAME)


def source_root():
    """Корень настоящего репозитория IoTManager (источник истины, только чтение)."""
    from iotm_paths import IOTM_SOURCE_ROOT
    return IOTM_SOURCE_ROOT





def _is_inside(path, parent):
    try:
        p = os.path.normcase(os.path.abspath(path))
        b = os.path.normcase(os.path.abspath(parent))
        return os.path.commonpath([p, b]) == b
    except ValueError:
        # другой диск
        return False


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


def _needs_copy(src, dst):
    """Копировать ли файл: нового/изменённого по mtime/размеру."""
    if not os.path.exists(dst):
        return True
    try:
        if os.path.getsize(src) != os.path.getsize(dst):
            return True
    except OSError:
        return True
    return _mtime(src) > _mtime(dst)


def _sync_tree(src_root, dst_root, exclude_top):
    """Зеркалирует дерево src_root -> dst_root (без исключённых верхних папок).

    Копирует новые/изменённые файлы, создаёт каталоги, удаляет файлы, которых
    больше нет в источнике (в пределах зеркалируемых папок). Возвращает число
    скопированных файлов.
    """
    if os.path.abspath(src_root) == os.path.abspath(dst_root):
        return 0

    os.makedirs(dst_root, exist_ok=True)
    copied = 0

    for root, dirs, files in os.walk(src_root):
        rel = os.path.relpath(root, src_root)
        rel_posix = rel.replace('\\', '/').lower()
        # Исключаем служебные каталоги: верхнего уровня и вложенную старую панель.
        if rel == '.':
            dirs[:] = [d for d in dirs if d not in exclude_top]
        for d in list(dirs):
            child = (rel_posix + '/' + d.lower()).lstrip('./')
            if child in EXCLUDE_REL_DIRS:
                dirs.remove(d)

        target_dir = dst_root if rel == '.' else os.path.join(dst_root, rel)
        os.makedirs(target_dir, exist_ok=True)

        for fname in files:
            sp = os.path.join(root, fname)
            dp = os.path.join(target_dir, fname)
            try:
                if _needs_copy(sp, dp):
                    shutil.copy2(sp, dp)
                    copied += 1
            except OSError as e:
                logger.warning(f"sandbox: не скопирован {sp}: {e}")

        # Удаляем в целевом каталоге всё лишнее: файлы, которых нет в
        # источнике, и каталоги, которых нет в источнике (кроме служебных
        # папок верхнего уровня).
        try:
            dst_entries = set(os.listdir(target_dir))
        except OSError:
            dst_entries = set()
        for name in dst_entries:
            if rel == '.' and name in EXCLUDE_TOP_DIRS:
                continue
            child = (rel_posix + '/' + name.lower()).lstrip('./')
            if child in EXCLUDE_REL_DIRS:
                continue
            if name in files or name in dirs:
                continue
            fp = os.path.join(target_dir, name)
            try:
                if os.path.isfile(fp) or os.path.islink(fp):
                    os.remove(fp)
                elif os.path.isdir(fp):
                    shutil.rmtree(fp, ignore_errors=True)
            except OSError as e:
                logger.warning(f"sandbox: не удалён {fp}: {e}")

    # Удаляем каталоги, которые есть в песочнице, но отсутствуют в источнике.
    if os.path.isdir(src_root):
        src_dirs = set()
        for root, dirs, _files in os.walk(src_root):
            rel = os.path.relpath(root, src_root)
            if rel == '.':
                dirs[:] = [d for d in dirs if d not in exclude_top]
            rel_posix = rel.replace('\\', '/').lower()
            for d in list(dirs):
                if (rel_posix + '/' + d.lower()).lstrip('./') in EXCLUDE_REL_DIRS:
                    dirs.remove(d)
            src_dirs.add(os.path.normcase(os.path.abspath(os.path.relpath(root, src_root))))
        for root, dirs, _files in os.walk(dst_root, topdown=False):
            rel = os.path.normcase(os.path.abspath(os.path.relpath(root, dst_root)))
            if rel == '.' or rel in src_dirs:
                continue
            # не трогаем служебные папки в корне
            parts = os.path.relpath(root, dst_root).split(os.sep)
            if parts[0] in EXCLUDE_TOP_DIRS:
                continue
            try:
                os.rmdir(root)
            except OSError:
                pass

    return copied


def ensure_sandbox(force=False):
    """Гарантирует актуальную песочницу. Возвращает её корень.

    Синхронизация выполняется не чаще раза в _SYNC_TTL секунд (если не force):
    сборка/замер вызывают её перед каждым шагом, а полная сверка дерева
    (несколько тысяч файлов) на Windows заметна.
    """
    src = source_root()
    dst = sandbox_root()
    if os.path.abspath(src) == os.path.abspath(dst):
        return dst

    with _sync_lock:
        now = time.time()
        st = _sync_state
        if (not force and st['root'] == dst and st['source'] == src
                and now - st['ts'] < _SYNC_TTL):
            return dst
        if not os.path.isdir(src):
            logger.warning(f"sandbox: источник IoTManager не найден: {src}")
            os.makedirs(dst, exist_ok=True)
        else:
            n = _sync_tree(src, dst, EXCLUDE_TOP_DIRS)
            logger.info(f"sandbox: синхронизировано с {src} -> {dst}, скопировано файлов: {n}")
        st.update({'root': dst, 'source': src, 'ts': now})
    return dst


def prepare_for_build(force=False):
    """Подготовка песочницы перед сборкой/замером.

    Синхронизирует песочницу с IoTManager (после согласия пользователя в UI
    или при явном запуске) и сохраняет снимок версий, чтобы повторные
    проверки /api/sandbox/status не считали песочницу устаревшей.
    """
    ensure_sandbox(force=force)
    try:
        save_sandbox_versions(collect_versions(source_root()))
    except Exception as e:  # noqa: BLE001
        logger.warning(f"sandbox: не сохранён снимок версий: {e}")
    return sandbox_root()


def is_sandbox_dir(path):
    """True, если path — это песочница magicIoTm."""
    return _is_inside(path, sandbox_root())


# ==================== Версии и проверка синхронизации ====================
# При каждом запуске сборки/замера панель сравнивает версии IoTManager и
# модулей в источнике (IoTManager) с тем, что уже синхронизировано в песочницу.
# Если что-то обновилось — пользователь решает (через UI/API), синхронизировать
# ли песочницу и пересчитать ли размеры (базовые и/или изменившихся модулей).

# Снимок версий, синхронизированный в песочницу (внутри песочницы).
VERSIONS_FILE_NAME = '.sandbox_versions.json'

# Регулярка версии прошивки из include/Const.h (как в core/config.py).
_FW_VERSION_RE = re.compile(
    r'^[ \t]*#[ \t]*define[ \t]+FIRMWARE_VERSION[ \t]+("?)([^\s"]+)\1',
    re.MULTILINE,
)


def versions_file():
    """Путь к файлу снимка версий песочницы."""
    return os.path.join(sandbox_root(), VERSIONS_FILE_NAME)


def _read_firmware_version(root):
    """FIRMWARE_VERSION из include/Const.h в указанном корне ('' если нет)."""
    const_path = os.path.join(root, 'include', 'Const.h')
    try:
        with open(const_path, 'r', encoding='utf-8', errors='replace') as f:
            text = f.read()
        m = _FW_VERSION_RE.search(text)
        if m:
            return m.group(2)
    except OSError:
        pass
    return ''


def _git_head(root):
    """Короткий хэш HEAD git-репозитория root ('' если не git)."""
    git_dir = os.path.join(root, '.git')
    if not os.path.isdir(git_dir):
        return ''
    try:
        head = os.path.join(git_dir, 'HEAD')
        if not os.path.isfile(head):
            return ''
        with open(head, 'r', encoding='utf-8', errors='replace') as f:
            ref = f.read().strip()
        if ref.startswith('ref:'):
            ref_path = ref[4:].strip()
            ref_file = os.path.join(git_dir, *ref_path.split('/'))
            if os.path.isfile(ref_file):
                with open(ref_file, 'r', encoding='utf-8', errors='replace') as f:
                    return f.read().strip()[:12]
            packed = os.path.join(git_dir, 'packed-refs')
            if os.path.isfile(packed):
                with open(packed, 'r', encoding='utf-8', errors='replace') as f:
                    for line in f:
                        parts = line.strip().split()
                        if len(parts) == 2 and parts[1] == ref_path:
                            return parts[0][:12]
            return ''
        return ref[:12]
    except OSError:
        return ''


def _collect_module_versions(root):
    """{имя_модуля: {"path": rel, "moduleVersion": str, "moduleName": str}}.

    Читает src/modules/**/modinfo.json в указанном корне.
    """
    modules_dir = os.path.join(root, 'src', 'modules')
    result = {}
    if not os.path.isdir(modules_dir):
        return result
    for dirpath, _dirs, files in os.walk(modules_dir):
        if 'modinfo.json' not in files:
            continue
        fp = os.path.join(dirpath, 'modinfo.json')
        try:
            with open(fp, 'r', encoding='utf-8') as f:
                info = json.load(f)
        except Exception as e:  # noqa: BLE001
            logger.warning(f"sandbox: не прочитан {fp}: {e}")
            continue
        about = info.get('about', {}) or {}
        rel = os.path.relpath(dirpath, root).replace('\\', '/')
        result[os.path.basename(dirpath)] = {
            'path': rel,
            'moduleName': about.get('moduleName', os.path.basename(dirpath)),
            'moduleVersion': str(about.get('moduleVersion', '')),
        }
    return result


def collect_versions(root):
    """Снимок версий дерева root: IoTManager + модули."""
    return {
        'iotm_firmware': _read_firmware_version(root),
        'iotm_git': _git_head(root),
        'modules': _collect_module_versions(root),
    }


def load_sandbox_versions():
    """Снимок версий, последний раз синхронизированный в песочницу."""
    path = versions_file()
    try:
        with open(path, 'r', encoding='utf-8') as f:
            data = json.load(f)
        if isinstance(data, dict):
            return data
    except FileNotFoundError:
        pass
    except Exception as e:  # noqa: BLE001
        logger.warning(f"sandbox: не прочитан {path}: {e}")
    return {}


def save_sandbox_versions(snapshot=None):
    """Запоминает текущие версии песочницы как синхронизированные."""
    if snapshot is None:
        snapshot = collect_versions(sandbox_root())
    os.makedirs(sandbox_root(), exist_ok=True)
    with open(versions_file(), 'w', encoding='utf-8') as f:
        json.dump(snapshot, f, ensure_ascii=False, indent=2, sort_keys=True)
    return snapshot


def check_updates():
    """Сравнивает версии источника и песочницы; список обновлений.

    Возвращает словарь:
      iotm_changed     — bool (изменилась версия IoTManager: Const.h или git HEAD)
      iotm_source      — {"firmware": ..., "git": ...}
      iotm_sandbox     — {"firmware": ..., "git": ...} (из снимка)
      modules_changed  — [{"name", "path", "oldVersion", "newVersion"}] — модули,
                         у которых изменилась версия в источнике относительно
                         песочницы (или модули новые/удалённые);
      modules_added    — [{"name", "path", "version"}]
      modules_removed  — [{"name", "path", "version"}]
      need_sync        — bool (есть ли что синхронизировать)
      sandbox_ready    — bool (есть ли песочница вообще)
    """
    src = collect_versions(source_root())
    sb_versions = load_sandbox_versions()
    sb_ready = os.path.isdir(sandbox_root()) and bool(sb_versions)

    sb_fw = sb_versions.get('iotm_firmware', '')
    sb_git = sb_versions.get('iotm_git', '')
    iotm_changed = sb_ready and (
        src['iotm_firmware'] != sb_fw or src['iotm_git'] != sb_git
    )

    sb_modules = sb_versions.get('modules', {}) or {}
    src_modules = src.get('modules', {}) or {}

    changed, added, removed = [], [], []
    for name, info in src_modules.items():
        old = sb_modules.get(name)
        if old is None:
            added.append({'name': name, 'path': info['path'],
                          'version': info['moduleVersion']})
        elif str(old.get('moduleVersion', '')) != str(info['moduleVersion']):
            changed.append({
                'name': name, 'path': info['path'],
                'oldVersion': old.get('moduleVersion', ''),
                'newVersion': info['moduleVersion'],
            })
    for name, info in sb_modules.items():
        if name not in src_modules:
            removed.append({'name': name, 'path': info.get('path', ''),
                            'version': info.get('moduleVersion', '')})

    need_sync = (not sb_ready) or iotm_changed or bool(changed) or bool(added) or bool(removed)
    return {
        'iotm_changed': iotm_changed,
        'iotm_source': {'firmware': src['iotm_firmware'], 'git': src['iotm_git']},
        'iotm_sandbox': {'firmware': sb_fw, 'git': sb_git},
        'modules_changed': changed,
        'modules_added': added,
        'modules_removed': removed,
        'need_sync': need_sync,
        'sandbox_ready': sb_ready,
    }


def sync_sandbox(force=True):
    """Синхронизирует песочницу с источником и фиксирует снимок версий.

    После успешной синхронизации сохраняет текущие версии источника как
    синхронизированные (check_updates затем вернёт need_sync=False до
    следующего обновления IoTManager).
    """
    ensure_sandbox(force=force)
    return save_sandbox_versions(collect_versions(source_root()))
