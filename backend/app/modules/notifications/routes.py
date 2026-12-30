from flask import Blueprint, request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity, get_jwt
import hmac
import logging
import os

from app.core.webpush_service import (
    delete_push_subscription,
    get_or_create_vapid_keys,
    save_push_subscription,
    send_push_to_user,
)
from app.modules.notifications import chat_service
from app.modules.notifications.chat_service import ChatError
from app.modules.notifications.repositories import NotificationRepository
from app.modules.notifications.services import NotificationService
from app.modules.notifications.schemas import NotificationResponse
from app.core.authorization import require_permission, ScopeType, AccessDeniedError
from app.core.responses import ApiResponse

from app.modules.notifications.reminders import run_due_jobs

logger = logging.getLogger("nexus.modules.notifications.routes")

notifications_bp = Blueprint("notifications", __name__)

# Initialize dependencies
notif_repo = NotificationRepository()
notif_service = NotificationService(notification_repo=notif_repo)


def _get_aliases(identifier: str):
    """Every id (user id, username, employee id, support aliases) of one person, in lower case."""
    try:
        return tuple(chat_service.get_aliases(identifier))
    except Exception as e:
        logger.error(f"Error resolving aliases for {identifier}: {e}")
        return (str(identifier).lower(),)


def _chat_failure(message: str, error: Exception):
    logger.error(f"{message}: {error}", exc_info=True)
    return jsonify({"error": message}), 500


@notifications_bp.route("/notifications", methods=["GET"])
@require_permission("notifications.view", ScopeType.ORGANIZATION_UNIT)
def list_notifications():
    """Lists alerts and messages accessible within the commander's organizational hierarchy."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")
    status_filter = request.args.get("status")

    results = notif_service.list_notifications(tenant_id, user_id, status_filter)
    serialized = [NotificationResponse.model_validate(n).model_dump() for n in results]
    
    return ApiResponse.success(data=serialized)


@notifications_bp.route("/notifications/<notification_id>/read", methods=["PUT"])
@require_permission("notifications.manage", ScopeType.ORGANIZATION_UNIT)
def mark_read(notification_id):
    """Marks a specific operational alert as read."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")

    try:
        success = notif_service.mark_read(notification_id, tenant_id, user_id)
        if not success:
            return ApiResponse.error(message="Notification not found or already read.", error_code="NOT_FOUND", status_code=404)
    except AccessDeniedError as e:
        return ApiResponse.error(message=str(e), error_code="FORBIDDEN", status_code=403)
    except ValueError as e:
        return ApiResponse.error(message=str(e), error_code="BAD_REQUEST", status_code=400)

    return ApiResponse.success(message="Notification marked as read successfully.")


@notifications_bp.route("/notifications/read-all", methods=["PUT"])
@require_permission("notifications.manage", ScopeType.ORGANIZATION_UNIT)
def mark_all_read():
    """Marks all scoped alerts as read for the current session user."""
    user_id = get_jwt_identity()
    claims = get_jwt()
    tenant_id = claims.get("tenant_id")

    notif_service.mark_all_read(tenant_id, user_id)
    return ApiResponse.success(message="All scoped notifications marked as read.")


@notifications_bp.route("/notifications/send", methods=["POST"])
@jwt_required()
def send_chat_notification():
    """Sends a direct or group message."""
    data = request.get_json(silent=True) or {}
    recipient_ids = list(data.get("recipient_ids") or [])
    if data.get("recipient_id"):
        recipient_ids.append(data["recipient_id"])
    try:
        sent = chat_service.send_message(
            user_id=str(get_jwt_identity()),
            tenant_id=get_jwt().get("tenant_id") or "default-tenant",
            recipient_ids=recipient_ids,
            text=str(data.get("description") or data.get("message") or ""),
            title=data.get("title"),
        )
    except ChatError as e:
        return jsonify({"error": e.message}), e.status
    except Exception as e:
        return _chat_failure("שליחת ההודעה נכשלה", e)
    return jsonify({"success": True, "data": sent, "message": "ההודעה נשלחה בהצלחה"}), 200


@notifications_bp.route("/notifications/messages", methods=["GET"])
@jwt_required()
def list_user_messages_overview():
    """One entry per conversation: who it is with, the last message and the unread count."""
    try:
        return jsonify(chat_service.list_conversations(str(get_jwt_identity()))), 200
    except Exception as e:
        return _chat_failure("טעינת השיחות נכשלה", e)


@notifications_bp.route("/notifications/messages/conversation/<recipient_id>", methods=["GET"])
@jwt_required()
def get_chat_conversation(recipient_id):
    """
    Messages with one person, oldest first.

    ?limit= returns only the newest ones, ?before_id= the page before a known message.
    """
    try:
        messages = chat_service.get_conversation(
            str(get_jwt_identity()),
            recipient_id,
            limit=request.args.get("limit", chat_service.MAX_PAGE, type=int),
            before_id=request.args.get("before_id", type=int),
        )
        return jsonify(messages), 200
    except Exception as e:
        return _chat_failure("טעינת השיחה נכשלה", e)


@notifications_bp.route("/notifications/messages/conversation/<recipient_id>", methods=["DELETE"])
@jwt_required()
def delete_chat_conversation(recipient_id):
    """Clears conversation history between current user and specified recipient."""
    try:
        chat_service.delete_conversation(str(get_jwt_identity()), recipient_id)
        return jsonify({"success": True, "message": "Conversation history deleted"}), 200
    except Exception as e:
        return _chat_failure("מחיקת השיחה נכשלה", e)


@notifications_bp.route("/notifications/push/vapid-public-key", methods=["GET"])
def get_vapid_public_key():
    """Returns the server's public VAPID key for Web Push subscriptions."""
    try:
        public_key, _ = get_or_create_vapid_keys()
        return jsonify({"success": True, "public_key": public_key}), 200
    except Exception as e:
        logger.error(f"Error fetching VAPID public key: {e}", exc_info=True)
        return jsonify({"success": False, "error": "שגיאה בקבלת מפתח התראות"}), 500


@notifications_bp.route("/notifications/push/subscribe", methods=["POST"])
@jwt_required()
def subscribe_web_push():
    """Registers or updates a device Web Push subscription for the authenticated user."""
    user_id = get_jwt_identity()
    data = request.get_json() or {}
    subscription = data.get("subscription") or data
    user_agent = request.headers.get("User-Agent", "")
    saved = save_push_subscription(str(user_id), subscription, user_agent=user_agent)
    if not saved:
        return jsonify({"success": False, "error": "מנוי התראות אינו תקין"}), 400
    return jsonify({"success": True, "message": "המכשיר נרשם לקבלת התראות בהצלחה"}), 200


@notifications_bp.route("/notifications/push/unsubscribe", methods=["POST"])
@jwt_required()
def unsubscribe_web_push():
    """Removes a Web Push subscription endpoint."""
    data = request.get_json() or {}
    endpoint = data.get("endpoint") or (data.get("subscription") or {}).get("endpoint")
    delete_push_subscription(endpoint)
    return jsonify({"success": True, "message": "רישום ההתראות הוסר"}), 200


@notifications_bp.route("/notifications/jobs/run", methods=["POST"])
def run_reminder_jobs():
    """For cron / Cloud Scheduler. Off unless JOBS_TOKEN is set on the server."""
    token = os.getenv("JOBS_TOKEN") or ""
    if not token or not hmac.compare_digest(request.headers.get("X-Jobs-Token", "").encode(), token.encode()):
        return jsonify({"success": False}), 404
    return jsonify({"success": True, **run_due_jobs()}), 200


@notifications_bp.route("/notifications/push/test", methods=["POST"])
@jwt_required()
def test_web_push():
    """Sends a real test Web Push notification to the current user's registered devices."""
    user_id = get_jwt_identity()
    aliases = list(_get_aliases(str(user_id)))
    result = send_push_to_user(
        aliases,
        title="בדיקת התראות Nexus ✅",
        body="מעולה! המכשיר שלך מוגדר ומחובר לקבלת התראות בזמן אמת.",
        url="/",
        tag="test-webpush",
    )
    return jsonify({"success": True, **result}), 200
