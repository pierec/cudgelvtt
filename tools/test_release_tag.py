import subprocess
from pathlib import Path

import pytest

from release_tag import Decision, ReleaseError, changelog_section, check, decide, parse_version, release, tagged_commit

CHANGELOG = """# Changelog

## [Unreleased]

## [1.1.0] - 2026-12-01

### Added

- A lantern.

## [1.0.0] - 2026-11-24

### Added

- Chambers.

[unreleased]: https://example.com/compare/v1.1.0...HEAD
[1.1.0]: https://example.com/compare/v1.0.0...v1.1.0
[1.0.0]: https://example.com/releases/tag/v1.0.0
"""


@pytest.mark.parametrize("text", ["1.0.0\n", "0.9.12", "2.0.0-rc.1\n"])
def test_a_release_version_is_semver(text: str) -> None:
    assert parse_version(text) == text.strip()


@pytest.mark.parametrize("text", ["", "1.0", "v1.0.0", "01.0.0", "1.0.0+abc", "1.0.0 beta"])
def test_anything_else_is_refused(text: str) -> None:
    with pytest.raises(ReleaseError):
        parse_version(text)


def test_a_section_runs_to_the_next_heading() -> None:
    assert changelog_section(CHANGELOG, "1.1.0") == "## [1.1.0] - 2026-12-01\n\n### Added\n\n- A lantern.\n"


def test_the_last_section_stops_before_the_link_references() -> None:
    assert changelog_section(CHANGELOG, "1.0.0") == "## [1.0.0] - 2026-11-24\n\n### Added\n\n- Chambers.\n"


def test_a_version_without_a_section_is_refused() -> None:
    with pytest.raises(ReleaseError, match="no section for 1.2.0"):
        changelog_section(CHANGELOG, "1.2.0")


@pytest.mark.parametrize("heading", ["## [1.0.0]", "## [1.0.0] - soon", "## [1.0.0] - 2026-13-01", "## [1.0.0] - 20261130", "## [1.0.0] - 2026-W48-1"])
def test_a_section_without_a_date_is_refused(heading: str) -> None:
    with pytest.raises(ReleaseError, match="needs a date"):
        changelog_section(f"{heading}\n\n- Chambers.\n", "1.0.0")


def test_an_empty_section_is_refused() -> None:
    with pytest.raises(ReleaseError, match="empty"):
        changelog_section("## [1.0.0] - 2026-11-24\n\n## [0.9.0] - 2026-11-01\n\n- Old.\n", "1.0.0")


def test_the_decision_never_moves_a_tag() -> None:
    assert decide(None, "abc") is Decision.CREATE
    assert decide("abc", "abc") is Decision.ALREADY_TAGGED
    assert decide("def", "abc") is Decision.REFUSE


@pytest.fixture
def repo(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    empty_config = tmp_path / "gitconfig"
    empty_config.write_text("")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(empty_config))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")

    for role in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{role}_NAME", "Release Test")
        monkeypatch.setenv(f"GIT_{role}_EMAIL", "release@example.com")

    root = tmp_path / "repo"
    root.mkdir()
    run(root, "init", "--quiet")
    (root / "VERSION").write_text("1.0.0\n")
    (root / "CHANGELOG.md").write_text(CHANGELOG)
    commit(root, "chore: release 1.0.0")
    return root


def run(root: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=root, check=True, capture_output=True, text=True).stdout


def commit(root: Path, message: str) -> None:
    run(root, "add", "--all")
    run(root, "commit", "--quiet", "--allow-empty", "--message", message)


def head(root: Path) -> str:
    return run(root, "rev-parse", "HEAD").strip()


def test_a_release_creates_an_annotated_tag_with_its_section(repo: Path) -> None:
    message = release(repo)

    assert "git push origin v1.0.0" in message
    assert tagged_commit(repo, "v1.0.0") == head(repo)
    assert run(repo, "cat-file", "-t", "v1.0.0").strip() == "tag"
    assert run(repo, "tag", "--list", "--format=%(contents)", "v1.0.0") == "cudgelvtt 1.0.0\n\n## [1.0.0] - 2026-11-24\n\n### Added\n\n- Chambers.\n\n"


def test_a_second_release_at_the_same_commit_changes_nothing(repo: Path) -> None:
    release(repo)
    tag_object = run(repo, "rev-parse", "v1.0.0").strip()

    assert "already tags HEAD" in release(repo)
    assert run(repo, "rev-parse", "v1.0.0").strip() == tag_object


def test_a_tag_on_another_commit_is_never_moved(repo: Path) -> None:
    release(repo)
    tagged = head(repo)
    commit(repo, "feat: more")

    with pytest.raises(ReleaseError, match="another commit"):
        release(repo)

    assert tagged_commit(repo, "v1.0.0") == tagged


def test_uncommitted_changes_block_the_tag(repo: Path) -> None:
    (repo / "stray.txt").write_text("unsaved")

    with pytest.raises(ReleaseError, match="uncommitted"):
        release(repo)

    assert tagged_commit(repo, "v1.0.0") is None


def test_a_version_missing_from_the_changelog_blocks_the_tag(repo: Path) -> None:
    (repo / "VERSION").write_text("1.2.0\n")
    commit(repo, "chore: release 1.2.0")

    with pytest.raises(ReleaseError, match="no section"):
        release(repo)

    assert tagged_commit(repo, "v1.2.0") is None


def test_a_check_prints_the_section_and_tags_nothing(repo: Path) -> None:
    (repo / "stray.txt").write_text("not yet committed")

    assert check(repo) == "## [1.0.0] - 2026-11-24\n\n### Added\n\n- Chambers.\n"
    assert tagged_commit(repo, "v1.0.0") is None


def test_a_check_refuses_a_version_already_released(repo: Path) -> None:
    release(repo)

    with pytest.raises(ReleaseError, match="already released"):
        check(repo)
