"""Password reset state in security.password_reset_codes, used like a dictionary."""
import hashlib
import json
from datetime import datetime

from app.database.connection import get_db_connection


def hash_code(code: str) -> str:
    return hashlib.sha256((code or "").strip().encode()).hexdigest()


def _load(state: dict) -> dict:
    state = dict(state)
    state["expires_at"] = datetime.fromisoformat(state["expires_at"])
    state["requests"] = [datetime.fromisoformat(t) for t in state["requests"]]
    return state


class ResetCodeStore:
    def get(self, user_id: str, default=None):
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT state FROM security.password_reset_codes WHERE user_id = %s;", (user_id,))
                row = cur.fetchone()
        return _load(row[0]) if row else default

    def take_attempt(self, user_id: str, limit: int):
        """Counts one guess and returns the state, or None when no code or no guess is left.

        One statement, before the code is compared: guesses sent at the same moment to several
        instances are counted one by one and cannot get past the limit.
        """
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    UPDATE security.password_reset_codes
                    SET state = jsonb_set(state, '{attempts}', to_jsonb((state ->> 'attempts')::int + 1)),
                        updated_at = NOW()
                    WHERE user_id = %s AND (state ->> 'attempts')::int < %s
                    RETURNING state;
                """, (user_id, limit))
                row = cur.fetchone()
            conn.commit()
        return _load(row[0]) if row else None

    def return_attempt(self, user_id: str) -> None:
        """A right code does not use up a guess: it is checked again when the password is set."""
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    UPDATE security.password_reset_codes
                    SET state = jsonb_set(state, '{attempts}',
                                          to_jsonb(GREATEST((state ->> 'attempts')::int - 1, 0)))
                    WHERE user_id = %s;
                """, (user_id,))
            conn.commit()

    def __setitem__(self, user_id: str, state: dict) -> None:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("""
                    INSERT INTO security.password_reset_codes (user_id, state, updated_at)
                    VALUES (%s, %s::jsonb, NOW())
                    ON CONFLICT (user_id) DO UPDATE SET state = EXCLUDED.state, updated_at = NOW();
                """, (user_id, json.dumps(state, default=lambda d: d.isoformat())))
            conn.commit()

    def pop(self, user_id: str, default=None):
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("DELETE FROM security.password_reset_codes WHERE user_id = %s;", (user_id,))
            conn.commit()
        return default
