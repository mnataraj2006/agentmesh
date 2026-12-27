"""Capability matcher for STAM.

Uses a locally cached Sentence Transformers model when available (without
ever blocking on remote downloads). When unavailable or not cached locally,
falls back to an explicitly labeled deterministic offline lexical cosine matcher.
"""

import logging
import math
import re
from collections import Counter
from functools import lru_cache
from typing import Any

from app.core.config import get_settings

logger = logging.getLogger("agentmesh.discovery.matcher")

_TOKEN_RE = re.compile(r"[a-z0-9]+")


def _tokenize(text: str) -> list[str]:
    """Split text/identifiers (snake_case, camelCase, hyphens, spaces) into lowercase tokens."""
    expanded = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    expanded = expanded.replace("_", " ").replace("-", " ").replace(".", " ")
    raw_tokens = _TOKEN_RE.findall(expanded.lower())
    # Keep simple stems for common suffixes to improve lexical recall.
    tokens: list[str] = []
    for tok in raw_tokens:
        if len(tok) <= 1:
            continue
        tokens.append(tok)
        for suffix in ("ation", "ition", "ment", "ness", "ing", "ers", "er", "ed", "es", "s"):
            if len(tok) > len(suffix) + 2 and tok.endswith(suffix):
                tokens.append(tok[: -len(suffix)])
                break
    return tokens


def lexical_cosine_similarity(query_text: str, candidate_text: str) -> float:
    """Deterministic offline cosine similarity over normalized token term-frequencies."""
    q_counts = Counter(_tokenize(query_text))
    c_counts = Counter(_tokenize(candidate_text))
    if not q_counts or not c_counts:
        return 0.0

    shared = set(q_counts.keys()) & set(c_counts.keys())
    dot = sum(q_counts[t] * c_counts[t] for t in shared)
    q_norm = math.sqrt(sum(v * v for v in q_counts.values()))
    c_norm = math.sqrt(sum(v * v for v in c_counts.values()))
    if q_norm == 0.0 or c_norm == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (q_norm * c_norm)))


def _humanize_capability_text(items: list[str], extra: str | None = None) -> str:
    """Convert snake_case/camelCase/kebab capability tags into natural text for embeddings."""
    parts: list[str] = []
    for item in items:
        expanded = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", item)
        expanded = expanded.replace("_", " ").replace("-", " ").replace(".", " ")
        cleaned = " ".join(expanded.split()).strip()
        if cleaned:
            parts.append(cleaned)
    if extra and extra.strip():
        parts.append(" ".join(extra.strip().split()))
    return ", ".join(parts)


class CapabilityMatcher:
    """Computes semantic capability relevance in [0.0, 1.0] without network blocking."""

    _MAX_CACHE_SIZE = 2048

    def __init__(
        self,
        *,
        use_sentence_transformers: bool = True,
        model_name: str = "sentence-transformers/all-MiniLM-L6-v2",
    ) -> None:
        self.model_name = model_name
        self._model: Any = None
        self._embedding_cache: dict[str, Any] = {}
        self._cache_hits = 0
        self._cache_misses = 0
        self.backend = "lexical_cosine_fallback"
        self.note = (
            "Offline lexical cosine fallback active (sentence-transformers not installed "
            "or local model cache unavailable; remote download skipped)."
        )

        if use_sentence_transformers:
            self._try_load_local_model(model_name)

    def _try_load_local_model(self, model_name: str) -> None:
        try:
            from sentence_transformers import SentenceTransformer  # type: ignore[import-not-found]

            self._model = SentenceTransformer(model_name, local_files_only=True)
            self.backend = "sentence_transformers"
            self.note = f"Local Sentence Transformers model '{model_name}' loaded offline."
            logger.info("STAM loaded local SentenceTransformer model: %s", model_name)
        except Exception as exc:
            logger.info(
                "STAM using explicit lexical_cosine_fallback (model '%s' unavailable locally: %s)",
                model_name,
                type(exc).__name__,
            )
            self._model = None
            self.backend = "lexical_cosine_fallback"

    def clear_cache(self) -> None:
        """Clear cached sentence embeddings (useful for cold vs warm benchmarking)."""
        self._embedding_cache.clear()
        self._cache_hits = 0
        self._cache_misses = 0

    @property
    def cache_stats(self) -> dict[str, int]:
        return {
            "entries": len(self._embedding_cache),
            "hits": self._cache_hits,
            "misses": self._cache_misses,
        }

    def batch_encode(self, texts: list[str]) -> list[Any]:
        """Encode texts using batching + in-memory cache so repeated strings encode once."""
        if self._model is None or not texts:
            return []

        missing_unique: list[str] = []
        seen_missing: set[str] = set()
        for t in texts:
            if t in self._embedding_cache:
                self._cache_hits += 1
            else:
                self._cache_misses += 1
                if t not in seen_missing:
                    seen_missing.add(t)
                    missing_unique.append(t)

        if missing_unique:
            encoded = self._model.encode(missing_unique, normalize_embeddings=True)
            if len(self._embedding_cache) + len(missing_unique) > self._MAX_CACHE_SIZE:
                self._embedding_cache.clear()
            for txt, vec in zip(missing_unique, encoded):
                self._embedding_cache[txt] = vec

        return [self._embedding_cache[t] for t in texts]

    def similarity(
        self,
        required_capabilities: list[str],
        agent_capabilities: list[str],
        description: str | None = None,
    ) -> float:
        """Return capability similarity score in [0.0, 1.0]."""
        if not required_capabilities or not agent_capabilities:
            return 0.0

        if self._model is not None:
            import numpy as np

            req_text = _humanize_capability_text(required_capabilities, description)
            agent_text = _humanize_capability_text(agent_capabilities)
            vecs = self.batch_encode([req_text, agent_text])
            score = float(np.dot(vecs[0], vecs[1]))
            return round(max(0.0, min(1.0, score)), 6)

        req_text = " ".join(required_capabilities)
        if description:
            req_text = f"{req_text} {description}"
        agent_text = " ".join(agent_capabilities)

        # Combine whole-set cosine similarity with average best-match per required capability
        # so multi-capability roles reward balanced coverage.
        per_req_best = [
            max(lexical_cosine_similarity(req_cap, ag_cap) for ag_cap in agent_capabilities)
            for req_cap in required_capabilities
        ]
        coverage_score = sum(per_req_best) / len(per_req_best)
        joint_score = lexical_cosine_similarity(req_text, agent_text)
        combined = 0.65 * coverage_score + 0.35 * joint_score
        return round(max(0.0, min(1.0, combined)), 6)

    def similarity_batch(
        self,
        required_capabilities: list[str],
        agents_capabilities: list[list[str]],
        description: str | None = None,
    ) -> list[float]:
        """Batch-score one role requirement against many agents in a single model forward pass."""
        if not agents_capabilities:
            return []
        if not required_capabilities:
            return [0.0] * len(agents_capabilities)

        if self._model is not None:
            import numpy as np

            req_text = _humanize_capability_text(required_capabilities, description)
            agent_texts = [_humanize_capability_text(caps) for caps in agents_capabilities]
            vecs = self.batch_encode([req_text, *agent_texts])
            req_vec = vecs[0]
            scores: list[float] = []
            for caps, ag_vec in zip(agents_capabilities, vecs[1:]):
                if not caps:
                    scores.append(0.0)
                else:
                    raw = float(np.dot(req_vec, ag_vec))
                    scores.append(round(max(0.0, min(1.0, raw)), 6))
            return scores

        return [
            self.similarity(required_capabilities, caps, description=description)
            for caps in agents_capabilities
        ]


@lru_cache(maxsize=1)
def get_capability_matcher() -> CapabilityMatcher:
    """Return cached process-wide capability matcher instance."""
    settings = get_settings()
    return CapabilityMatcher(
        use_sentence_transformers=settings.stam_use_sentence_transformers,
        model_name=settings.stam_embedding_model,
    )
