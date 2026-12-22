"Обновления самого приложения."""
import logging
from flask import Blueprint, jsonify, request
from utils.app_update import check_update, install_update, schedule_restart
bp = Blueprint('updates', __name__)
logger = logging.getLogger(__name__)

@bp.route('/app/update', methods=['GET'])
def api_app_update_check():
    force = request.args.get('force') in ('1', 'true', 'yes')
    return jsonify(check_update(force=force))

@bp.route('/app/update', methods=['POST'])
def api_app_update_install():
    try:
        return jsonify(install_update())
    except Exception as exc:
        logger.exception('Не удалось обновить MagicIoTm')
        return jsonify({'success': False, 'error': str(exc)}), 500

@bp.route('/app/restart', methods=['POST'])
def api_app_restart():
    if schedule_restart():
        return jsonify({'success': True})
    logger.warning('Перезапуск MagicIoTm не запущен: restart.bat не найден или ОС не Windows')
    return jsonify({'success': False, 'error': 'Не удалось запустить перезапуск (restart.bat не найден)'}), 500
