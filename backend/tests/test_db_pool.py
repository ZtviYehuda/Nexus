"""A busy pool makes a request wait for a free connection; a dropped connection is never handed out."""
import threading
import time
from unittest.mock import MagicMock

import pytest
from psycopg2 import pool as pg_pool

from app.database.connection import DatabaseConnectionManager as M


class FakePool:
    def __init__(self, size):
        self.free = [MagicMock(closed=0) for _ in range(size)]
        self.closed_returned = []

    def getconn(self):
        if not self.free:
            raise pg_pool.PoolError("connection pool exhausted")
        return self.free.pop()

    def putconn(self, conn, close=False):
        if close:
            self.closed_returned.append(conn)
            self.free.append(MagicMock(closed=0))
        else:
            self.free.append(conn)


@pytest.fixture
def pool2():
    fake = FakePool(2)
    saved = (M._pool, M._slots, M._wait_seconds)
    M._pool, M._slots, M._wait_seconds = fake, threading.BoundedSemaphore(2), 2
    yield fake
    M._pool, M._slots, M._wait_seconds = saved


def test_waits_for_a_released_connection(pool2):
    a, b = M.get_connection(), M.get_connection()
    threading.Timer(0.3, M.release_connection, args=(a,)).start()
    t0 = time.perf_counter()
    c = M.get_connection()
    assert c is a and 0.2 < time.perf_counter() - t0 < 2
    M.release_connection(b)
    M.release_connection(c)


def test_times_out_when_nothing_is_released(pool2):
    M._wait_seconds = 0.2
    held = [M.get_connection(), M.get_connection()]
    with pytest.raises(pg_pool.PoolError):
        M.get_connection()
    for conn in held:
        M.release_connection(conn)
    M.release_connection(M.get_connection())  # every slot came back


def test_closed_connection_is_replaced(pool2):
    pool2.free[-1].closed = 1
    dead = pool2.free[-1]
    conn = M.get_connection()
    assert conn is not dead and not conn.closed
    assert dead in pool2.closed_returned
    M.release_connection(conn)


def test_returned_connections_are_reused_not_reopened(monkeypatch):
    """With min=1 psycopg2 would close every extra connection on return and reconnect next time."""
    from psycopg2 import extensions
    from app.database.connection import _ReusingConnectionPool

    opened = []

    def fake_connect(*_args, **_kwargs):
        conn = MagicMock(closed=0)
        conn.info.transaction_status = extensions.TRANSACTION_STATUS_IDLE
        opened.append(conn)
        return conn

    monkeypatch.setattr(pg_pool.psycopg2, "connect", fake_connect)
    p = _ReusingConnectionPool(1, 5, dsn="x")
    assert len(opened) == 1  # only the minimum is opened up front
    for _ in range(3):
        held = [p.getconn() for _ in range(5)]
        for conn in held:
            p.putconn(conn)
    assert len(opened) == 5  # later rounds reuse the same five connections
    assert not any(conn.close.called for conn in opened)
