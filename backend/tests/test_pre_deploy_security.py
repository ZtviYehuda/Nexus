"""Guards against known passwords, leaked reset codes and default encryption keys."""
from unittest.mock import MagicMock, patch

import bcrypt
import pytest

from app.config.settings import ProductionSettings
from app.modules.security import routes
from app.modules.security.repositories import UserRepository
from app.modules.security.services import SecurityService

STRONG = "x9" * 24


@pytest.fixture
def cursor():
    """Cursor behind UserRepository.ensure_seed_users()."""
    cur = MagicMock()
    conn = MagicMock()
    conn.cursor.return_value.__enter__.return_value = cur
    with patch("app.modules.security.repositories.get_db_connection") as get_conn:
        get_conn.return_value.__enter__.return_value = conn
        yield cur


def _writes(cur):
    return [c.args for c in cur.execute.call_args_list if not c.args[0].strip().startswith("SELECT")]


@pytest.mark.parametrize("password", ["123456", "654321", "secure_pass_123"])
def test_admin_cannot_log_in_with_known_passwords(client, password):
    admin = MagicMock(
        id="user-1", username="admin", is_active=True, tenant_id="tenant-1",
        password_hash=bcrypt.hashpw(b"a-different-password", bcrypt.gensalt(4)).decode(),
    )
    service = routes.security_service
    with patch.object(routes, "user_repo") as repo, \
         patch.object(service, "is_rate_limited", return_value=False), \
         patch.object(service, "resolve_tenant", return_value=None), \
         patch.object(service, "increment_failed_attempts"), \
         patch.object(service, "log_login_attempt"):
        repo.get_by_username_and_tenant.return_value = admin
        res = client.post("/api/auth/login", json={"username": "admin", "password": password})
    assert res.status_code == 401


def test_no_admin_is_created_without_bootstrap_password(cursor, monkeypatch):
    monkeypatch.delenv("BOOTSTRAP_ADMIN_PASSWORD", raising=False)
    UserRepository().ensure_seed_users()
    cursor.execute.assert_not_called()


def test_short_bootstrap_password_is_refused(cursor, monkeypatch):
    monkeypatch.setenv("BOOTSTRAP_ADMIN_PASSWORD", "123456")
    UserRepository().ensure_seed_users()
    cursor.execute.assert_not_called()


def test_bootstrap_never_replaces_an_existing_password(cursor, monkeypatch):
    monkeypatch.setenv("BOOTSTRAP_ADMIN_PASSWORD", STRONG)
    cursor.fetchone.return_value = ("existing-hash",)
    UserRepository().ensure_seed_users()
    assert _writes(cursor) == []


def test_bootstrap_sets_password_on_seeded_admin(cursor, monkeypatch):
    monkeypatch.setenv("BOOTSTRAP_ADMIN_PASSWORD", STRONG)
    cursor.fetchone.return_value = (None,)
    UserRepository().ensure_seed_users()
    (query, params), = _writes(cursor)
    assert query.startswith("UPDATE security.users")
    assert bcrypt.checkpw(STRONG.encode(), params[0].encode())


@pytest.mark.parametrize("env, exposed", [("production", False), ("testing", False), ("development", True)])
def test_reset_code_is_returned_only_in_development(client, env, exposed):
    with patch.object(routes.security_service, "request_password_reset", return_value=(True, "ok", "111111")), \
         patch.object(routes, "get_settings", return_value=MagicMock(ENV=env, SMTP_HOST="", DEBUG=True)):
        res = client.post("/api/auth/forgot-password", json={"email": "a@b.c"})
    assert res.status_code == 200
    assert ("dev_code" in res.get_json()) is exposed


def test_reset_code_is_dropped_after_five_wrong_attempts():
    repo = MagicMock()
    repo.get_by_email.return_value = MagicMock(id="user-1")
    service = SecurityService(*[repo] + [MagicMock()] * 4)
    with patch("app.core.email_service.send_password_reset_email", return_value=True):
        _, _, code = service.request_password_reset("a@b.c")
    for _ in range(5):
        assert service.verify_reset_code("a@b.c", "000000")[0] is False
    assert service.verify_reset_code("a@b.c", code)[0] is False


@pytest.mark.parametrize("name", ["ENCRYPTION_KEY", "HMAC_KEY"])
@pytest.mark.parametrize("value", [None, "dev-matzevet-default-encryption-key-aes-256-gcm-tag"])
def test_production_refuses_missing_or_default_encryption_keys(monkeypatch, name, value):
    for key in ("SECRET_KEY", "JWT_SECRET_KEY", "ENCRYPTION_KEY", "HMAC_KEY", "POSTGRES_PASSWORD"):
        monkeypatch.setenv(key, STRONG)
    ProductionSettings().validate()
    if value is None:
        monkeypatch.delenv(name)
    else:
        monkeypatch.setenv(name, value)
    with pytest.raises(RuntimeError, match=name):
        ProductionSettings().validate()
