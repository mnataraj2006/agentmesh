"""Provider-neutral AI reasoning / tool-selection adapter.

Security & honesty invariants:
- Supports an actual OpenAI-compatible HTTP chat-completions call when configured
  via LLM_PROVIDER (e.g. 'openai_compatible', 'openai', 'ollama'), LLM_BASE_URL,
  and LLM_MODEL (LLM_API_KEY optional for local Ollama servers).
- Validates structured JSON responses strictly against APPROVED_TOOLS.
- Never executes arbitrary tool names returned by an LLM.
- Preserves an explicitly labeled 'deterministic_offline' fallback whenever no
  LLM is configured, the call fails, or the response fails validation.
- NEVER claims 'llm_verified' unless a real model HTTP call succeeded and validated.
"""

import json
import logging
import time
from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import urlparse

import httpx

from app.core.config import get_settings

logger = logging.getLogger("agentmesh.orchestration.adapter")

APPROVED_TOOLS: frozenset[str] = frozenset(
    {
        "normalize_invoices_and_pos",
        "reconcile_documents",
        "verify_and_report",
    }
)


@dataclass(frozen=True)
class ReasoningResult:
    execution_mode: str
    llm_call_succeeded: bool
    provider: str
    model: str | None
    selected_tool: str
    rationale: str
    output: dict[str, Any]
    note: str
    latency_ms: float = 0.0


def _parse_and_validate_llm_selection(
    raw_content: str,
    *,
    allowed_tools: frozenset[str],
) -> tuple[str, str]:
    """Strictly parse and validate structured JSON tool selection from an LLM response."""
    cleaned = raw_content.strip()
    if cleaned.startswith("```"):
        # Strip optional markdown code fences cleanly
        lines = [ln for ln in cleaned.splitlines() if not ln.strip().startswith("```")]
        cleaned = "\n".join(lines).strip()

    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("LLM response JSON must be an object")

    selected_tool = parsed.get("tool_name")
    rationale = parsed.get("rationale")

    if not isinstance(selected_tool, str) or selected_tool not in allowed_tools:
        raise ValueError(
            f"LLM selected unapproved tool {selected_tool!r}; allowed={sorted(allowed_tools)}"
        )
    if not isinstance(rationale, str) or not rationale.strip():
        raise ValueError("LLM response must include a non-empty string 'rationale'")

    return selected_tool, rationale.strip()[:500]


def _is_loopback_url(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in {"127.0.0.1", "localhost", "::1"}


def _format_llm_error(exc: Exception) -> str:
    """Return a concise, secret-free error label for honest fallback reporting."""
    if isinstance(exc, httpx.TimeoutException):
        return "timeout"
    if isinstance(exc, httpx.HTTPStatusError):
        code = exc.response.status_code
        if code == 429:
            return "rate_limited (HTTP 429)"
        return f"HTTP {code}"
    return type(exc).__name__


class ReasoningAdapter:
    """Executes approved domain tools with optional real LLM tool selection."""

    def __init__(
        self,
        *,
        provider: str | None = None,
        model: str | None = None,
        api_key: str | None = None,
        base_url: str | None = None,
        timeout_seconds: float = 20.0,
    ) -> None:
        settings = get_settings()
        self.provider = (provider if provider is not None else settings.llm_provider or "none").strip().lower()
        self.model = (model if model is not None else settings.llm_model).strip() or None
        self.api_key = (api_key if api_key is not None else settings.llm_api_key).strip()
        self.base_url = (base_url if base_url is not None else settings.llm_base_url).strip().rstrip("/")
        self.timeout_seconds = timeout_seconds

    @property
    def is_llm_configured(self) -> bool:
        if self.provider in {"", "none", "offline"} or not self.model:
            return False
        if self.provider == "ollama":
            return bool(self.base_url)
        return bool(self.base_url and self.api_key)

    def _call_openai_compatible(
        self,
        *,
        goal: str,
        allowed_tools: frozenset[str],
    ) -> tuple[str, str]:
        endpoint = f"{self.base_url}/chat/completions"
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = f"Bearer {self.api_key}"

        system_prompt = (
            "You are a tool selector inside AgentMesh. Respond with ONLY valid JSON: "
            '{"tool_name": "<one approved tool>", "rationale": "<short reason>"}. '
            f"Approved tools: {sorted(allowed_tools)}."
        )
        body = {
            "model": self.model,
            "temperature": 0,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": goal},
            ],
        }
        with httpx.Client(
            timeout=self.timeout_seconds,
            trust_env=not _is_loopback_url(self.base_url),
        ) as client:
            resp = client.post(endpoint, headers=headers, json=body)
            resp.raise_for_status()
            data = resp.json()

        choices = data.get("choices") or []
        if not choices or not isinstance(choices[0], dict):
            raise ValueError("LLM response missing 'choices'")
        content = (choices[0].get("message") or {}).get("content")
        if not isinstance(content, str) or not content.strip():
            raise ValueError("LLM response missing non-empty message content")
        return _parse_and_validate_llm_selection(content, allowed_tools=allowed_tools)

    def execute_tool(
        self,
        *,
        tool_name: str,
        tool_fn: Callable[[], dict[str, Any]],
        goal: str | None = None,
        allowed_tools: frozenset[str] | None = None,
    ) -> ReasoningResult:
        """Select & validate tool (via real LLM if configured) and run exact deterministic logic."""
        if tool_name not in APPROVED_TOOLS:
            raise ValueError(f"Tool '{tool_name}' is not in APPROVED_TOOLS")

        scope = (allowed_tools or frozenset({tool_name})) & APPROVED_TOOLS
        if tool_name not in scope:
            raise ValueError(f"Requested tool '{tool_name}' is outside allowed scope {sorted(scope)}")

        t0 = time.perf_counter()
        if self.is_llm_configured:
            try:
                selected, rationale = self._call_openai_compatible(
                    goal=goal or f"Select the exact approved tool for: {tool_name}",
                    allowed_tools=scope,
                )
                output = tool_fn()
                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                return ReasoningResult(
                    execution_mode="llm_tool_selection_verified",
                    llm_call_succeeded=True,
                    provider=self.provider,
                    model=self.model,
                    selected_tool=selected,
                    rationale=rationale,
                    output=output,
                    note=(
                        f"Real LLM call to '{self.provider}/{self.model}' validated tool "
                        f"'{selected}'; domain computation executed via exact Decimal logic."
                    ),
                    latency_ms=elapsed_ms,
                )
            except Exception as exc:
                err_label = _format_llm_error(exc)
                logger.warning(
                    "LLM tool selection failed (%s); falling back to deterministic_offline.",
                    err_label,
                )
                output = tool_fn()
                elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                return ReasoningResult(
                    execution_mode="deterministic_offline",
                    llm_call_succeeded=False,
                    provider=self.provider,
                    model=self.model,
                    selected_tool=tool_name,
                    rationale=f"Deterministic fallback after LLM error ({err_label})",
                    output=output,
                    note=(
                        f"Configured LLM call to '{self.provider}/{self.model}' failed "
                        f"({err_label}); honestly fell back to deterministic_offline."
                    ),
                    latency_ms=elapsed_ms,
                )

        output = tool_fn()
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return ReasoningResult(
            execution_mode="deterministic_offline",
            llm_call_succeeded=False,
            provider="none",
            model=None,
            selected_tool=tool_name,
            rationale="Deterministic offline selection (no LLM configured)",
            output=output,
            note=(
                f"Explicit deterministic offline mode: tool '{tool_name}' executed using "
                "exact Decimal computation with no LLM call."
            ),
            latency_ms=elapsed_ms,
        )
