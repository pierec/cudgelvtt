import pytest

from contract_commit import ContractError, check_message


@pytest.mark.parametrize(
    ("kind", "message"),
    [
        ("spec", "doc: let lines bend"),
        ("scenarios", "test(lines): cover bends"),
        ("spec", "doc: let lines bend\n\nDecisions:\n- Q: bends survive moves? → A: yes"),
    ],
)
def test_accepts_a_conventional_subject_with_or_without_a_body(kind: str, message: str) -> None:
    check_message(kind, message)


@pytest.mark.parametrize(
    ("kind", "message"),
    [
        ("spec", "test: wrong type"),
        ("scenarios", "doc: wrong type"),
        ("spec", ""),
        ("spec", "Decisions first\ndoc: subject second"),
    ],
)
def test_refuses_a_subject_of_the_wrong_type(kind: str, message: str) -> None:
    with pytest.raises(ContractError, match="need a"):
        check_message(kind, message)


def test_refuses_a_co_author_trailer_in_the_body() -> None:
    with pytest.raises(ContractError, match="Co-Authored-By"):
        check_message("spec", "doc: let lines bend\n\nCo-Authored-By: someone")
