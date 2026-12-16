"""Schema auto-load into an empty database (DB_AUTO_INIT)."""
from unittest.mock import MagicMock

import pytest

from app.database import bootstrap


def _conn(table_exists: bool):
    cur = MagicMock()
    cur.fetchone.return_value = (table_exists,)
    conn = MagicMock()
    conn.autocommit = True
    conn.cursor.return_value.__enter__.return_value = cur
    return conn, cur


def _sql(cur):
    return [c.args[0] for c in cur.execute.call_args_list]


def test_existing_schema_is_left_alone(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_SCHEMA_FILE", str(tmp_path / "init.sql"))
    conn, cur = _conn(table_exists=True)
    assert bootstrap.init_schema_if_empty(conn) is False
    sql = _sql(cur)
    assert "pg_advisory_xact_lock" in sql[0]
    assert len(sql) == 2  # lock + existence check, no schema
    conn.commit.assert_not_called()
    assert conn.autocommit is True  # restored


def test_empty_database_gets_schema_in_one_transaction(tmp_path, monkeypatch):
    schema = tmp_path / "init.sql"
    schema.write_text("CREATE SCHEMA security; CREATE TABLE security.users (id int);", encoding="utf-8")
    monkeypatch.setenv("DB_SCHEMA_FILE", str(schema))
    conn, cur = _conn(table_exists=False)
    assert bootstrap.init_schema_if_empty(conn) is True
    sql = _sql(cur)
    assert "pg_advisory_xact_lock" in sql[0]
    assert sql[-1] == schema.read_text(encoding="utf-8")
    conn.commit.assert_called_once()


def test_failed_load_rolls_back_and_raises(tmp_path, monkeypatch):
    schema = tmp_path / "init.sql"
    schema.write_text("broken", encoding="utf-8")
    monkeypatch.setenv("DB_SCHEMA_FILE", str(schema))
    conn, cur = _conn(table_exists=False)
    cur.execute.side_effect = [None, None, RuntimeError("syntax error")]
    with pytest.raises(RuntimeError):
        bootstrap.init_schema_if_empty(conn)
    conn.rollback.assert_called()
    conn.commit.assert_not_called()


def test_missing_schema_file_on_empty_database_raises(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_SCHEMA_FILE", str(tmp_path / "nope.sql"))
    conn, _ = _conn(table_exists=False)
    with pytest.raises(RuntimeError, match="no schema file"):
        bootstrap.init_schema_if_empty(conn)


def test_default_schema_file_is_the_compose_init(monkeypatch):
    monkeypatch.delenv("DB_SCHEMA_FILE", raising=False)
    path = bootstrap.schema_file()
    assert path is not None and path.name in ("init.sql", "postgres.init.sql")
    text = path.read_text(encoding="utf-8")
    # The seed ids must be valid UUIDs (they were not: 'user-uuid-123', 's0000000-...').
    for bad in ("user-uuid-123", "role-uuid-123", "'s0000000-", "'t0000000-"):
        assert bad not in text


@pytest.mark.parametrize("value,expected", [("true", True), ("1", True), ("false", False), ("", False)])
def test_auto_init_flag(monkeypatch, value, expected):
    monkeypatch.setenv("DB_AUTO_INIT", value)
    assert bootstrap.auto_init_enabled() is expected
