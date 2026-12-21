"Обновления самого приложения."""
import logging
from flask import Blueprint, jsonify
from utils.app_update import check_update, install_update
bp = Blueprint('updates', __name__)
logger = logging.getLogger(__name__)

@bp.route('/app/update', methods=['GET'])
def api_app_update_check():
    return jsonify(check_update())

@bp.route('/app/update', methods=['POST'])
def api_app_update_install():
    try:
        return jsonify(install_update())
    except Exception as exc:
        logger.exception('Не удалось обновить MagicIoTm')
        return jsonify({'success': False, 'error': str(exc)}), 500
