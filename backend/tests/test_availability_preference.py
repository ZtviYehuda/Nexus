"""Each user's choice of statuses that count as operational availability is kept in their preferences."""
import json
from unittest.mock import MagicMock, patch

from app.modules.security import repositories
from app.modules.security.repositories import UserPreferenceRepository


def run_upsert(data, current=None):
    repo = UserPreferenceRepository.__new__(UserPreferenceRepository)
    stored = {}
    cur = MagicMock()
    cur.fetchone.return_value = None
    cur.execute.side_effect = lambda sql, params=None: stored.update(params=params) if params else None
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    db = MagicMock()
    db.return_value.__enter__.return_value = conn
    with patch.object(repositories, "get_db_connection", db), \
         patch.object(UserPreferenceRepository, "get_by_user_id", return_value=current or {"display_preferences": {}}):
        repo.upsert("u1", data)
    return json.loads(stored["params"][8])


def test_saves_a_clean_list_of_status_names():
    disp = run_upsert({"availability_statuses": [" משרד ", "תגבור", ""]})
    assert disp["availability_statuses"] == ["משרד", "תגבור"]


def test_null_returns_to_the_default():
    disp = run_upsert({"availability_statuses": None}, {"display_preferences": {"availability_statuses": ["משרד"], "city": "x"}})
    assert "availability_statuses" not in disp and disp["city"] == "x"


def test_other_preferences_keep_the_choice():
    disp = run_upsert({"theme": "light"}, {"display_preferences": {"availability_statuses": ["קורס"]}})
    assert disp["availability_statuses"] == ["קורס"]
