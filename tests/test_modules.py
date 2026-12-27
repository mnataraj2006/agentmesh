"""Smoke tests verifying foundation modules and baseline database tables."""

import importlib

from app.core.database import Base
from app.modules import FOUNDATION_MODULES


def test_foundation_modules_are_importable() -> None:
    expected = {
        "registry",
        "identity",
        "discovery",
        "trust",
        "orchestration",
        "verification",
        "security",
        "audit",
    }
    assert set(FOUNDATION_MODULES) == expected

    for module_name in FOUNDATION_MODULES:
        mod = importlib.import_module(f"app.modules.{module_name}")
        assert mod is not None


def test_baseline_orm_tables_registered() -> None:
    table_names = set(Base.metadata.tables.keys())
    assert "agents" in table_names
    assert "audit_logs" in table_names
