"""Each user reaches only their own WhatsApp session on the gateway."""
import io
import json
from unittest.mock import patch

import pytest
from flask_jwt_extended import create_access_token

from app.modules.messaging import routes as messaging

USER = "cccccccc-cccc-cccc-cccc-cccccccccccc"


class FakeResponse(io.BytesIO):
    status = 200

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def headers(app, user=USER, **claims):
    with app.app_context():
        token = create_access_token(identity=user, additional_claims={"tenant_id": "tenant", **claims})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def gateway():
    """Records requests sent to the gateway and answers with a canned payload."""
    calls = []

    def urlopen(req, timeout=None):
        calls.append(req)
        return FakeResponse(json.dumps({"success": True, "status": "connected", "persist": True}).encode())

    with patch.object(messaging.urllib.request, "urlopen", side_effect=urlopen):
        yield calls


@pytest.mark.parametrize("method,path,action", [
    ("get", "/api/whatsapp/status", "status"),
    ("post", "/api/whatsapp/connect", "connect"),
    ("post", "/api/whatsapp/send", "send"),
    ("post", "/api/whatsapp/broadcast", "broadcast"),
    ("post", "/api/whatsapp/logout", "logout"),
])
def test_requests_go_to_the_callers_own_session(client, app, gateway, method, path, action):
    res = getattr(client, method)(path, headers=headers(app), json={"target": "0501234567", "message": "x"})
    assert res.status_code == 200
    assert gateway[-1].full_url.endswith(f"/api/sessions/{USER}/{action}")


def test_session_id_cannot_be_chosen_by_the_caller(client, app, gateway):
    client.post("/api/whatsapp/send", headers=headers(app), json={"session": "someone-else", "target": "1", "message": "x"})
    assert f"/api/sessions/{USER}/send" in gateway[-1].full_url


def test_connect_passes_the_saving_choice(client, app, gateway):
    client.post("/api/whatsapp/connect", headers=headers(app), json={"persist": True})
    assert json.loads(gateway[-1].data) == {"persist": True}
    client.post("/api/whatsapp/connect", headers=headers(app), json={})
    assert json.loads(gateway[-1].data) == {"persist": False}


@pytest.mark.parametrize("path", ["/api/whatsapp/connect", "/api/whatsapp/send", "/api/whatsapp/broadcast"])
def test_impersonation_cannot_use_the_users_whatsapp(client, app, gateway, path):
    res = client.post(path, headers=headers(app, is_impersonated=True), json={})
    assert res.status_code == 403
    assert gateway == []


def test_impersonation_sees_no_connection(client, app, gateway):
    res = client.get("/api/whatsapp/status", headers=headers(app, is_impersonated=True))
    assert res.get_json()["status"] == "disconnected"
    assert gateway == []


def test_gateway_token_is_sent(client, app, gateway):
    with patch.object(messaging, "GATEWAY_TOKEN", "s3cret"):
        client.get("/api/whatsapp/status", headers=headers(app))
    assert gateway[-1].get_header("X-gateway-token") == "s3cret"


def test_gateway_down(client, app):
    with patch.object(messaging.urllib.request, "urlopen", side_effect=OSError("refused")):
        status = client.get("/api/whatsapp/status", headers=headers(app)).get_json()
        send = client.post("/api/whatsapp/send", headers=headers(app), json={"target": "1", "message": "x"})
    assert status["status"] == "disconnected" and status["gateway_offline"]
    assert send.status_code == 503


def test_gateway_errors_keep_their_status(client, app):
    err = messaging.urllib.error.HTTPError(
        "http://gw", 400, "Bad", {}, io.BytesIO(b'{"success": false, "error": "WhatsApp is not connected."}')
    )
    with patch.object(messaging.urllib.request, "urlopen", side_effect=err):
        res = client.post("/api/whatsapp/send", headers=headers(app), json={"target": "1", "message": "x"})
    assert res.status_code == 400
    assert res.get_json()["error"] == "WhatsApp is not connected."
