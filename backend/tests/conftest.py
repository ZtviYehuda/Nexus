import os
import pytest
from unittest.mock import patch

# Force test configuration
os.environ["FLASK_ENV"] = "testing"

@pytest.fixture(autouse=True)
def mock_db_pool():
    """Mocks database connection checks and connection pooling initialization during tests."""
    with patch("app.database.connection.DatabaseConnectionManager.initialize") as mock_init, \
         patch("app.database.connection.DatabaseConnectionManager.check_health", return_value=True) as mock_health:
        yield mock_init, mock_health

class MemoryResetCodes(dict):
    """ResetCodeStore without a database."""

    def take_attempt(self, user_id, limit):
        state = self.get(user_id)
        if not state or state["attempts"] >= limit:
            return None
        state["attempts"] += 1
        return dict(state)

    def return_attempt(self, user_id):
        self[user_id]["attempts"] -= 1


@pytest.fixture
def app():
    """Flask application fixture for testing."""
    from app import create_app
    app = create_app()
    return app

@pytest.fixture
def client(app):
    """A test client for testing API endpoints."""
    return app.test_client()


# ---------------------------------------------------------------------------
# Authorization scope helpers
#
# Effective scope is resolved by app.core.authorization.org_hierarchy.get_user_effective_scope
# (employee record + org hierarchy). Tests declare the scope they need through the
# `effective_scope` fixture instead of mocking the underlying SQL.
# ---------------------------------------------------------------------------
def make_scope(unit_ids=None, *, is_admin=False, level="team"):
    """Builds a get_user_effective_scope()-shaped dict for tests."""
    if is_admin:
        return {
            "level": "global", "is_admin": True,
            "allowed_dept_ids": None, "allowed_sect_ids": None, "allowed_team_ids": None,
            "allowed_unit_ids": None,
        }
    return {
        "level": level if unit_ids else "none",
        "is_admin": False,
        "allowed_dept_ids": [], "allowed_sect_ids": [], "allowed_team_ids": [],
        "allowed_unit_ids": set(unit_ids or []),
    }


@pytest.fixture
def effective_scope():
    """
    Usage: effective_scope(["unit-uuid-111"]) or effective_scope(is_admin=True).
    Patches the effective scope resolver for the rest of the test.
    """
    patchers = []

    def _set(unit_ids=None, **kwargs):
        scope = make_scope(unit_ids, **kwargs)
        p = patch(
            "app.core.authorization.org_hierarchy.get_user_effective_scope",
            side_effect=lambda *a, **k: dict(scope),
        )
        p.start()
        patchers.append(p)
        return scope

    yield _set
    for p in patchers:
        p.stop()
