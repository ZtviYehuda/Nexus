"""Deployment configuration: database URL building and scheduler wiring."""
from unittest.mock import MagicMock, patch

import psycopg2.extensions

from app.config.settings import Settings


def _settings(monkeypatch, **env):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    s = Settings()
    for key, value in env.items():
        setattr(s, key, value)
    return s


def test_generated_password_is_percent_encoded(monkeypatch):
    # openssl rand -base64 output can contain '/', '+' and '='
    password = "ab/c+d=e@f:g?h#"
    s = _settings(monkeypatch, DB_USER="unit_app", DB_PASSWORD=password,
                  DB_HOST="172.27.14.5", DB_PORT=5432, DB_NAME="unit_db", DB_SSLMODE="")
    url = s.database_url
    assert url == "postgresql://unit_app:ab%2Fc%2Bd%3De%40f%3Ag%3Fh%23@172.27.14.5:5432/unit_db"
    # libpq must read back exactly the original password and host
    parsed = psycopg2.extensions.parse_dsn(url)
    assert parsed["password"] == password
    assert parsed["host"] == "172.27.14.5"
    assert parsed["dbname"] == "unit_db"


def test_sslmode_is_added_when_set(monkeypatch):
    s = _settings(monkeypatch, DB_USER="u", DB_PASSWORD="p", DB_HOST="10.0.0.2",
                  DB_PORT=5432, DB_NAME="d", DB_SSLMODE="require")
    assert s.database_url.endswith("/d?sslmode=require")
    assert psycopg2.extensions.parse_dsn(s.database_url)["sslmode"] == "require"


def test_no_query_string_without_sslmode(monkeypatch):
    s = _settings(monkeypatch, DB_USER="u", DB_PASSWORD="p", DB_HOST="localhost",
                  DB_PORT=5432, DB_NAME="d", DB_SSLMODE="")
    assert "?" not in s.database_url


def test_explicit_database_url_wins(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgresql://x:y@h/z")
    assert Settings().database_url == "postgresql://x:y@h/z"


def test_scheduler_reads_settings_from_database():
    """_get_setting_value used get_db_connection without importing it, and the
    NameError was swallowed, so database settings were silently ignored."""
    from app.modules.analytics import scheduler

    cur = MagicMock()
    cur.fetchone.return_value = ("17",)
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    with patch.object(scheduler, "get_db_connection") as get_conn:
        get_conn.return_value.__enter__.return_value = conn
        engine = scheduler.SchedulerEngine.__new__(scheduler.SchedulerEngine)
        assert engine._get_setting_value("scheduler_snapshot_interval", "60") == "17"


def test_cloud_run_configs_have_the_image_placeholder_once():
    """deploy-cloud-run (ci-templates@2) fails unless exactly one line holds __IMAGE__."""
    from pathlib import Path

    root = Path(__file__).resolve().parents[2]
    configs = sorted(root.glob("*/deploy/*.yaml"))
    assert configs
    for config in configs:
        lines = [l for l in config.read_text(encoding="utf-8").splitlines() if "__IMAGE__" in l]
        assert len(lines) == 1, f"{config}: {len(lines)} lines with __IMAGE__"
        assert lines[0].strip() == "image: __IMAGE__", config
