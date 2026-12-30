"""Alerts (dispatch), reminders and the reminder endpoint, without a database.

The SQL itself runs in test_notifications_db.py."""
import re
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from unittest.mock import MagicMock

import pytest

from app.core.webpush_service import is_allowed_endpoint
from app.modules.notifications import chat_service, dispatch, reminders

SUNDAY = datetime(2026, 12, 27, 9, 30)
TOKEN = "token-for-this-test-only"


# ── dispatch ──────────────────────────────────────────────────────────────────

@pytest.fixture
def pushes(monkeypatch):
    sent = []
    monkeypatch.setattr(chat_service, "get_aliases", lambda user: {user})
    monkeypatch.setattr(dispatch, "send_push_to_user", lambda ids, **payload: sent.append((ids[0], payload)))
    return sent


@pytest.fixture
def bell(monkeypatch):
    """The rows written to core.notifications, as parameter tuples. `bell.off` turned the alert off."""
    cur, conn = MagicMock(), MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    rows = MagicMock(stored=[], off=set())

    def execute(sql, params):
        if "INSERT INTO core.notifications" in sql:
            rows.stored.append(params)
        else:
            cur.fetchone.return_value = ("false" if params[1] in rows.off else None,)

    cur.execute.side_effect = execute

    @contextmanager
    def connection():
        yield conn

    monkeypatch.setattr(dispatch, "get_db_connection", connection)
    return rows


def _notify(users, **kwargs):
    return dispatch.notify(users, title="כותרת", body="תוכן", url="/transfers", kind="TRANSFER_REQUESTED", **kwargs)


def test_each_recipient_gets_one_bell_row_and_one_push_with_its_id(bell, pushes):
    assert _notify(["a", "b", "a", None, "me"], exclude=["me", None]) == ["a", "b"]
    assert [row[-1] for row in bell.stored] == ["a", "b"]
    assert bell.stored[0][3] == "כותרת\nתוכן"
    # The bell uses the same id, so an open app does not show the event twice
    assert {(user, payload["tag"]) for user, payload in pushes} == {
        (row[-1], f"notif-{row[0]}") for row in bell.stored}


def test_a_switched_off_alert_is_neither_stored_nor_pushed(bell, pushes):
    bell.off.add("a")
    assert _notify(["a", "b"], preference="notif_transfers") == ["b"]
    assert [user for user, _ in pushes] == ["b"]
    assert _notify(["a"]) == ["a"]  # alerts without a switch always arrive


def test_a_database_error_does_not_reach_the_caller_and_nothing_is_pushed(monkeypatch, pushes):
    monkeypatch.setattr(dispatch, "get_db_connection", MagicMock(side_effect=RuntimeError("down")))
    assert _notify(["a"]) == []
    assert dispatch.admin_user_ids() == [] and dispatch.commander_accounts() == []
    assert pushes == []


def test_one_failed_push_does_not_stop_the_others(monkeypatch, bell, pushes):
    def send(ids, **payload):
        if ids[0] == "a":
            raise RuntimeError("push service is down")
        pushes.append((ids[0], payload))

    monkeypatch.setattr(dispatch, "send_push_to_user", send)
    assert _notify(["a", "b"]) == ["a", "b"]
    assert [user for user, _ in pushes] == ["b"]


def test_long_push_text_is_cut(pushes):
    dispatch.push(["a"], title="t", body="א" * 500, url="/", tag="ticket-1")
    assert len(pushes[0][1]["body"]) == 180
    assert pushes[0][1]["tag"] == "ticket-1"


def test_commanders_of_a_unit(monkeypatch):
    monkeypatch.setattr(dispatch, "commander_accounts", lambda: ["c1", "c2"])
    monkeypatch.setattr(dispatch, "allowed_units", lambda user: {"c1": {"7"}, "c2": {"8"}}[user])
    assert dispatch.commanders_of(7) == ["c1"]


@pytest.mark.parametrize("endpoint,allowed", [
    ("https://fcm.googleapis.com/fcm/send/x", True),
    ("https://web.push.apple.com/x", True),
    ("http://fcm.googleapis.com/x", False),
    ("https://fcm.googleapis.com:8443/x", False),
    ("https://evilfcm.googleapis.com.example/x", False),
    ("https://notfcm.googleapis.com/x", False),
    ("https://fcm.googleapis.com@169.254.169.254/x", False),
    ("https://[bad", False),
    (None, False),
])
def test_only_known_push_services_are_called(endpoint, allowed):
    assert is_allowed_endpoint(endpoint) is allowed


# ── Reminders ─────────────────────────────────────────────────────────────────

@pytest.fixture
def world(monkeypatch):
    """Commander c1 (user) of unit 7. `missing`, `sick` and `told` answer the reminder queries."""
    env = MagicMock(settings={}, missing=[("7", "u1"), ("7", None), ("8", "u2")], sick=[], told=False, sent=[])

    def query(sql, params=()):
        if "system_settings" in sql:
            return [(env.settings[params[0]],)] if params[0] in env.settings else []
        if "core.notifications" in sql:
            return [(1,)] if env.told else []
        return env.sick if "'SICK'" in sql else env.missing

    def notify(users, **payload):
        env.sent.extend((user, payload) for user in users)
        return list(users)

    monkeypatch.setattr(reminders, "_query", query)
    monkeypatch.setattr(dispatch, "commander_accounts", lambda: ["c1"])
    monkeypatch.setattr(dispatch, "allowed_units", lambda user: {"7"})
    monkeypatch.setattr(dispatch, "notify", notify)
    return env


def test_morning_report_counts_only_the_commanders_own_people(world):
    world.missing.append(("7", "c1"))  # the commander is not reminded about themselves
    assert reminders._morning_report(SUNDAY) == 1
    user, payload = world.sent[0]
    assert user == "c1" and payload["body"].endswith(": 2")
    assert payload["preference"] == "notif_morning_report"


@pytest.mark.parametrize("now,settings", [
    (SUNDAY.replace(hour=8, minute=59), {}),                                 # before the default 09:00
    (SUNDAY, {"morning_report_deadline": "10:00"}),
    (SUNDAY + timedelta(days=5), {}),                                        # Friday
    (SUNDAY, {"working_days": "1,2,3,4"}),
])
def test_no_morning_report_before_the_deadline_or_on_a_day_off(world, now, settings):
    world.settings = settings
    assert reminders._morning_report(now) == 0
    assert world.sent == []


def test_morning_report_is_sent_once_and_only_when_someone_is_missing(world):
    world.told = True
    assert reminders._morning_report(SUNDAY) == 0
    world.told, world.missing = False, [("8", "u2")]
    assert reminders._morning_report(SUNDAY) == 0
    assert world.sent == []


def _sick(days, user=None, today=SUNDAY.date()):
    return [("e1", today - timedelta(days=d), "דנה", "לוי", "7", user) for d in days]


@pytest.mark.parametrize("days,alerts", [
    (range(5), 1),            # the fifth day in a row
    (range(4), 0),
    ([0, 1, 2, 4, 5, 6], 0),  # a gap starts the count again
])
def test_long_sick_leave_needs_five_days_in_a_row(world, days, alerts):
    world.sick = _sick(days)
    assert reminders._sick_leave(SUNDAY.date()) == alerts
    if alerts:
        assert "23/12/2026" in world.sent[0][1]["body"]
        assert world.sent[0][1]["preference"] == "notif_sick_leave"


def test_sick_leave_is_not_repeated_or_sent_to_the_sick_commander(world):
    world.sick = _sick(range(6), user="c1")
    assert reminders._sick_leave(SUNDAY.date()) == 0
    world.sick, world.told = _sick(range(6)), True
    assert reminders._sick_leave(SUNDAY.date()) == 0


@pytest.mark.parametrize("hour", [6, 20, 23])
def test_nothing_runs_in_quiet_hours(monkeypatch, hour):
    monkeypatch.setattr(reminders, "get_db_connection", lambda: pytest.fail("must not open a connection"))
    assert reminders.run_due_jobs(SUNDAY.replace(hour=hour)) == {"morning_report": 0, "sick_leave": 0}


def test_polling_runs_the_jobs_at_most_every_ten_minutes_and_hides_errors(monkeypatch):
    clock = [10_000.0]
    jobs = MagicMock(side_effect=RuntimeError("down"))
    monkeypatch.setattr(reminders.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(reminders, "_last_check", 0.0)
    monkeypatch.setattr(reminders, "run_due_jobs", jobs)
    reminders.run_if_due()
    reminders.run_if_due()
    assert jobs.call_count == 1
    clock[0] += reminders.CHECK_EVERY_SECONDS
    reminders.run_if_due()
    assert jobs.call_count == 2


# ── POST /api/notifications/jobs/run ──────────────────────────────────────────

@pytest.fixture
def jobs(monkeypatch):
    run = MagicMock(return_value={"morning_report": 1, "sick_leave": 0})
    monkeypatch.setattr("app.modules.notifications.routes.run_due_jobs", run)
    return run


@pytest.mark.parametrize("configured,headers", [
    (None, {}), (None, {"X-Jobs-Token": ""}), ("", {"X-Jobs-Token": ""}),
    (TOKEN, {}), (TOKEN, {"X-Jobs-Token": "wrong"}), (TOKEN, {"Authorization": f"Bearer {TOKEN}"}),
])
def test_jobs_endpoint_is_closed_without_the_right_token(client, jobs, monkeypatch, configured, headers):
    monkeypatch.delenv("JOBS_TOKEN", raising=False)
    if configured is not None:
        monkeypatch.setenv("JOBS_TOKEN", configured)
    assert client.post("/api/notifications/jobs/run", headers=headers).status_code == 404
    jobs.assert_not_called()


def test_jobs_endpoint_needs_only_its_token(client, jobs, monkeypatch):
    monkeypatch.setenv("JOBS_TOKEN", TOKEN)
    response = client.post("/api/notifications/jobs/run", headers={"X-Jobs-Token": TOKEN})
    assert response.status_code == 200
    assert response.get_json() == {"success": True, "morning_report": 1, "sick_leave": 0}


def test_jobs_token_is_never_written_in_the_deploy_config():
    """It is a secret: the Cloud Run file may only refer to Secret Manager."""
    from pathlib import Path

    for config in (Path(__file__).resolve().parents[2] / "backend/deploy").glob("*.yaml"):
        after = config.read_text(encoding="utf-8").split("- name: JOBS_TOKEN")[1:]
        for text in after:
            assert re.match(r"\s*#?\s*valueFrom:", text), config
