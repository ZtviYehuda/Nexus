"""The attendance trend must show reported data only, never an estimate."""
from contextlib import contextmanager
from datetime import date, timedelta
from unittest.mock import MagicMock, patch

import pytest

ROUTES = "app.modules.workforce.routes"
TODAY = date.today()


@pytest.fixture
def trend(app):
    """Calls the endpoint's function with mocked rows: (employees, schedules, statuses)."""
    from app.modules.workforce import routes

    def run(schedules, employee_status="AVAILABLE", employees=2):
        cur = MagicMock()
        cur.fetchall.side_effect = [
            [(f"e{i}", "1001", employee_status, None, None, None, None) for i in range(employees)],
            schedules,
            [("s-office", "OFFICE", "PRESENT"), ("s-vac", "VACATION", "VACATION"), ("s-event", "CUSTOM", "EVENT")],
        ]
        conn = MagicMock()
        conn.cursor.return_value.__enter__.return_value = cur

        @contextmanager
        def fake_connection():
            yield conn

        scope = {"allowed_dept_ids": None, "allowed_sect_ids": None, "allowed_team_ids": None}
        view = routes.get_attendance_stats_trend
        while hasattr(view, "__wrapped__"):
            view = view.__wrapped__
        with app.test_request_context("/?days=3"), \
             patch(f"{ROUTES}.get_jwt_identity", return_value="u1"), \
             patch(f"{ROUTES}.get_jwt", return_value={}), \
             patch(f"{ROUTES}.get_user_effective_scope", return_value=scope), \
             patch(f"{ROUTES}.get_org_hierarchy_map", return_value={"1001": {"dept_id": "1", "sect_id": "101", "team_id": "1001"}}), \
             patch(f"{ROUTES}.get_db_connection", fake_connection):
            response, status = view()
            assert status == 200
            return response.get_json()

    return run


def test_days_without_reports_are_empty_not_estimated(trend):
    days = trend([])
    assert [d["percentage"] for d in days[:2]] == [None, None]
    assert days[0]["total_count"] == 0


def test_today_counts_missing_reports_as_not_present(trend):
    today = trend([], employees=1)[-1]
    assert (today["present_count"], today["total_count"], today["percentage"]) == (0, 1, 0.0)


def test_today_counts_everyone_when_only_some_reported(trend):
    today = trend([(TODAY, "e0", "s-vac")])[-1]
    assert (today["present_count"], today["total_count"], today["percentage"]) == (0, 2, 0.0)


def test_past_day_uses_reported_rows_and_categories(trend):
    day = TODAY - timedelta(days=1)
    result = trend([(day, "e0", "s-event"), (day, "e1", "s-vac")])[1]
    assert (result["present_count"], result["percentage"]) == (1, 50.0)
