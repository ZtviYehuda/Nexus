"""
One place that tells people about an event: the in-app bell and Web Push.

`notify` is for events that have nowhere else to show up (transfers, deletion requests,
reminders): it stores one row per recipient in core.notifications and pushes it.
`push` is for events that already appear in the bell (chat, tickets): pass the bell
alert id as the tag, so the device shows the event once.

Neither ever raises: a failed notification must not fail the action it reports.
"""
import logging
import uuid
from concurrent.futures import ThreadPoolExecutor, wait
from typing import Iterable, List, Optional

from app.core.webpush_service import send_push_to_user
from app.database.connection import get_db_connection

logger = logging.getLogger("nexus.notifications.dispatch")

PUSH_WAIT_SECONDS = 6
PREFERENCE_KEYS = ("notif_sick_leave", "notif_transfers", "notif_morning_report")


def admin_user_ids() -> List[str]:
    """Active system administrators (the support team)."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT u.id::text FROM security.users u
                    WHERE u.deleted_at IS NULL AND COALESCE(u.is_active, TRUE)
                      AND (LOWER(u.username) = 'admin' OR EXISTS (
                            SELECT 1 FROM security.user_roles ur JOIN security.roles r ON r.id = ur.role_id
                            WHERE ur.user_id = u.id AND UPPER(r.name) = 'ADMIN'));
                """)
                return [str(row[0]) for row in cur.fetchall()]
    except Exception as e:
        logger.warning(f"Could not list administrators: {e}")
        return []


def commander_accounts() -> List[str]:
    """User ids of every active commander."""
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    SELECT DISTINCT u.id::text FROM security.users u
                    JOIN security.user_roles ur ON ur.user_id = u.id
                    JOIN security.roles r ON r.id = ur.role_id
                    WHERE u.deleted_at IS NULL AND COALESCE(u.is_active, TRUE)
                      AND r.name IN ('COMMANDER', 'DIVISION_COMMANDER');
                """)
                return [str(row[0]) for row in cur.fetchall()]
    except Exception as e:
        logger.warning(f"Could not list commanders: {e}")
        return []


def allowed_units(user_id: str) -> set:
    from app.core.authorization.org_hierarchy import get_user_effective_scope
    try:
        return {str(u) for u in (get_user_effective_scope(user_id).get("allowed_unit_ids") or [])}
    except Exception as e:
        logger.warning(f"Could not resolve the units of {user_id}: {e}")
        return set()


def commanders_of(unit_id) -> List[str]:
    """Commanders whose command covers the unit."""
    return [u for u in commander_accounts() if str(unit_id) in allowed_units(u)]


def _wants(cur, user_id: str, preference: str) -> bool:
    cur.execute(
        "SELECT notification_preferences ->> %s FROM security.user_preferences WHERE user_id = %s;",
        (preference, user_id),
    )
    row = cur.fetchone()
    return not row or str(row[0]).lower() != "false"


def _recipients(user_ids: Iterable, exclude: Iterable = ()) -> List[str]:
    skip = {str(u) for u in exclude if u}
    return [u for u in dict.fromkeys(str(u) for u in user_ids if u) if u not in skip]


def notify(user_ids: Iterable, *, title: str, body: str, url: str, kind: str,
           severity: str = "INFO", preference: Optional[str] = None, exclude: Iterable = ()) -> List[str]:
    """Bell row and push for each recipient who did not turn `preference` off. Returns who was told."""
    created = []
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                for user_id in _recipients(user_ids, exclude):
                    if preference and not _wants(cur, user_id, preference):
                        continue
                    notification_id = str(uuid.uuid4())
                    cur.execute("""
                        INSERT INTO core.notifications
                            (id, tenant_id, user_id, notification_type, severity, message, status, created_at)
                        SELECT %s, tenant_id, id, %s, %s, %s, 'UNREAD', NOW()
                        FROM security.users WHERE id::text = %s;
                    """, (notification_id, kind, severity, f"{title}\n{body}", user_id))
                    created.append((user_id, notification_id))
            conn.commit()
    except Exception as e:
        logger.warning(f"Could not store a {kind} notification: {e}")
        return []

    _push_all([(user_id, f"notif-{nid}") for user_id, nid in created], title, body, url)
    return [user_id for user_id, _ in created]


def push(user_ids: Iterable, *, title: str, body: str, url: str, tag: str, exclude: Iterable = ()) -> None:
    _push_all([(user_id, tag) for user_id in _recipients(user_ids, exclude)], title, body, url)


def _push_all(targets, title: str, body: str, url: str) -> None:
    """Sends before the response goes out (Cloud Run stops the CPU afterwards), bounded in time."""
    if not targets:
        return
    from app.modules.notifications.chat_service import get_aliases

    body = body if len(body) <= 180 else body[:177] + "..."

    def one(user_id, tag):
        try:
            send_push_to_user(list(get_aliases(user_id)), title=title, body=body, url=url, tag=tag)
        except Exception as e:
            logger.warning(f"Push to {user_id} failed: {e}")

    executor = ThreadPoolExecutor(max_workers=min(4, len(targets)))
    wait([executor.submit(one, *target) for target in targets], timeout=PUSH_WAIT_SECONDS)
    executor.shutdown(wait=False)
