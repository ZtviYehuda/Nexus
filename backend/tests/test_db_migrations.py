"""Pending migrations are applied on startup (DB_AUTO_INIT).

The database tests need a PostgreSQL server: set TEST_DATABASE_URL to one whose user may create
databases. Each test creates its own database there and drops it; the one in the URL is not touched.
"""
import os
import re
import threading
import uuid
from pathlib import Path

import psycopg2
import pytest
from psycopg2 import errors
from psycopg2.extensions import make_dsn

from app.database import bootstrap, migrations

ROOT = Path(__file__).resolve().parents[2]
FILES = sorted(p.name for p in (ROOT / "database" / "migrations").glob("*.sql"))
SERVER = os.getenv("TEST_DATABASE_URL")
needs_db = pytest.mark.skipif(not SERVER, reason="TEST_DATABASE_URL is not set")


def test_migrations_are_found():
    assert migrations.migrations_dir() is not None
    assert FILES[0] == "001_login_history_nullable_user.sql"


def test_missing_migrations_fail_the_start(tmp_path):
    with pytest.raises(RuntimeError, match="No database migrations"):
        migrations.apply_pending_migrations(None, tmp_path)


@pytest.mark.parametrize("name", FILES)
def test_migration_can_run_inside_the_runner_transaction(name):
    sql = (ROOT / "database" / "migrations" / name).read_text(encoding="utf-8")
    sql = re.sub(r"--.*", "", sql)
    assert not re.search(r"^\s*(BEGIN|COMMIT|ROLLBACK)\s*;|\bCONCURRENTLY\b", sql, re.I | re.M)


@pytest.fixture
def connect():
    """Opens connections to a new, empty database."""
    name = f"nexus_migrations_test_{uuid.uuid4().hex[:12]}"
    admin = psycopg2.connect(SERVER)
    admin.autocommit = True
    admin.cursor().execute(f"CREATE DATABASE {name};")
    opened = []

    def _connect():
        opened.append(psycopg2.connect(make_dsn(SERVER, dbname=name)))
        return opened[-1]

    yield _connect
    for conn in opened:
        conn.close()
    admin.cursor().execute(f"DROP DATABASE {name};")
    admin.close()


@pytest.fixture
def existing(connect):
    """A database at the current schema with no migration records, as every installation has today."""
    conn = connect()
    assert bootstrap.init_schema_if_empty(conn) is True
    return conn


def _rows(conn, sql):
    with conn.cursor() as cur:
        cur.execute(sql)
        rows = cur.fetchall()
    conn.rollback()
    return rows


def _run(conn, sql):
    with conn.cursor() as cur:
        cur.execute(sql)
    conn.commit()


RECORDS = "SELECT filename, applied_at, xmin::text FROM core.schema_migrations ORDER BY filename;"


@needs_db
def test_second_start_changes_nothing(existing):
    assert migrations.apply_pending_migrations(existing) == FILES
    records = _rows(existing, RECORDS)
    assert [r[0] for r in records] == FILES
    assert migrations.apply_pending_migrations(existing) == []
    assert _rows(existing, RECORDS) == records


@needs_db
def test_partly_migrated_database_is_completed_and_keeps_its_data(existing):
    # 003 was run by hand and is in use; 001, 002 and 004 never ran.
    _run(existing, """
        DROP TABLE support.employee_deletion_requests;
        ALTER TABLE audit.audit_logs ALTER COLUMN action TYPE VARCHAR(20);
        ALTER TABLE security.user_login_history ALTER COLUMN user_id SET NOT NULL;
        INSERT INTO core.chat_messages (sender_id, recipient_id, description) VALUES ('a', 'b', 'hello');
    """)
    users = _rows(existing, "SELECT * FROM security.users ORDER BY id;")
    assert migrations.apply_pending_migrations(existing) == FILES
    assert _rows(existing, "SELECT description FROM core.chat_messages;") == [("hello",)]
    assert _rows(existing, "SELECT * FROM security.users ORDER BY id;") == users
    assert _rows(existing, "SELECT to_regclass('support.employee_deletion_requests') IS NOT NULL;") == [(True,)]
    assert _rows(existing, """
        SELECT is_nullable FROM information_schema.columns
        WHERE table_schema = 'security' AND table_name = 'user_login_history' AND column_name = 'user_id';
    """) == [("YES",)]


@needs_db
def test_parallel_workers_apply_each_migration_once(existing, connect, tmp_path):
    # Not safe to run twice on purpose: a second run would fail or add a row.
    (tmp_path / "001_a.sql").write_text("CREATE TABLE core.t (id int); SELECT pg_sleep(0.3);", encoding="utf-8")
    (tmp_path / "002_b.sql").write_text("INSERT INTO core.t VALUES (1); SELECT pg_sleep(0.1);", encoding="utf-8")
    results, failures = [], []

    def worker(conn):
        try:
            results.extend(migrations.apply_pending_migrations(conn, tmp_path))
        except Exception as e:
            failures.append(e)

    threads = [threading.Thread(target=worker, args=(connect(),)) for _ in range(5)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert failures == []
    assert sorted(results) == ["001_a.sql", "002_b.sql"]
    assert _rows(existing, "SELECT id FROM core.t;") == [(1,)]


@needs_db
def test_failed_migration_is_rolled_back_and_later_ones_wait(existing, tmp_path):
    (tmp_path / "001_a.sql").write_text("CREATE TABLE core.a (id int);", encoding="utf-8")
    (tmp_path / "002_b.sql").write_text("CREATE TABLE core.b (id int); SELECT 1/0;", encoding="utf-8")
    (tmp_path / "003_c.sql").write_text("CREATE TABLE core.c (id int);", encoding="utf-8")
    with pytest.raises(errors.DivisionByZero):
        migrations.apply_pending_migrations(existing, tmp_path)
    assert [r[0] for r in _rows(existing, RECORDS)] == ["001_a.sql"]
    assert _rows(existing, "SELECT to_regclass('core.b'), to_regclass('core.c');") == [(None, None)]

    # Fixed in the next release: continues where it stopped.
    (tmp_path / "002_b.sql").write_text("CREATE TABLE core.b (id int);", encoding="utf-8")
    assert migrations.apply_pending_migrations(existing, tmp_path) == ["002_b.sql", "003_c.sql"]


@needs_db
def test_migration_merged_late_still_runs(existing, tmp_path):
    (tmp_path / "006_later.sql").write_text("CREATE TABLE core.six (id int);", encoding="utf-8")
    assert migrations.apply_pending_migrations(existing, tmp_path) == ["006_later.sql"]
    (tmp_path / "005_earlier.sql").write_text("CREATE TABLE core.five (id int);", encoding="utf-8")
    assert migrations.apply_pending_migrations(existing, tmp_path) == ["005_earlier.sql"]


@needs_db
def test_busy_table_is_retried(existing, connect, tmp_path, monkeypatch):
    monkeypatch.setattr(migrations, "LOCK_TIMEOUT", "50ms")
    busy = connect()
    with busy.cursor() as cur:
        cur.execute("SELECT 1 FROM core.tenants;")  # holds a lock until the transaction ends
    monkeypatch.setattr(migrations.time, "sleep", lambda _: busy.rollback())
    (tmp_path / "001_a.sql").write_text("ALTER TABLE core.tenants ADD COLUMN extra TEXT;", encoding="utf-8")
    assert migrations.apply_pending_migrations(existing, tmp_path) == ["001_a.sql"]
