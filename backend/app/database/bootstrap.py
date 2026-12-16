"""
Loads the database schema into an empty database, once.

Enabled with DB_AUTO_INIT=true (set on GCP, where Cloud SQL is reachable only from
inside the VPC, so the schema cannot be loaded from a workstation). On every start:

  * take a Postgres advisory lock, so parallel workers / instances wait for each other;
  * if security.users already exists, do nothing (the database is initialized);
  * otherwise run the schema file in one transaction: it applies fully or not at all.

The schema file is docker/postgres.init.sql (the same file docker-compose loads),
copied into the image as /app/schema/init.sql. Override with DB_SCHEMA_FILE.
"""
import logging
import os
from pathlib import Path
from typing import Optional

logger = logging.getLogger("matzevet.database.bootstrap")

# Arbitrary constant shared by every instance of this app.
SCHEMA_LOCK_ID = 7_316_001
MARKER_TABLE = "security.users"

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_CANDIDATES = (
    _BACKEND_DIR / "schema" / "init.sql",                      # inside the image
    _BACKEND_DIR.parent / "docker" / "postgres.init.sql",      # repository checkout
)


def auto_init_enabled() -> bool:
    return os.getenv("DB_AUTO_INIT", "false").strip().lower() in ("1", "true", "yes")


def schema_file() -> Optional[Path]:
    override = os.getenv("DB_SCHEMA_FILE")
    if override:
        return Path(override)
    for candidate in _CANDIDATES:
        if candidate.is_file():
            return candidate
    return None


def init_schema_if_empty(conn) -> bool:
    """Returns True if the schema was loaded now, False if it was already there.

    `conn` is a psycopg2 connection that the caller owns (and closes / returns).
    Raises if the database is empty and the schema cannot be loaded.
    """
    previous_autocommit = conn.autocommit
    conn.autocommit = False
    try:
        with conn.cursor() as cur:
            # Transaction-scoped: released on commit/rollback, even if this worker dies.
            cur.execute("SELECT pg_advisory_xact_lock(%s);", (SCHEMA_LOCK_ID,))
            cur.execute("SELECT to_regclass(%s) IS NOT NULL;", (MARKER_TABLE,))
            if cur.fetchone()[0]:
                conn.rollback()
                logger.info("Database schema present (%s exists); nothing to load.", MARKER_TABLE)
                return False

            path = schema_file()
            if path is None or not path.is_file():
                raise RuntimeError(f"Database is empty and no schema file was found (DB_SCHEMA_FILE={path}).")

            logger.warning("Database is empty: loading schema from %s", path)
            cur.execute(path.read_text(encoding="utf-8"))
        conn.commit()
        logger.warning("Database schema loaded.")
        return True
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.autocommit = previous_autocommit
