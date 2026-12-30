"""
Time-based notifications: the morning report reminder and long sick leave.

`run_due_jobs` is safe to call often and from several instances: each notification is
created once. It runs from the alerts poll (at most every CHECK_EVERY_SECONDS) and from
POST /api/notifications/jobs/run, for a cron or Cloud Scheduler when nobody is online.
"""
import logging
import time
from datetime import datetime, timedelta, timezone

from app.database.connection import get_db_connection
from app.modules.notifications import dispatch

logger = logging.getLogger("nexus.notifications.reminders")

CHECK_EVERY_SECONDS = 600
SICK_DAYS = 5  # "more than 4 days in a row"
DEFAULT_DEADLINE = "09:00"
QUIET_FROM_HOUR = 20
_last_check = 0.0


def now_local() -> datetime:
    try:
        from zoneinfo import ZoneInfo
        return datetime.now(ZoneInfo("Asia/Jerusalem"))
    except Exception:
        return datetime.now(timezone(timedelta(hours=2)))


def run_if_due() -> None:
    global _last_check
    if time.monotonic() - _last_check < CHECK_EVERY_SECONDS:
        return
    _last_check = time.monotonic()
    try:
        run_due_jobs()
    except Exception as e:
        logger.warning(f"Reminder jobs failed: {e}")


def run_due_jobs(now: datetime = None) -> dict:
    now = now or now_local()
    result = {"morning_report": 0, "sick_leave": 0}
    if now.hour < 7 or now.hour >= QUIET_FROM_HOUR:
        return result
    # One instance at a time; the lock is released with the transaction
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT pg_try_advisory_xact_lock(hashtext('nexus-reminders'));")
            if cur.fetchone()[0]:
                result["morning_report"] = _morning_report(now)
                result["sick_leave"] = _sick_leave(now.date())
        conn.commit()
    return result


def _query(sql, params=()):
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall()


def _setting(key: str, default: str) -> str:
    rows = _query("SELECT value FROM core.system_settings WHERE key = %s;", (key,))
    return (rows[0][0] if rows and rows[0][0] else default)


def _already_told(user_id: str, kind: str, message: str) -> bool:
    return bool(_query(
        "SELECT 1 FROM core.notifications WHERE user_id::text = %s AND notification_type = %s AND message = %s LIMIT 1;",
        (user_id, kind, message),
    ))


def _morning_report(now: datetime) -> int:
    # working_days counts from Sunday = 0
    working = {d.strip() for d in _setting("working_days", "0,1,2,3,4").split(",")}
    if str((now.weekday() + 1) % 7) not in working:
        return 0
    if now.strftime("%H:%M") < _setting("morning_report_deadline", DEFAULT_DEADLINE):
        return 0
    missing = _query("""
        SELECT e.org_unit_id::text, e.user_id::text FROM workforce.employees e
        WHERE e.deleted_at IS NULL AND NOT EXISTS (
            SELECT 1 FROM workforce.employee_daily_schedule d
            WHERE d.employee_id = e.id AND d.schedule_date = %s);
    """, (now.date(),))
    if not missing:
        return 0

    title = f"חוסר דיווח בוקר ({now:%d/%m})"
    sent = 0
    for commander in dispatch.commander_accounts():
        units = dispatch.allowed_units(commander)
        count = sum(1 for unit, user in missing if unit in units and user != commander)
        if not count:
            continue
        # One reminder a day, even if the number changes later. The title has no year, hence the date.
        if _query("""SELECT 1 FROM core.notifications WHERE user_id::text = %s
                     AND notification_type = 'MORNING_REPORT' AND message LIKE %s
                     AND created_at > %s LIMIT 1;""",
                  (commander, title + "%", now - timedelta(days=1))):
            continue
        sent += len(dispatch.notify(
            [commander], title=title, body=f"שוטרים ביחידה שלך ללא סטטוס להיום: {count}",
            url="/attendance", kind="MORNING_REPORT", severity="WARNING", preference="notif_morning_report",
        ))
    return sent


def _sick_leave(today) -> int:
    rows = _query("""
        SELECT d.employee_id::text, d.schedule_date, e.first_name, e.last_name,
               e.org_unit_id::text, e.user_id::text
        FROM workforce.employee_daily_schedule d
        JOIN workforce.schedule_statuses s ON s.id = d.status_id AND s.code = 'SICK'
        JOIN workforce.employees e ON e.id = d.employee_id AND e.deleted_at IS NULL
        WHERE d.schedule_date BETWEEN %s AND %s
          AND d.employee_id IN (
              SELECT t.employee_id FROM workforce.employee_daily_schedule t
              JOIN workforce.schedule_statuses ts ON ts.id = t.status_id AND ts.code = 'SICK'
              WHERE t.schedule_date = %s)
        ORDER BY d.employee_id, d.schedule_date DESC;
    """, (today - timedelta(days=366), today, today))
    employees = {}
    for employee_id, day, first, last, unit, user in rows:
        item = employees.setdefault(employee_id, {"name": f"{first} {last}", "unit": unit,
                                                  "user": user, "start": today + timedelta(days=1)})
        if day == item["start"] - timedelta(days=1):
            item["start"] = day

    sent = 0
    for item in employees.values():
        if (today - item["start"]).days + 1 < SICK_DAYS:
            continue
        title = "מחלה ממושכת"
        body = f"{item['name']} בסטטוס מחלה ברצף מאז {item['start']:%d/%m/%Y}"
        recipients = [u for u in dispatch.commanders_of(item["unit"])
                      if u != item["user"] and not _already_told(u, "SICK_LEAVE", f"{title}\n{body}")]
        sent += len(dispatch.notify(
            recipients, title=title, body=body, url="/attendance", kind="SICK_LEAVE",
            severity="WARNING", preference="notif_sick_leave",
        ))
    return sent
