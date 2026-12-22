"""Проверка и установка обновлений MagicIoTm из GitHub."""
import json
import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from iotm_paths import MAGICIOTM_ROOT
logger = logging.getLogger(__name__)
REPOSITORY = 'DmitriyTychina/magicIoTm'
API_URL = f'https://api.github.com/repos/{REPOSITORY}/releases/latest'
TAGS_URL = f'https://api.github.com/repos/{REPOSITORY}/tags'
# GitHub API без токена разрешает 60 запросов в час: каждая загрузка страницы
# не должна уходить на GitHub, иначе проверка быстро упирается в лимит (403)
# и молча перестаёт работать. Ответ кэшируется на CHECK_CACHE_TTL секунд.
CHECK_CACHE_TTL = 1800
_cache_lock = threading.Lock()
_check_cache = {'at': 0.0, 'data': None}


def _request(url):
    req = Request(url, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'MagicIoTm-updater'})
    with urlopen(req, timeout=12) as response:
        return response.read()


def _version_tuple(value):
    parts = re.findall(r'\d+', str(value or ''))
    return tuple(int(p) for p in parts) if parts else ()


def _latest_tag(tags):
    """Выбирает тег с максимальной версией (теги без цифр игнорируются)."""
    candidates = [tag for tag in (tags or [])
                  if isinstance(tag, dict) and _version_tuple(tag.get('name'))]
    if not candidates:
        return None
    return max(candidates, key=lambda tag: _version_tuple(tag.get('name')))


def _git_version():
    try:
        result = subprocess.run(['git', '-C', MAGICIOTM_ROOT, 'describe', '--tags', '--abbrev=0'],
                                capture_output=True, text=True, timeout=5, check=True)
        return result.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None


def _restart_script_path():
    """Путь к restart.bat рядом с приложением (для автоперезапуска после обновления)."""
    candidates = [Path(MAGICIOTM_ROOT) / 'restart.bat',
                  Path(__file__).resolve().parent.parent / 'restart.bat']
    for path in candidates:
        if path.is_file():
            return path
    return None


def schedule_restart(delay=3):
    """Перезапускает приложение через restart.bat с задержкой (чтобы успел уйти HTTP-ответ)."""
    script = _restart_script_path()
    if not script:
        logger.warning('Автоперезапуск невозможен: restart.bat не найден рядом с приложением')
        return False
    if os.name != 'nt':
        logger.warning('Автоперезапуск поддерживается только на Windows')
        return False
    # CREATE_NEW_CONSOLE: окно restart.bat видно пользователю (ход остановки и
    # запуска), по завершении restart.bat закрывает его сам (exit).
    creationflags = getattr(subprocess, 'CREATE_NEW_CONSOLE', 0) | getattr(subprocess, 'CREATE_NEW_PROCESS_GROUP', 0)
    cmd = f'ping -n {int(delay) + 2} 127.0.0.1 >nul & call "{script}"'
    proc = subprocess.Popen(['cmd', '/c', cmd], cwd=str(script.parent), creationflags=creationflags,
                            close_fds=True)
    logger.info('Перезапуск MagicIoTm запланирован: %s, задержка %s с, cmd PID %s',
                script, delay, proc.pid)
    # Страховка: если restart.bat/stop.bat не успели погасить процесс — завершаем себя.
    threading.Timer(delay + 5, lambda: os._exit(0)).start()
    return True


def check_update(force=False):
    """Возвращает текущую и последнюю версию; текущая определяется по git-тегу.

    force=True — принудительная проверка на GitHub (кнопка в панели), иначе
    используется кэш не старше CHECK_CACHE_TTL секунд.
    """
    current = _git_version() or 'неизвестна (рабочая копия без git-тега)'
    with _cache_lock:
        cached = _check_cache['data']
        cached_age = time.time() - _check_cache['at']
    if cached and not force and cached_age < CHECK_CACHE_TTL:
        logger.info('Проверка версии MagicIoTm: результат из кэша (%s с назад)', int(cached_age))
        return dict(cached, current_version=current)
    logger.info('Проверка версии MagicIoTm: текущая=%s, репозиторий=https://github.com/%s', current, REPOSITORY)
    try:
        try:
            release = json.loads(_request(API_URL).decode('utf-8'))
            logger.info('GitHub: получен последний release %s', release.get('tag_name') or release.get('name') or 'без тега')
        except Exception:
            tags = json.loads(_request(TAGS_URL).decode('utf-8'))
            release = _latest_tag(tags) or {}
            logger.info('GitHub: release не найден, использованы теги; последний тег: %s', release.get('name') or 'нет')
        latest = release.get('tag_name') or release.get('name')
        if not latest:
            logger.info('Проверка версии MagicIoTm: тегов релизов в репозитории пока нет')
            return {'success': True, 'current_version': current, 'latest_version': None,
                    'update_available': False, 'release_url': None, 'release_name': '',
                    'message': 'В репозитории пока нет тегов релизов'}
        current_tuple = _version_tuple(current)
        latest_tuple = _version_tuple(latest)
        update_available = bool(latest_tuple and (not current_tuple or latest_tuple > current_tuple))
        logger.info('Проверка версии MagicIoTm: текущая=%s, последняя=%s, доступно_обновление=%s', current, latest, update_available)
        result = {'success': True, 'current_version': current, 'latest_version': latest,
                  'update_available': update_available,
                  'release_url': release.get('html_url') or f'https://github.com/{REPOSITORY}/tree/{latest}',
                  'release_name': release.get('name') or latest, 'message': None}
        with _cache_lock:
            _check_cache['data'] = result
            _check_cache['at'] = time.time()
        return result
    except (URLError, TimeoutError, ValueError, OSError) as exc:
        message = str(exc)
        if isinstance(exc, HTTPError) and exc.code in (403, 429):
            message = (f'GitHub API вернул {exc.code} (превышен лимит запросов 60/час '
                       'без токена), повторите позже')
        logger.warning('Проверка версии MagicIoTm на GitHub не удалась: %s', message)
        return {'success': False, 'current_version': current, 'latest_version': None,
                'update_available': False, 'message': message}


def install_update():
    """Загружает последний GitHub release поверх приложения; сохраняет пользовательские данные."""
    try:
        info = json.loads(_request(API_URL).decode('utf-8'))
    except Exception:
        info = {}
    if not info.get('zipball_url'):
        try:
            tags = json.loads(_request(TAGS_URL).decode('utf-8'))
        except Exception:
            tags = []
        tag = _latest_tag(tags)
        if tag:
            # Код берём из актуальной ветки main, а версию — из последнего тега:
            # архив устаревшего тега откатывал приложение к старой версии.
            info = {'zipball_url': f'https://github.com/{REPOSITORY}/archive/refs/heads/main.zip',
                    'tag_name': tag.get('name')}
    archive_url = info.get('zipball_url')
    version = info.get('tag_name')
    if not archive_url or not _version_tuple(version):
        raise ValueError('В GitHub не найден архив последнего релиза')
    logger.info('Установка обновления MagicIoTm %s: архив %s', version, archive_url)

    root = Path(MAGICIOTM_ROOT).resolve()
    with tempfile.TemporaryDirectory(prefix='magiciotm-update-') as temp:
        archive_path = Path(temp) / 'release.zip'
        archive_path.write_bytes(_request(archive_url))
        with zipfile.ZipFile(archive_path) as archive:
            members = archive.infolist()
            top_levels = {Path(member.filename).parts[0] for member in members if member.filename}
            if len(top_levels) != 1:
                raise ValueError('Неверная структура архива релиза')
            prefix = next(iter(top_levels)) + '/'
            updated = []
            for member in members:
                name = member.filename
                if not name.startswith(prefix):
                    continue
                relative = Path(name[len(prefix):])
                if not relative.parts:
                    continue
                target = (root / relative).resolve()
                if target != root and root not in target.parents:
                    raise ValueError('Архив содержит недопустимый путь')
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    existed = target.is_file()
                    with archive.open(member) as source, target.open('wb') as destination:
                        shutil.copyfileobj(source, destination)
                    updated.append(relative.as_posix())
                    logger.info('Обновление: %s %s (%s байт)',
                                'обновлён' if existed else 'создан',
                                relative.as_posix(), target.stat().st_size)
    logger.info('Обновление MagicIoTm %s завершено: изменено файлов %s из %s в архиве',
                version, len(updated), len(members))
    with _cache_lock:
        _check_cache['data'] = None
        _check_cache['at'] = 0.0
    return {'success': True, 'version': version, 'restart_required': True, 'files': updated}
