"""Exercise the actual preview route without contacting a billable service."""

from base64 import b64encode
import json
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from services.runtime.stt_runtime.app import create_app
from services.runtime.stt_runtime.canon.agent import CanonAgentService
from services.runtime.stt_runtime.canon.agent_profiles import CanonProviderProfile
from services.runtime.stt_runtime.images import generation
from services.runtime.tests.test_project_images import picture


def test_image_models_are_not_text_models():
    transport = Mock()
    transport.request_json.return_value = {"data": [{"id": "gpt-image-1.5"}, {"id": "gpt-4o"}]}
    profile = CanonProviderProfile(profile_id="art", label="Art", provider="openai", api_key="test-key")
    models = CanonAgentService(transport).list_models(profile).models
    assert {m.id: m.capabilities for m in models} == {
        "gpt-image-1.5": ("image_generation",),
        "gpt-4o": ("text_generation", "structured_output"),
    }


def test_preview_is_explicit_scoped_and_transient(tmp_path):
    app = create_app()
    with TestClient(app) as client, patch.object(generation, "HTTPSConnection") as https:
        def create(name, agents):
            settings = {"agent_providers": {"default_provider_profile_id": "shared", "agents": agents}}
            created = client.post("/api/project-sessions/create", json={
                "name": name, "path": str(tmp_path / f"{name}.narrative"), "settings": settings})
            assert created.is_success, created.text
            return {"X-Project-Session-Id": created.json()["session"]["session_id"]}

        path = "/api/images/generate"
        prompt = {"prompt": "The gate"}
        assert client.post(path, headers=create("Empty", {}), json=prompt).status_code == 409
        headers = create("Art", {"image_generator": {"model_id": "gpt-image-1",
            "provider_source": "override", "provider_profile_override_id": "art"}})
        assert client.post(path, headers=headers, json={**prompt, "api_key": "x"}).status_code == 422
        https.assert_not_called()
        png = picture()
        encoded = b64encode(png).decode()
        connection = https.return_value
        response = connection.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps({"data": [{"b64_json": encoded}]}).encode()
        with patch.object(app.state.canon_provider_profiles, "resolve") as resolve:
            resolve.return_value = Mock(provider="openai", api_key="test-key")
            first = client.post(path, headers=headers, json=prompt)
            assert first.content == png, first.text[:200]
            resolve.assert_called_once_with("art")
            assert json.loads(connection.request.call_args.args[2]) == {**prompt, "model": "gpt-image-1"}
            edit = client.post(path, headers=headers, json={"prompt": "Dusk", "previous": encoded})
            assert edit.content == png
            _, endpoint, body, _ = connection.request.call_args.args
            assert endpoint.endswith("/edits") and png in body and b"Dusk" in body
            assert b"The gate" not in body
            assert not client.post(path, headers=headers, json={**prompt, "previous": "AAAA"}).is_success
            assert connection.request.call_count == 2
            response.status = 429
            failed = client.post(path, headers=headers, json=prompt)
            assert failed.json()["detail"]["code"] == "imageLimit"
            assert "test-key" not in failed.text and "The gate" not in failed.text
            response.status = 200
            response.read.return_value = b'{"data":[{"b64_json":"AAAA"}]}'
            assert client.post(path, headers=headers, json=prompt).status_code == 502
        assert client.get("/api/images", headers=headers).json()["revision"] == 0
