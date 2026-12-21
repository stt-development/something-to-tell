"""Read images only in the owning session; list responses are metadata only."""

from base64 import b64encode

from fastapi.testclient import TestClient

from services.runtime.stt_runtime.app import create_app
from services.runtime.tests.test_project_images import picture


def test_catalog_upload_and_scoped_content(tmp_path):
    with TestClient(create_app()) as client:
        def create(name):
            response = client.post("/api/project-sessions/create",
                json={"path": str(tmp_path / f"{name}.narrative"), "name": name})
            return {"X-Project-Session-Id": response.json()["session"]["session_id"]}

        headers = create("Art")
        assert client.get("/api/images", headers=headers).json()["library"]["assets"] == []
        command = {"command": {"action": "import", "revision": 0, "credits": {"name": "Gate"}},
                   "data": b64encode(picture()).decode()}
        uploaded = client.post("/api/images/commands", json=command, headers=headers)
        assert uploaded.status_code == 200, uploaded.text[:300]
        assert uploaded.json()["revision"] == 1
        catalog = client.get("/api/images", headers=headers)
        assert command["data"] not in catalog.text
        asset = catalog.json()["library"]["assets"][0]
        path = "/api/images/" + asset["id"]
        assert client.get(path, headers=headers).headers["content-type"] == "image/webp"
        assert client.get(path + "?original=true", headers=headers).content == picture()
        assert client.get(path, headers=create("Other")).status_code == 404
        assert client.post("/api/images/commands", json=command, headers=headers).status_code == 409
        command["command"]["revision"] = 1
        command["data"] = "invalid!"
        assert client.post("/api/images/commands", json=command, headers=headers).status_code == 422
