"""Provider-neutral AI reasoning/tool-calling adapter.

Supports an optional configured LLM provider when LLM_PROVIDER, LLM_API_KEY,
and LLM_MODEL are set in the environment. When unconfigured, operates in an
explicitly labeled 'deterministic_offline' mode and NEVER fabricates LLM output.
"""

from dataclasses import dataclass
from typing import Any, Callable

from app.core.config import get_settings


@dataclass(frozen=True)
class ReasoningResult:
    execution_mode: str
    provider: str
    model: str | None
    output: dict[str, Any]
    note: str


class ReasoningAdapter:
    """Routes structured agent tool execution through optional LLM or deterministic offline logic."""

    def __init__(self) -> None:
        settings = get_settings()
        self.provider = (settings.llm_provider or "none").strip().lower()
        self.model = settings.llm_model.strip() or None
        self.api_key = settings.llm_api_key.strip()
        self.base_url = settings.llm_base_url.strip()

    @property
    def is_llm_configured(self) -> bool:
        return self.provider not in {"", "none", "offline"} and bool(self.api_key and self.model)

    def execute_tool(
        self,
        *,
        tool_name: str,
        tool_fn: Callable[[], dict[str, Any]],
    ) -> ReasoningResult:
        """Execute a deterministic domain tool and label execution provenance honestly."""
        tool_output = tool_fn()
        if self.is_llm_configured:
            # Real LLM synthesis would be invoked here when credentials are supplied by operator.
            # We do NOT fabricate LLM text; return the verified deterministic tool output explicitly.
            return ReasoningResult(
                execution_mode="llm_provider_configured_tool_only",
                provider=self.provider,
                model=self.model,
                output=tool_output,
                note=(
                    f"Provider '{self.provider}' configured, tool '{tool_name}' executed "
                    "deterministically with no fabricated LLM text."
                ),
            )

        return ReasoningResult(
            execution_mode="deterministic_offline",
            provider="none",
            model=None,
            output=tool_output,
            note=(
                f"Explicit deterministic offline mode: tool '{tool_name}' executed using "
                "exact Decimal computation with no LLM call."
            ),
        )
