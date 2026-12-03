"""Regression tests for the global authentication guard (app/middleware/require_auth.py)."""
import pytest
from flask_jwt_extended import create_access_token

from app.middleware.require_auth import is_public_path


PROTECTED_ENDPOINTS = [
    ("GET", "/api/workforce/employees"),
    ("GET", "/api/notifications/alerts"),
    ("GET", "/api/messaging/conversations"),
    ("GET", "/api/audit/all-activity"),
    ("GET", "/api/scheduling/date/2026-08-01?unit_id=unit-uuid-555"),
    ("POST", "/api/whatsapp/send"),
    ("POST", "/api/whatsapp/broadcast"),
    ("POST", "/api/feedback/upload-screenshot"),
    ("POST", "/api/security/check-password-unique"),
    ("POST", "/api/settings/statuses-and-service-types"),
]


@pytest.mark.parametrize("method,path", PROTECTED_ENDPOINTS)
def test_protected_endpoints_reject_missing_token(client, method, path):
    response = client.open(path, method=method, json={})
    assert response.status_code == 401
    assert response.get_json()["error"]["code"] == "UNAUTHORIZED"


def test_protected_endpoint_rejects_garbage_token(client):
    response = client.get("/api/workforce/employees", headers={"Authorization": "Bearer not-a-jwt"})
    assert response.status_code == 401


@pytest.mark.parametrize(
    "path",
    [
        "/health",
        "/version",
        "/api/auth/login",
        "/api/security/login",
        "/api/security/refresh",
        "/api/auth/refresh-token",
        "/api/security/forgot-password",
        "/api/security/verify-code",
        "/api/security/reset-password-with-code",
        "/api/notifications/push/vapid-public-key",
        "/api/static/uploads/screenshots/abc.png",
    ],
)
def test_public_paths_are_allowlisted(path):
    assert is_public_path(path)


@pytest.mark.parametrize(
    "path",
    [
        "/api/security/me",
        "/api/security/check-password-unique",
        "/api/security/login-history",
        "/api/workforce/employees",
        "/api/whatsapp/send",
    ],
)
def test_private_paths_are_not_allowlisted(path):
    assert not is_public_path(path)


def test_health_is_reachable_without_token(client):
    assert client.get("/health").status_code != 401


def test_preflight_options_not_blocked(client):
    response = client.open("/api/workforce/employees", method="OPTIONS")
    assert response.status_code != 401


def test_valid_token_passes_guard(client, app):
    with app.app_context():
        token = create_access_token(identity="user-uuid-123", additional_claims={"tenant_id": "t"})
    response = client.get("/api/does-not-exist", headers={"Authorization": f"Bearer {token}"})
    # Guard lets authenticated requests through; unknown route yields 404, not 401
    assert response.status_code == 404


def test_scope_enforced_for_unit_id_query_param(client, app, effective_scope):
    """A user scoped to unit A must not read unit B by passing ?unit_id=B."""
    effective_scope(["unit-uuid-AAA"])
    with app.app_context():
        token = create_access_token(identity="user-uuid-123", additional_claims={"tenant_id": "t"})
    response = client.get(
        "/api/scheduling/date/2026-08-01?unit_id=unit-uuid-BBB",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 403
