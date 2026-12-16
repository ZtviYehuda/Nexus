"""Account lockout, impersonated password reset and first-admin creation."""
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from flask_jwt_extended import create_access_token

from app.modules.security import routes as security_routes
from app.modules.security.repositories import UserRepository
from app.modules.security.services import SecurityService, generate_temporary_password

PASSWORD = "a-real-secret1"


def _service():
    return SecurityService(MagicMock(), MagicMock(), MagicMock(), MagicMock(), MagicMock())


def _user(locked_until=None):
    return SimpleNamespace(id="u1", username="dana", is_active=True, failed_login_attempts=5,
                           locked_until=locked_until,
                           password_hash=security_routes.security_service.hash_password(PASSWORD))


def test_lockout_is_timezone_aware_and_in_the_future():
    service = _service()
    service._user_repo.increment_failed_attempts.return_value = 5
    service.increment_failed_attempts(_user())
    until = service._user_repo.lock_account.call_args[0][1]
    assert until.tzinfo is not None
    assert timedelta(minutes=14) < until - datetime.now(timezone.utc) <= timedelta(minutes=15)


def test_expired_lockout_is_cleared():
    service = _service()
    user = _user(datetime.now(timezone.utc) - timedelta(seconds=1))
    assert service.is_account_locked(user) is False
    service._user_repo.reset_failed_attempts.assert_called_once_with("u1")


def test_locked_account_is_rejected_even_with_correct_password(client):
    service = security_routes.security_service
    users = MagicMock()
    users.get_by_username_and_tenant.return_value = _user(datetime.now(timezone.utc) + timedelta(minutes=5))
    with patch.object(security_routes, "user_repo", users), \
         patch.object(service, "is_rate_limited", return_value=False), \
         patch.object(service, "resolve_tenant", return_value=None), \
         patch.object(service, "log_login_attempt") as log:
        response = client.post("/api/security/login", json={"username": "dana", "password": PASSWORD})
    assert response.status_code == 429
    assert log.call_args.kwargs["failure_reason"] == "Account locked"


def test_temporary_passwords_are_random():
    passwords = {generate_temporary_password() for _ in range(50)}
    assert len(passwords) == 50
    assert all(len(p) == 12 and any(c.isdigit() for c in p) for p in passwords)


def test_password_reset_requires_impersonation(client, app):
    with app.app_context():
        token = create_access_token(identity="u1")
    response = client.post("/api/security/reset-impersonated-password",
                           headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 403


@pytest.mark.parametrize("configured,created", [("", False), ("123456", False), ("long-enough-1", True)])
def test_first_admin_needs_a_configured_password(configured, created):
    cur = MagicMock()
    cur.fetchone.side_effect = [("tenant",), None]  # tenant exists, admin does not
    with patch("app.modules.security.repositories.get_db_connection") as conn, \
         patch("app.config.get_settings", return_value=SimpleNamespace(INITIAL_ADMIN_PASSWORD=configured)):
        conn.return_value.__enter__.return_value.cursor.return_value.__enter__.return_value = cur
        UserRepository().ensure_seed_users()
    inserted = any("INSERT INTO security.users" in c.args[0] for c in cur.execute.call_args_list)
    assert inserted is created
