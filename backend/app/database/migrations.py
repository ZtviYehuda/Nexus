"""
Applies database/migrations/*.sql to an existing database, in file-name order.

Runs on every start when DB_AUTO_INIT=true, right after bootstrap.init_schema_if_empty.
Each file that ran is recorded in core.schema_migrations and never runs again.

  * One transaction per file, holding the same advisory lock as the schema load: parallel
    workers / instances take turns, and a file and its record are saved together or not at all.
  * Databases created before this existed have no records, although their schema may already
    include some of the changes (run by hand, or part of the schema file). There is no reliable
    way to tell, so every unrecorded file runs. That is why a migration MUST be safe to run
    again (IF NOT EXISTS, ON CONFLICT DO NOTHING, ...).
  * A file is pending when it has no record, whatever its number. One that is merged after a
    higher number still runs.

Migration files must not contain BEGIN / COMMIT, or statements that cannot run in a
transaction (CREATE INDEX CONCURRENTLY).
"""
import logging
import time
from pathlib import Path
from typing import List, Optional

from psycopg2 import errors

from app.database.bootstrap import SCHEMA_LOCK_ID

logger = logging.getLogger("matzevet.database.migrations")

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_CANDIDATES = (
    _BACKEND_DIR / "schema" / "migrations",              # inside the image
    _BACKEND_DIR.parent / "database" / "migrations",     # repository checkout
)

# The previous revision keeps serving while a new one starts. Give up on a busy table instead of
# making every request to it queue behind the migration, then try again.
LOCK_TIMEOUT = "10s"
ATTEMPTS = 4
RETRY_SECONDS = 2
_TRANSIENT = (
    errors.LockNotAvailable,
    errors.DeadlockDetected,
    # Another process created the same table at the same moment (some modules do on import);
    # IF NOT EXISTS does not protect against that.
    errors.UniqueViolation,
    errors.DuplicateTable,
)


def migrations_dir() -> Optional[Path]:
    return next((path for path in _CANDIDATES if path.is_dir()), None)


def apply_pending_migrations(conn, directory: Optional[Path] = None) -> List[str]:
    """Returns the names of the files applied now, in order. Raises on the first that fails.

    `conn` is a psycopg2 connection that the caller owns (and closes / returns).
    """
    directory = directory or migrations_dir()
    files = sorted(directory.glob("*.sql"), key=lambda path: path.name) if directory else []
    if not files:
        raise RuntimeError(f"No database migrations were found (looked in {directory or _CANDIDATES}).")

    previous_autocommit = conn.autocommit
    conn.autocommit = False
    try:
        applied = [path.name for path in files if _apply_with_retry(conn, path)]
    finally:
        conn.autocommit = previous_autocommit
    if not applied:
        logger.info("Database migrations are up to date.")
    return applied


def _apply_with_retry(conn, path: Path) -> bool:
    for attempt in range(1, ATTEMPTS + 1):
        try:
            return _apply(conn, path)
        except _TRANSIENT as e:
            if attempt == ATTEMPTS:
                logger.error("Database migration %s failed and was rolled back: %s", path.name, e)
                raise
            logger.warning("Database migration %s will be retried: %s", path.name, e)
            time.sleep(RETRY_SECONDS)
        except Exception as e:
            logger.error("Database migration %s failed and was rolled back: %s", path.name, e)
            raise


def _apply(conn, path: Path) -> bool:
    """Runs one file and records it. False if it is already recorded."""
    try:
        with conn.cursor() as cur:
            # Transaction-scoped: released on commit/rollback, even if this worker dies.
            cur.execute("SELECT pg_advisory_xact_lock(%s);", (SCHEMA_LOCK_ID,))
            cur.execute("SELECT to_regclass('core.schema_migrations') IS NOT NULL;")
            if cur.fetchone()[0]:
                cur.execute("SELECT 1 FROM core.schema_migrations WHERE filename = %s;", (path.name,))
                if cur.fetchone():
                    conn.rollback()
                    return False
            else:
                cur.execute("""
                    CREATE TABLE core.schema_migrations (
                        filename TEXT PRIMARY KEY,
                        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                    );
                """)

            logger.warning("Applying database migration %s", path.name)
            cur.execute("SELECT set_config('lock_timeout', %s, true);", (LOCK_TIMEOUT,))
            cur.execute(path.read_text(encoding="utf-8-sig"))
            cur.execute("INSERT INTO core.schema_migrations (filename) VALUES (%s);", (path.name,))
        conn.commit()
        return True
    except Exception:
        conn.rollback()
        raise
