"""Password reset state in security.password_reset_codes, used like a dictionary."""
import hashlib
import json
from datetime import datetime

from app.database.connection import get_db_connection


def hash_code(code: str) -> str:
    return hashlib.sha256((code or "").strip().encode()).hexdigest()


class ResetCodeStore:
    def get(self, user_id: str, default=None):
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT state FROM security.password_reset_codes WHERE user_id = %s;", (user_id,))
                row = cur.fetchone()
        if not row:
            return default
        state = dict(row[0])
        state["expires_at"] = datetime.fromisoformat(state["expires_at"])
        state["requests"] = [datetime.fromisoformat(t) for t in state["requests"]]
        return state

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
