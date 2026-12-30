"""'Forgot password' must not leak the code and must resist guessing."""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.modules.security import services as services_module
from app.modules.security.services import SecurityService
from tests.conftest import MemoryResetCodes

EMAIL = "dana@example.com"


@pytest.fixture
def reset(client):
    """Service with one known user, configured email, and a record of the codes sent."""
    users = MagicMock()
    user = SimpleNamespace(id="u1", tenant_id="t", username="dana", email=EMAIL, password_hash="x")
    users.get_by_email.side_effect = lambda e: user if e == EMAIL else None
    users.get_by_username.side_effect = lambda u: user if u == "dana" else None
    users.get_all.return_value = []
    service = SecurityService(users, MagicMock(), MagicMock(), MagicMock(), MagicMock())
    service._reset_codes = MemoryResetCodes()
    sent = []
    env = SimpleNamespace(client=client, service=service, users=users, sent=sent, configured=True, debug=False)
    with patch("app.modules.security.routes.security_service", service), \
         patch("app.core.email_service.is_email_configured", side_effect=lambda: env.configured), \
         patch("app.core.email_service.send_password_reset_email",
               side_effect=lambda to, code: sent.append((to, code)) or env.configured), \
         patch("app.config.get_settings", side_effect=lambda: SimpleNamespace(DEBUG=env.debug)):
        yield env


def _post(env, path, **body):
    return env.client.post(f"/api/security/{path}", json={"email": EMAIL, **body})


def _wrong(code):
    return "000000" if code != "000000" else "111111"


@pytest.mark.parametrize("configured,debug", [(True, False), (True, True), (False, True)])
def test_code_is_never_in_the_response(reset, configured, debug):
    reset.configured, reset.debug = configured, debug
    response = _post(reset, "forgot-password")
    assert response.status_code == 200
    assert set(response.get_json()) == {"success", "message"}
    assert reset.sent[0][1] not in response.get_data(as_text=True)


def test_disabled_in_production_without_email(reset):
    reset.configured = False
    assert _post(reset, "forgot-password").status_code == 503
    assert reset.sent == []


def test_username_request_goes_to_the_registered_address(reset):
    reset.client.post("/api/security/forgot-password", json={"email": "dana"})
    assert reset.sent[0][0] == EMAIL


def test_full_reset_and_code_is_single_use(reset):
    _post(reset, "forgot-password")
    code = reset.sent[0][1]
    assert _post(reset, "verify-code", code=code).status_code == 200
    assert _post(reset, "reset-password-with-code", code=code, new_password="new-pass-1").status_code == 200
    reset.users.update_password_hash.assert_called_once()
    assert _post(reset, "reset-password-with-code", code=code, new_password="new-pass-2").status_code == 400


def test_code_is_burned_after_too_many_guesses(reset):
    _post(reset, "forgot-password")
    code = reset.sent[0][1]
    for i in range(services_module.MAX_RESET_ATTEMPTS):
        path, extra = ("verify-code", {}) if i % 2 else ("reset-password-with-code", {"new_password": "new-pass-1"})
        assert _post(reset, path, code=_wrong(code), **extra).status_code == 400
    assert _post(reset, "reset-password-with-code", code=code, new_password="new-pass-1").status_code == 400
    reset.users.update_password_hash.assert_not_called()


def test_a_right_code_does_not_use_up_a_guess(reset):
    _post(reset, "forgot-password")
    code = reset.sent[0][1]
    for _ in range(services_module.MAX_RESET_ATTEMPTS - 1):
        assert _post(reset, "verify-code", code=_wrong(code)).status_code == 400
    assert _post(reset, "verify-code", code=code).status_code == 200
    assert _post(reset, "reset-password-with-code", code=code, new_password="new-pass-1").status_code == 200


def test_expired_code_is_refused(reset):
    _post(reset, "forgot-password")
    reset.service._reset_codes["u1"]["expires_at"] -= services_module.RESET_CODE_LIFETIME * 2
    assert _post(reset, "verify-code", code=reset.sent[0][1]).status_code == 400


def test_requesting_new_codes_is_limited(reset):
    statuses = [_post(reset, "forgot-password").status_code for _ in range(services_module.MAX_RESET_REQUESTS)]
    assert set(statuses) == {200}
    # Switching between email and username must not give a fresh allowance
    assert reset.client.post("/api/security/forgot-password", json={"email": "dana"}).status_code == 429
