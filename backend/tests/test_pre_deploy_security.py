"""Reset-code guessing limit and production refusal of default encryption keys.

Admin bootstrap and login checks live in test_account_security.py / test_password_reset.py."""
from unittest.mock import MagicMock, patch

import pytest

from app.config.settings import ProductionSettings
from app.modules.security.services import SecurityService
from tests.conftest import MemoryResetCodes

STRONG = "x9" * 24


def test_reset_code_is_dropped_after_five_wrong_attempts():
    repo = MagicMock()
    repo.get_by_email.return_value = MagicMock(id="user-1")
    service = SecurityService(*[repo] + [MagicMock()] * 4)
    service._reset_codes = MemoryResetCodes()  # no database in this test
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
