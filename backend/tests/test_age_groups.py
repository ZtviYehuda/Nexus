"""The dashboard's five age groups cover the filter's whole 18-67 range and match the filter."""
from pathlib import Path
import re

import pytest

from app.modules.workforce.routes import AGE_GROUPS, _age_group, _matches_age_filter


@pytest.mark.parametrize("age, label", [
    (17, "18-24"), (18, "18-24"), (24, "18-24"), (25, "25-34"), (34, "25-34"),
    (35, "35-44"), (44, "35-44"), (45, "45-54"), (54, "45-54"), (55, "55-67"),
    (67, "55-67"), (70, "55-67"),
])
def test_filtering_by_a_group_finds_exactly_its_ages(age, label):
    assert _age_group(age) == label
    matching = [name for name, _ in AGE_GROUPS if _matches_age_filter(age, *map(int, name.split("-")), [])]
    assert matching == [label]


def test_the_frontend_uses_the_same_groups():
    source = Path(__file__).parents[2] / "frontend/src/lib/ageGroups.ts"
    if not source.exists():
        pytest.skip("frontend is not available here")
    assert re.findall(r'label: "([\d-]+)"', source.read_text(encoding="utf-8")) == [name for name, _ in AGE_GROUPS]
