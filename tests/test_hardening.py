"""Hardening tests for validated LLM tool selection, async demo API, and reusable capabilities."""

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.modules.orchestration.adapter import (
    ReasoningAdapter,
    _parse_and_validate_llm_selection,
)
from app.modules.security.owners import provision_owner


def test_reasoning_adapter_offline_mode_honest() -> None:
    adapter = ReasoningAdapter(provider="none", model="", api_key="", base_url="")
    res = adapter.execute_tool(
        tool_name="normalize_invoices_and_pos",
        tool_fn=lambda: {"ok": True},
    )
    assert res.execution_mode == "deterministic_offline"
    assert res.llm_call_succeeded is False
    assert res.output == {"ok": True}


def test_reasoning_adapter_valid_llm_selection_and_fallback_on_bad_tool() -> None:
    # Strict validator accepts approved tool and rejects unapproved tool
    tool, rationale = _parse_and_validate_llm_selection(
        '{"tool_name": "reconcile_documents", "rationale": "Matches POs"}',
        allowed_tools=frozenset({"reconcile_documents"}),
    )
    assert tool == "reconcile_documents"
    assert "Matches" in rationale

    with pytest.raises(ValueError, match="unapproved tool"):
        _parse_and_validate_llm_selection(
            '{"tool_name": "delete_all_data", "rationale": "evil"}',
            allowed_tools=frozenset({"reconcile_documents"}),
        )

    # Configured LLM with successful validated HTTP call
    adapter = ReasoningAdapter(
        provider="openai_compatible",
        model="local-test-model",
        api_key="test-key",
        base_url="http://127.0.0.1:11434/v1",
    )
    with patch.object(
        adapter,
        "_call_openai_compatible",
        return_value=("reconcile_documents", "Valid model choice"),
    ):
        ok_res = adapter.execute_tool(
            tool_name="reconcile_documents",
            tool_fn=lambda: {"net_variance": "0.00"},
        )
    assert ok_res.execution_mode == "llm_tool_selection_verified"
    assert ok_res.llm_call_succeeded is True
    assert ok_res.selected_tool == "reconcile_documents"

    # Configured LLM that raises/fails validation MUST honestly fall back to deterministic_offline
    with patch.object(
        adapter,
        "_call_openai_compatible",
        side_effect=ValueError("unapproved tool"),
    ):
        fb_res = adapter.execute_tool(
            tool_name="reconcile_documents",
            tool_fn=lambda: {"net_variance": "0.00"},
        )
    assert fb_res.execution_mode == "deterministic_offline"
    assert fb_res.llm_call_succeeded is False


def test_async_demo_endpoint_uses_reusable_capabilities_and_no_server_keys(
    client: TestClient, test_db_session: Session
) -> None:
    _owner, raw = provision_owner(test_db_session, name="hardening-owner")
    headers = {"X-Owner-API-Key": raw}

    # Patch subprocess.Popen so unit test verifies API behavior without spawning an orphan process
    with patch("app.api.v1.demo.subprocess.Popen") as mock_popen:
        mock_popen.return_value.pid = 42424
        resp = client.post(
            "/api/v1/demo/invoice-workflow",
            json={"scenario": "discrepancy", "step_delay_seconds": 1.5},
            headers=headers,
        )
    assert resp.status_code == 202, resp.text
    body = resp.json()
    assert body["execution_mode"] == "async_subprocess_signed_http"
    assert body["worker_pid"] == 42424
    assert body["workflow"]["status"] == "created"

    # Verify reusable capability tags (NO random hex suffixes!)
    tasks = {t["task_key"]: t for t in body["workflow"]["tasks"]}
    assert tasks["normalize"]["required_capabilities"] == ["invoice_normalization", "currency_parsing"]
    assert tasks["reconcile"]["required_capabilities"] == ["invoice_reconciliation", "po_matching"]
    assert tasks["verify"]["required_capabilities"] == ["independent_verification", "audit_reporting"]

    # Owner key must NOT appear in subprocess CLI arguments
    called_argv = mock_popen.call_args[0][0]
    assert raw not in " ".join(called_argv)
    # Passed strictly via env var
    called_env = mock_popen.call_args[1]["env"]
    assert called_env["AGENTMESH_WORKER_OWNER_KEY"] == raw


def test_health_reports_runtime_modes_and_auth_me_validates_key(
    client: TestClient, test_db_session: Session
) -> None:
    health = client.get("/api/v1/health").json()
    assert health["execution_mode"] in {"deterministic_offline", "llm_configured"}
    assert health["matcher_backend"] in {"lexical_cosine_fallback", "sentence_transformers"}

    # Missing/invalid key rejected
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/auth/me", headers={"X-Owner-API-Key": "amk_bad_key_00000"}).status_code == 401

    owner, raw = provision_owner(test_db_session, name="me-check-owner")
    me_resp = client.get("/api/v1/auth/me", headers={"X-Owner-API-Key": raw})
    assert me_resp.status_code == 200
    assert me_resp.json() == {
        "authenticated": True,
        "owner_id": owner.id,
        "name": "me-check-owner",
    }
