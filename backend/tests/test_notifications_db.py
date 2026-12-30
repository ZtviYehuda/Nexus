"""The SQL of alerts, reminders and reset codes, on a real PostgreSQL.

Skipped unless TEST_DATABASE_URL points at a server where a database can be created:
    TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres python -m pytest tests/test_notifications_db.py
Each run creates its own database from docker/postgres.init.sql and drops it."""
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg2
import pytest
from psycopg2 import sql
from psycopg2.extensions import make_dsn

from app.database.connection import DatabaseConnectionManager, _ReusingConnectionPool, get_db_connection
from app.modules.notifications import dispatch, reminders
from app.modules.security.reset_codes import ResetCodeStore, hash_code

SERVER = os.getenv("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not SERVER, reason="TEST_DATABASE_URL is not set")

ROOT = Path(__file__).resolve().parents[2]
TENANT = "00000000-0000-0000-0000-000000000001"
UNIT, OTHER_UNIT = "00000000-0000-0000-0000-000000001001", "00000000-0000-0000-0000-000000002001"
SUNDAY = datetime(2026, 12, 27, 9, 30, tzinfo=timezone(timedelta(hours=2)))


@pytest.fixture(scope="module")
def database():
    name = f"nexus_test_{uuid.uuid4().hex[:12]}"
    server = psycopg2.connect(SERVER)
    server.autocommit = True
    server.cursor().execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
    dsn = make_dsn(SERVER, dbname=name)
    try:
        conn = psycopg2.connect(dsn)
        conn.cursor().execute((ROOT / "docker/postgres.init.sql").read_text(encoding="utf-8"))
        conn.commit()
        conn.close()
        yield dsn
    finally:
        server.cursor().execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(name)))
        server.close()


@pytest.fixture(autouse=True)
def pool(database, monkeypatch):
    connections = _ReusingConnectionPool(1, 10, dsn=database)
    monkeypatch.setattr(DatabaseConnectionManager, "_pool", connections)
    monkeypatch.setattr(DatabaseConnectionManager, "_slots", threading.BoundedSemaphore(10))
    monkeypatch.setattr(dispatch, "send_push_to_user", lambda *a, **k: None)
    yield
    connections.closeall()


def run(query, *params):
    with get_db_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(query, params)
            rows = cur.fetchall() if cur.description else []
        conn.commit()
    return rows


def person(unit, role=None):
    """A user with an employee record; returns (user id, employee id)."""
    name = uuid.uuid4().hex[:10]
    user = run("INSERT INTO security.users (tenant_id, username, email) VALUES (%s, %s, %s) RETURNING id::text;",
               TENANT, name, f"{name}@example.com")[0][0]
    employee = run("""INSERT INTO workforce.employees (user_id, org_unit_id, employee_number, first_name, last_name,
                          birthdate_ciphertext, birthdate_nonce, birthdate_tag, rank, position, service_type)
                      VALUES (%s, %s, %s, 'דנה', 'לוי', '', '', '', 'סמל', 'אנליסט', 'קבע') RETURNING id::text;""",
                   user, unit, name)[0][0]
    if role:
        run("INSERT INTO security.user_roles (user_id, role_id) SELECT %s, id FROM security.roles WHERE name = %s;",
            user, role)
    return user, employee


def bell(user):
    return [(kind, message) for kind, message in run(
        "SELECT notification_type, message FROM core.notifications WHERE user_id = %s ORDER BY created_at;", user)]


@pytest.fixture
def team():
    """Commander and one policeman in UNIT, and a commander of OTHER_UNIT."""
    run("DELETE FROM workforce.employees;")
    run("DELETE FROM security.users;")
    commander, _ = person(UNIT, "COMMANDER")
    other, _ = person(OTHER_UNIT, "COMMANDER")
    _, employee = person(UNIT)
    return commander, other, employee


# ── Reset codes ───────────────────────────────────────────────────────────────

def _state(code="123456"):
    now = datetime.now(timezone.utc)
    return {"code": hash_code(code), "expires_at": now + timedelta(minutes=15), "attempts": 0, "requests": [now]}


def test_reset_state_survives_the_database():
    store, state = ResetCodeStore(), _state()
    assert store.get("u", {}) == {}
    store["u"] = state
    assert ResetCodeStore().get("u") == state  # another instance reads the same state
    assert "123456" not in run("SELECT state::text FROM security.password_reset_codes;")[0][0]
    store["u"] = _state("654321")
    assert store.get("u")["code"] == hash_code("654321")
    store.pop("u", None)
    assert store.get("u") is None


def test_guesses_at_the_same_moment_cannot_pass_the_limit():
    store = ResetCodeStore()
    store["u"] = _state()
    with ThreadPoolExecutor(8) as threads:
        taken = [s for s in threads.map(lambda _: store.take_attempt("u", 5), range(40)) if s]
    assert sorted(s["attempts"] for s in taken) == [1, 2, 3, 4, 5]
    store.return_attempt("u")
    assert store.take_attempt("u", 5)["attempts"] == 5
    assert store.take_attempt("nobody", 5) is None


# ── Alerts and reminders ──────────────────────────────────────────────────────

def test_alert_reaches_the_units_commander_unless_switched_off(team):
    commander, other, _ = team
    message = dict(title="כותרת", body="תוכן", url="/transfers", kind="TRANSFER_REQUESTED", preference="notif_transfers")
    assert dispatch.commanders_of(UNIT) == [commander]
    assert dispatch.notify([commander], **message) == [commander]
    assert bell(commander) == [("TRANSFER_REQUESTED", "כותרת\nתוכן")]
    run("""INSERT INTO security.user_preferences (user_id, notification_preferences)
           VALUES (%s, '{"notif_transfers": false}');""", commander)
    assert dispatch.notify([commander, other], **message) == [other]


def test_admins_are_found_by_role():
    admin, _ = person(UNIT, "ADMIN")
    assert admin in dispatch.admin_user_ids()
    run("UPDATE security.users SET is_active = FALSE WHERE id = %s;", admin)
    assert admin not in dispatch.admin_user_ids()


def test_morning_report_is_sent_once_a_day_and_again_next_year(team):
    commander, other, employee = team
    run("""INSERT INTO workforce.employee_daily_schedule
               (tenant_id, employee_id, organization_unit_id, schedule_date, status_id)
           SELECT %s, %s, %s, %s, id FROM workforce.schedule_statuses WHERE code = 'AVAILABLE';""",
        TENANT, employee, UNIT, SUNDAY.date())
    assert reminders.run_due_jobs(SUNDAY)["morning_report"] == 0  # everyone reported
    run("DELETE FROM workforce.employee_daily_schedule;")
    # The same date a year ago has the same title and must not count as today's reminder
    run("""INSERT INTO core.notifications (tenant_id, user_id, notification_type, severity, message, created_at)
           VALUES (%s, %s, 'MORNING_REPORT', 'WARNING', %s, %s);""",
        TENANT, commander, f"חוסר דיווח בוקר ({SUNDAY:%d/%m})\nx", SUNDAY - timedelta(days=365))
    assert reminders.run_due_jobs(SUNDAY)["morning_report"] == 1
    run("UPDATE core.notifications SET created_at = %s WHERE created_at > %s;", SUNDAY, SUNDAY - timedelta(days=2))
    assert reminders.run_due_jobs(SUNDAY + timedelta(hours=2))["morning_report"] == 0
    assert len(bell(commander)) == 2 and bell(other) == []


def test_sick_leave_is_sent_once(team):
    commander, other, employee = team
    run("""INSERT INTO workforce.employee_daily_schedule
               (tenant_id, employee_id, organization_unit_id, schedule_date, status_id)
           SELECT %s, %s, %s, %s::date - d, s.id
           FROM workforce.schedule_statuses s, generate_series(0, 4) d WHERE s.code = 'SICK';""",
        TENANT, employee, UNIT, SUNDAY.date())
    assert reminders.run_due_jobs(SUNDAY)["sick_leave"] == 1
    assert reminders.run_due_jobs(SUNDAY + timedelta(hours=1))["sick_leave"] == 0
    assert [kind for kind, _ in bell(commander)].count("SICK_LEAVE") == 1
    assert "SICK_LEAVE" not in [kind for kind, _ in bell(other)]


def test_two_instances_do_not_run_the_reminders_together(team):
    with get_db_connection() as conn:
        conn.cursor().execute("SELECT pg_advisory_xact_lock(hashtext('nexus-reminders'));")
        assert reminders.run_due_jobs(SUNDAY) == {"morning_report": 0, "sick_leave": 0}
        conn.rollback()


def test_migration_005_can_run_twice_and_creates_the_reset_table():
    run("DROP TABLE security.password_reset_codes;")
    migration = (ROOT / "database/migrations/005_statuses_and_reset_codes.sql").read_text(encoding="utf-8")
    for _ in range(2):
        run(migration.replace("%", "%%"))
    store = ResetCodeStore()
    store["u"] = _state()
    assert store.get("u")
