"""Only the support team lists every feedback item and decides on them."""
from unittest.mock import patch

import pytest
from flask_jwt_extended import create_access_token

COMMANDER = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee"
SUPPORT = "691b0694-1c0f-49de-9213-1f4ed4ea2936"


def auth(app, user, **claims):
    with app.app_context():
        token = create_access_token(identity=user, additional_claims={"tenant_id": "tenant", **claims})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def commander_is_not_support():
    real = __import__("app.modules.workforce.deletion_requests", fromlist=["is_support_team"]).is_support_team

    def fake(user_id, claims):
        return False if str(user_id) == COMMANDER else real(user_id, claims)
    with patch("app.modules.workforce.deletion_requests.is_support_team", side_effect=fake):
        yield


@pytest.mark.parametrize("method,path", [
    ("get", "/api/feedback/admin/all"),
    ("get", "/api/support/tickets"),
    ("put", "/api/feedback/admin/update/123"),
    ("put", "/api/support/tickets/123/reply"),
])
def test_commander_is_refused(app, client, method, path):
    res = getattr(client, method)(path, json={"status": "done"}, headers=auth(app, COMMANDER))
    assert res.status_code == 403


@pytest.mark.parametrize("method,path", [
    ("get", "/api/feedback/admin/all"),
    ("put", "/api/feedback/admin/update/123"),
])
def test_support_passes_the_check(app, client, method, path):
    res = getattr(client, method)(path, json={"status": "done"}, headers=auth(app, SUPPORT))
    assert res.status_code != 403


def test_impersonating_support_is_refused(app, client):
    res = client.get("/api/feedback/admin/all", headers=auth(app, SUPPORT, is_impersonated=True))
    assert res.status_code == 403
