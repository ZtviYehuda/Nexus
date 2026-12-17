"""A screenshot upload succeeds only once the file is stored where every server instance can read it."""
import io
from unittest.mock import patch

import pytest
from flask_jwt_extended import create_access_token

from app.config import get_settings
from app.modules.feedback import routes as feedback

USER = "dddddddd-dddd-dddd-dddd-dddddddddddd"


@pytest.fixture
def auth(app):
    with app.app_context():
        token = create_access_token(identity=USER, additional_claims={"tenant_id": "tenant"})
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def local_folder(tmp_path):
    with patch.object(feedback, "UPLOAD_FOLDER", str(tmp_path)):
        yield tmp_path


def upload(client, auth):
    data = {"screenshot": (io.BytesIO(b"\x89PNG fake"), "shot.png")}
    return client.post("/api/feedback/upload-screenshot", data=data, headers=auth,
                       content_type="multipart/form-data")


def test_cloud_upload_failure_is_reported(client, auth, local_folder):
    with patch.object(get_settings(), "USE_GCS", True), \
         patch.object(feedback, "upload_to_gcs", return_value=None):
        res = upload(client, auth)
    assert res.status_code == 503
    assert list(local_folder.iterdir()) == []


def test_cloud_upload_success(client, auth):
    with patch.object(get_settings(), "USE_GCS", True), \
         patch.object(feedback, "upload_to_gcs", return_value="gs://bucket/screenshots/x.png") as gcs:
        res = upload(client, auth)
    assert res.status_code == 200
    assert res.get_json()["screenshot_url"].startswith("/api/static/uploads/screenshots/")
    gcs.assert_called_once()


def test_local_upload_without_cloud_storage(client, auth, local_folder):
    with patch.object(get_settings(), "USE_GCS", False), \
         patch.object(feedback, "upload_to_gcs", return_value=None):
        res = upload(client, auth)
    assert res.status_code == 200
    assert len(list(local_folder.iterdir())) == 1
