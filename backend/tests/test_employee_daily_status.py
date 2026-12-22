"""The employees list carries each employee's attendance status on the requested day."""
from datetime import date, datetime
from unittest.mock import MagicMock, patch

from app.modules.workforce import routes


def test_adds_the_status_of_the_day_and_leaves_missing_reports_empty():
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value.fetchall.return_value = [
        ("e1", "s-sick", "SICK", "מחלה", "ABSENCE", "#EF4444", None, datetime(2026, 12, 21, 7, 45)),
        ("e2", "s-office", "AVAILABLE", "משרד", "PRESENT", "#10B981", "", datetime(2026, 12, 20, 18, 0)),
    ]
    db = MagicMock()
    db.return_value.__enter__.return_value = conn
    employees = [{"id": "e1"}, {"id": "e2"}, {"id": "e3"}]
    with patch.object(routes, "get_db_connection", db):
        routes._add_daily_status(employees, date(2026, 12, 21))
    assert [(e["status_name"], e["status_is_presence"]) for e in employees] == [("מחלה", False), ("משרד", True), (None, None)]
    assert employees[0]["status_id"] == "s-sick" and employees[0]["status_color"] == "#EF4444"
    assert [e["status_date"] for e in employees] == ["2026-12-21", "2026-12-21", None]
    assert [e["last_status_update"] for e in employees] == ["2026-12-21T07:45:00", "2026-12-20T18:00:00", None]


def test_missing_report_is_its_own_group_not_office():
    assert routes._daily_status_name(None, "", "ACTIVE") == "לא דווח"
    assert routes._daily_status_name({"code": "AVAILABLE", "name": "משרד"}, "", "ACTIVE") == "משרד"
