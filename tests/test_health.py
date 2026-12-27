"""Smoke tests for health checks, request tracing, and error handling."""

from fastapi.testclient import TestClient

from app.modules import FOUNDATION_MODULES


def test_root_endpoint(client: TestClient) -> None:
    response = client.get("/")
    assert response.status_code == 200
    body = response.json()
    assert body["service"] == "AgentMesh"
    assert body["phase"] == "phase-1-foundation"
    assert "X-Request-ID" in response.headers


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": "smoke-req-1"})
    assert response.status_code == 200
    assert response.headers["X-Request-ID"] == "smoke-req-1"
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "AgentMesh"
    assert set(FOUNDATION_MODULES) == set(body["modules"])


def test_readiness_endpoint(client: TestClient) -> None:
    response = client.get("/api/v1/health/ready")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ready"
    assert body["database"] == "connected"


def test_not_found_returns_standard_error_envelope(client: TestClient) -> None:
    response = client.get("/api/v1/does-not-exist")
    assert response.status_code == 404
    body = response.json()
    assert "error" in body
    assert body["error"]["code"] == "http_404"
    assert body["error"]["request_id"] == response.headers["X-Request-ID"]
