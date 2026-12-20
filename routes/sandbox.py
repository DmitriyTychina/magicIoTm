"""
Песочница сборки — маршруты Flask для проверки обновлений и синхронизации.

Песочница (.iotm_sandbox) — рабочая копия IoTManager, в которой идут сборка
и замер: сам IoTManager не меняется (см. utils/sandbox.py). При обновлении
IoTManager или версий модулей пользователь решает, синхронизировать ли
песочницу и пересчитать ли размеры модулей (базовые и/или изменившихся).
"""

import logging

from flask import Blueprint, jsonify, request

from utils import sandbox, mod_sizes

logger = logging.getLogger(__name__)

bp = Blueprint('sandbox', __name__)


@bp.route('/sandbox/status', methods=['GET'])
def api_sandbox_status():
    """Сравнение версий IoTManager/модулей в источнике и песочнице.

    Возвращает результат utils.sandbox.check_updates() — что изменилось
    (версия IoTManager, версии модулей), нужно ли синхронизировать песочницу.
    """
    try:
        info = sandbox.check_updates()
    except Exception as e:  # noqa: BLE001
        logger.error(f"sandbox/status: {e}")
        return jsonify({"success": False, "error": str(e)}), 500
    return jsonify({"success": True, **info})


@bp.route('/sandbox/sync', methods=['POST'])
def api_sandbox_sync():
    """Синхронизация песочницы с IoTManager (явное согласие пользователя).

    body (необязательно):
      recheck_sizes          — пересчитать размеры полностью (базу и модули);
      recheck_changed_modules — пересчитать изменившиеся модули (база не трогается);
      recheck_baseline       — пересчитать только базовый размер платформы.

    После синхронизации снимок версий фиксируется: повторный /sandbox/status
    не будет просить обновиться, пока IoTManager снова не изменится.
    Исходный IoTManager не изменяется — только песочница.
    """
    data = request.json or {}
    try:
        sandbox.sync_sandbox(force=True)
    except Exception as e:  # noqa: BLE001
        logger.error(f"sandbox/sync: {e}")
        return jsonify({"success": False, "error": str(e)}), 500

    if data.get('recheck_sizes'):
        # Полный пересчёт: размеры прежних версий сбрасываем, чтобы замер
        # прошёл заново (и база, и все модули).
        try:
            mod_sizes.save_sizes({})
        except Exception as e:  # noqa: BLE001
            logger.warning(f"sandbox/sync: не сброшены размеры: {e}")
    elif data.get('recheck_changed_modules'):
        # Размеры модулей привязаны к moduleVersion; при изменении версии
        # запись просто не найдётся — модуль пересчитается сам. Старые записи
        # для обновлённых модулей можно удалить.
        removed = _drop_sizes_of_changed(data.get('modules') or [])
    elif data.get('recheck_baseline'):
        # Базу пересчитают из UI/замера (кнопка «Базовая прошивка»).
        pass

    logger.info(f"Песочница синхронизирована: {sandbox.sandbox_root()}")
    return jsonify({
        "success": True,
        "sandbox": sandbox.sandbox_root(),
        "status": sandbox.check_updates(),
    })


def _drop_sizes_of_changed(module_names):
    """Легаси-хук (больше не удаляет записей).

    Размеры хранятся с историей по версиям (utils/mod_sizes.py): при смене
    версии модуля запись НЕ удаляется и НЕ перезаписывается — для новой
    версии добавится новая запись при следующем замере. Актуальность
    определяется по moduleVersion при чтении (merge_into_cache).
    """
    return 0
