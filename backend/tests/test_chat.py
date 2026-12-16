"""Internal chat rules and the deployment files it depends on."""
import sys
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from app.modules.notifications import chat_service
from app.modules.notifications.chat_service import ChatError, SUPPORT_USER_ID, load_people

ROOT = Path(__file__).resolve().parents[2]


class FakeCursor:
    """Answers the three lookups of load_people in order: admin, employees, users."""

    def __init__(self, admin=None, employees=(), users=()):
        self.admin, self.results = admin, [list(employees), list(users)]

    def execute(self, *args):
        pass

    def fetchone(self):
        return self.admin

    def fetchall(self):
        return self.results.pop(0)


def employee(number, user_id=None, username=None, active=True):
    return ("emp-1", number, "דנה", "לוי", "אנליסט", "סמל", "חוליית סייבר", active, user_id, username, bool(user_id))


def test_all_ids_of_an_employee_lead_to_one_person():
    people = load_people(FakeCursor(employees=[employee("7001", "user-1", "7001")]), ["user-1"])
    assert people["user-1"] is people["emp-1"] is people["7001"]
    assert people["7001"]["name"] == "דנה לוי"
    assert people["7001"]["subtitle"] == "אנליסט · חוליית סייבר"
    assert people["7001"]["has_account"] is True


def test_support_is_found_by_the_real_admin_id():
    people = load_people(FakeCursor(admin=("real-admin-id",)), ["real-admin-id"])
    assert people["real-admin-id"]["is_support"] is True
    assert people["admin"]["name"] == "צוות תמיכה"
    assert people["admin"]["id"] == SUPPORT_USER_ID


def test_employee_number_cannot_open_the_support_inbox():
    people = load_people(FakeCursor(employees=[employee("1", "user-1", "1")]), ["user-1"])
    assert "1" not in people["user-1"]["aliases"]


def test_former_employee_cannot_receive_messages():
    people = load_people(FakeCursor(employees=[employee("7001", active=False)]), ["emp-1"])
    assert people["emp-1"]["is_active"] is False


@pytest.mark.parametrize("title,generic", [
    ("", True), (None, True), ("הודעה חדשה בצ'אט", True), ("הודעה מ דנה לוי", True),
    ("הודעה קבוצתית", False), ("בקשתך אושרה: שחזור ארכיון", False),
])
def test_only_real_titles_are_shown(title, generic):
    assert chat_service.is_generic_title(title) is generic


@pytest.mark.parametrize("text,recipients", [("   ", ["x"]), ("א" * 4001, ["x"]), ("שלום", []), ("שלום", [None, " "])])
def test_invalid_messages_never_reach_the_database(monkeypatch, text, recipients):
    monkeypatch.setattr(chat_service, "get_db_connection", lambda: pytest.fail("must not open a connection"))
    with pytest.raises(ChatError):
        chat_service.send_message("user-1", "tenant", recipients, text)


def test_failed_push_does_not_fail_the_message(monkeypatch):
    push = MagicMock(side_effect=RuntimeError("push service is down"))
    monkeypatch.setattr(chat_service, "send_push_to_user", push)
    person = {"id": "a", "aliases": {"a"}, "has_account": True}
    chat_service._notify_devices([person, {**person, "has_account": False}], title="t", body="b")
    assert push.call_count == 1


def test_errors_are_reported_and_not_shown_as_an_empty_chat(monkeypatch):
    from flask import Flask
    from flask_jwt_extended import JWTManager, create_access_token
    from app.modules.notifications.routes import notifications_bp

    @contextmanager
    def broken():
        raise RuntimeError("database is down")
        yield

    monkeypatch.setattr(chat_service, "get_db_connection", broken)
    app = Flask(__name__)
    app.config["JWT_SECRET_KEY"] = "test-secret-key-that-is-long-enough-123"
    JWTManager(app)
    app.register_blueprint(notifications_bp, url_prefix="/api")
    with app.app_context():
        headers = {"Authorization": f"Bearer {create_access_token('user-1')}"}
    client = app.test_client()
    for url in ("/api/notifications/messages", "/api/notifications/messages/conversation/x"):
        response = client.get(url, headers=headers)
        assert response.status_code == 500
        assert "database is down" not in response.get_data(as_text=True)
    assert client.get("/api/notifications/messages").status_code == 401


# ── Deployment ─────────────────────────────────────────────────────────────────

def test_database_url_survives_generated_passwords(monkeypatch):
    from psycopg2.extensions import parse_dsn
    from app.config.settings import Settings

    monkeypatch.delenv("DATABASE_URL", raising=False)
    settings = Settings()
    settings.DB_PASSWORD = "a/b+c@d"
    settings.DB_HOST = "/cloudsql/project:me-west1:instance"
    dsn = parse_dsn(settings.database_url)
    assert dsn["password"] == "a/b+c@d"
    assert dsn["host"] == "/cloudsql/project:me-west1:instance"


def test_init_script_matches_the_schema_files():
    sys.path.insert(0, str(ROOT / "database"))
    try:
        import build_init
    finally:
        sys.path.pop(0)
    current = (ROOT / "docker" / "postgres.init.sql").read_text(encoding="utf-8")
    assert current == build_init.build(), "Run: python database/build_init.py"


def test_chat_tables_are_part_of_the_schema():
    schema = (ROOT / "database" / "schema" / "02_tables.sql").read_text(encoding="utf-8")
    for table in ("core.chat_messages", "core.chat_presence", "support.alert_reads", "core.push_subscriptions"):
        assert f"CREATE TABLE IF NOT EXISTS {table}" in schema


def test_site_forwards_the_api():
    assert "location ^~ /api/" in (ROOT / "docker" / "nginx.conf").read_text(encoding="utf-8")
    assert "BACKEND_URL=" in (ROOT / "docker" / "frontend.Dockerfile").read_text(encoding="utf-8")
