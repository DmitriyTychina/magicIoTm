import logging

import state.globals as globals_
from flask import Blueprint, request, jsonify, Response

from core.builder import get_platformio_path, resolve_build_config, is_running, event_stream, get_status, start
from core.measurer import is_running as measure_is_running
from core.config import PROJECT_ROOT, ROOT_CONFIG_FILE, PLATFORMIO_INI_FILE, BASE_DIR, save_platform_fs_total, build_size_check, _project_dir
from utils import projects
from utils import sandbox

logger = logging.getLogger(__name__)

bp = Blueprint('build', __name__)


def _size_report(sizes):
    """Отчёт о проверке размеров после компиляции (для события 'done' сборки)."""
    return build_size_check(sizes)


@bp.route('/build/start', methods=['POST'])
def api_build_start():
    """Запуск сборки в фоне. Перед сборкой сохраняем текущий конфиг."""
    if not globals_.current_project:
        return jsonify({"success": False, "error": "Проект не открыт"}), 400
    if is_running():
        return jsonify({"success": False, "error": "Сборка уже выполняется"}), 409
    if measure_is_running():
        return jsonify({"success": False, "error": "Замер размера уже выполняется — дождитесь его завершения"}), 409

    # Проверка песочницы — ДО чтения профиля/конфига: если IoTManager или
    # версии модулей обновились, спрашиваем пользователя (UI показывает диалог
    # и повторяет запрос с sync=true). Иначе песочницы может не быть вовсе
    # (пустой профиль) — проверка всё равно должна сработать.
    data = request.get_json(silent=True) or {}
    if not data.get('sync'):
        try:
            upd = sandbox.check_updates()
        except Exception as e:  # noqa: BLE001
            logger.warning(f"sandbox/status перед сборкой: {e}")
            upd = None
        if upd and upd.get('need_sync'):
            return jsonify({
                "success": False,
                "code": "sandbox_sync",
                "error": "Песочница сборки устарела — нужно обновить IoTManager и/или модули",
                "sandbox_sync": upd,
            }), 409
    else:
        if data.get('recheck_sizes'):
            # Пользователь согласился пересчитать размеры полностью — сбрасываем,
            # чтобы замер прошёл заново (база + модули).
            try:
                from utils import mod_sizes
                mod_sizes.save_sizes({})
            except Exception as e:  # noqa: BLE001
                logger.warning(f"build/start: не сброшены размеры: {e}")
        # Явное согласие пользователя: фиксируем версии, чтобы следующий
        # /api/sandbox/status не просил синхронизацию повторно.
        try:
            sandbox.sync_sandbox(force=False)
        except Exception as e:  # noqa: BLE001
            logger.warning(f"build/start: не зафиксированы версии песочницы: {e}")

    if globals_.current_config:
        try:
            with globals_._lock:
                projects.save_project_config(globals_.current_project["category"], globals_.current_project["name"], globals_.current_config)
        except Exception as e:
            logger.error(f"Не удалось сохранить конфиг перед сборкой: {e}")
    cfg = resolve_build_config(globals_.current_project, globals_.current_config or {})
    if cfg is None:
        return jsonify({"success": False, "error": "Не удалось определить пути для сборки"}), 400

    start(cfg)
    logger.info(f"Сборка запущена: {cfg['project_label']}, env={cfg['env']}")
    return jsonify({"success": True})


@bp.route('/build/stream')
def api_build_stream():
    """SSE-поток событий сборки (лог, шаги, финал)."""
    def gen():
        for chunk in event_stream(done_hook=_size_report):
            yield chunk
        try:
            st = get_status()
            if st.get("success") and st.get("sizes") and st["sizes"].get("fs_total"):
                save_platform_fs_total(globals_.current_platform, st["sizes"]["fs_total"])
        except Exception as e:
            logger.error(f"Не удалось сохранить total_fs после сборки: {e}")
    return Response(gen(), mimetype="text/event-stream",
                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
