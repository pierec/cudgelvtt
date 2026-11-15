"""Registers the step modules as plugins: pytest-bdd resolves step fixtures from plugins and conftests."""

from pathlib import Path

import pytest

STEPS = Path(__file__).parent / "steps"

pytest.register_assert_rewrite(
    "steps.harness",
    "steps.members",
    "steps.objects",
    "steps.vtt",
    "steps.rx",
    "steps.images",
    "steps.cookies",
    "steps.chamber",
    "steps.steps_common",
)

pytest_plugins = ["steps.results", *(f"steps.{path.stem}" for path in sorted(STEPS.glob("steps_*.py")))]
