import logging
import os
import threading
import psycopg2
from psycopg2 import pool
from contextlib import contextmanager
from typing import Generator, Optional
from app.config import get_settings

logger = logging.getLogger("nexus.database")


class _ReusingConnectionPool(pool.ThreadedConnectionPool):
    """Opens `minconn` connections up front but keeps every returned connection for reuse.

    psycopg2 closes any connection returned while `minconn` are already idle, so with a small
    minimum nearly every request opened a new database connection while holding the pool lock.
    Under load the requests queued behind those connects (11 req/s instead of ~190 locally).
    """

    def __init__(self, minconn, maxconn, *args, **kwargs):
        super().__init__(minconn, maxconn, *args, **kwargs)
        self.minconn = maxconn  # psycopg2 keeps a returned connection while fewer than this are idle


class DatabaseConnectionManager:
    """Manages thread-safe PostgreSQL connection pooling."""
    
    _pool: Optional[pool.ThreadedConnectionPool] = None
    # psycopg2 raises PoolError at once when every connection is leased. The semaphore makes a
    # request wait for a free connection instead, up to DB_POOL_TIMEOUT seconds.
    _slots: Optional[threading.BoundedSemaphore] = None
    _wait_seconds: float = float(os.getenv("DB_POOL_TIMEOUT", "10"))

    @classmethod
    def initialize(cls) -> None:
        """Initializes the thread-safe connection pool."""
        if cls._pool is not None:
            logger.warning("Database connection pool is already initialized.")
            return

        settings = get_settings()
        try:
            logger.info(
                f"Initializing DB pool on {settings.DB_HOST}:{settings.DB_PORT} "
                f"with min={settings.DB_MIN_CONNECTIONS}, max={settings.DB_MAX_CONNECTIONS}"
            )
            cls._pool = _ReusingConnectionPool(
                minconn=settings.DB_MIN_CONNECTIONS,
                maxconn=settings.DB_MAX_CONNECTIONS,
                dsn=settings.database_url
            )
            cls._slots = threading.BoundedSemaphore(settings.DB_MAX_CONNECTIONS)
        except psycopg2.DatabaseError as e:
            logger.error(f"Failed to initialize database connection pool: {e}", exc_info=True)
            raise

    @classmethod
    def get_connection(cls):
        """Retrieves a connection from the pool."""
        if cls._pool is None:
            cls.initialize()
        if cls._pool is None:
            raise psycopg2.DatabaseError("Connection pool is not initialized.")
        slots = cls._slots
        if slots is not None and not slots.acquire(timeout=cls._wait_seconds):
            raise pool.PoolError(f"no free database connection within {cls._wait_seconds:g}s")
        try:
            conn = cls._pool.getconn()
            # A connection the server or the network closed while idle is replaced, not handed out.
            if conn.closed:
                cls._pool.putconn(conn, close=True)
                conn = cls._pool.getconn()
            return conn
        except Exception:
            if slots is not None:
                slots.release()
            raise

    @classmethod
    def release_connection(cls, conn) -> None:
        """Returns a connection back to the pool."""
        if cls._pool is not None and conn is not None:
            try:
                cls._pool.putconn(conn, close=bool(conn.closed))
            finally:
                if cls._slots is not None:
                    cls._slots.release()

    @classmethod
    def close_all(cls) -> None:
        """Closes all connections in the pool (shutdown hook)."""
        if cls._pool is not None:
            logger.info("Closing database connection pool.")
            cls._pool.closeall()
            cls._pool = None
            cls._slots = None

    @classmethod
    def check_health(cls) -> bool:
        """Checks connection health by running a simple query."""
        conn = None
        try:
            conn = cls.get_connection()
            with conn.cursor() as cursor:
                cursor.execute("SELECT 1;")
                cursor.fetchone()
            return True
        except Exception as e:
            logger.error(f"Database health check failed: {e}")
            return False
        finally:
            if conn is not None:
                cls.release_connection(conn)


@contextmanager
def get_db_connection() -> Generator[psycopg2.extensions.connection, None, None]:
    """Context manager to lease and release database connections from the pool."""
    import flask
    connection = None
    try:
        connection = DatabaseConnectionManager.get_connection()
        
        # Automatically inject RLS tenant scope if Flask request context has resolved one
        if flask.has_request_context() and hasattr(flask.g, "current_tenant_id") and flask.g.current_tenant_id:
            with connection.cursor() as cur:
                # Executes within the connection transaction block
                cur.execute("SET LOCAL app.current_tenant_id = %s;", (flask.g.current_tenant_id,))
                
        yield connection
    except Exception as e:
        logger.error(f"Database transaction error: {e}", exc_info=True)
        if connection is not None:
            connection.rollback()
        raise
    finally:
        if connection is not None:
            DatabaseConnectionManager.release_connection(connection)

