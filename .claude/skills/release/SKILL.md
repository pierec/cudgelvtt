---
name: release
description: Cut a cudgelvtt release from main - choose the version from the CHANGELOG's Unreleased section, commit it on a chore/release branch, gate it, and after the user merges, tag it with make tag. Never pushes. Use when asked to release, cut, ship or tag a version.
---

# Cut a release

The optional argument is the version to release (`X.Y.Z`, no `v`). The release is one commit, `chore: release X.Y.Z`, on its own branch; the tag is made on `main` only after that commit is merged. `VERSION` is the only source of the release number (ADR 0060), and `make tag` refuses anything it cannot vouch for, so never work around its refusals. Never push a branch or a tag, never move or delete a tag, and never merge on your own: the user merges and pushes.

## 1. Preflight

Work from the main checkout, read-only:

- It is on `main` and `git status --porcelain` is empty.
- `git fetch origin` and compare `main` with `origin/main`. If `main` is behind, stop and ask the user to bring it up to date. If it is ahead, say which commits are unpushed; they will be part of the release.
- `git tag -l 'v*'` and `cat VERSION` name the last release. The new version must not already be tagged.
- `## [Unreleased]` in `CHANGELOG.md` has at least one entry. If it is empty, stop: there is nothing to release.
- Compare the Unreleased entries with `git log --oneline <last tag>..main`. A `feat:` or `fix:` that a member or operator would notice and that has no entry is a gap: show it to the user and let them decide whether to add a line (in the chamber's voice, per CLAUDE.md, Changelog) as part of the release commit.

## 2. Choose the version and the date

Unless the argument names one, propose the next version from the Unreleased headings, by Semantic Versioning:

- **Major** when a release removes or breaks something an operator or member relies on: a config key, a metric name or label, a URL, the storage format without migration, or a `Removed` entry.
- **Minor** for any `Added` entry, or a `Changed` entry that breaks nothing.
- **Patch** when there are only `Fixed` entries.

The date is today, `YYYY-MM-DD`. Use AskUserQuestion to confirm the version and the date, with your proposal first and the reason in its description. A version the user gives that is lower than or equal to the last tag is refused.

## 3. Prepare the release commit

Create the worktree: `git worktree add -b chore/release-X.Y.Z ../cudgelvtt-release-X.Y.Z main`, and `make hooks` there if it is a fresh clone. Begin every command with an absolute `cd` to it.

- `VERSION` holds `X.Y.Z` and a newline.
- In `CHANGELOG.md`, rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and add a fresh, empty `## [Unreleased]` above it. Keep the entries exactly as they are, apart from any gap lines the user approved in §1. A one-line, playful summary under the heading is welcome for a minor or major release; offer one, do not insist.
- Update the link references at the bottom: `[unreleased]` compares `vX.Y.Z...HEAD`, and a new `[X.Y.Z]` line points at `releases/tag/vX.Y.Z`, above the older ones, on the same repository URL as the existing lines.

Check the result:

- `uv run tools/release_tag.py --check` prints the section the tag will carry, or refuses for the reason `make tag` would; it tags nothing.
- `git diff --stat` touches only `VERSION` and `CHANGELOG.md`.

Commit with the normal hook: `git commit -am "chore: release X.Y.Z"`. Then run `make gate FINAL=1`; first check with `ps -o pid,etime,args` that no other test run is alive. A release ships only a tree where every scenario is green and nothing is parked.

## 4. Hand over the merge

Stop and report: the branch, the commit, the new CHANGELOG section, and whether `FINAL=1` passed. The user merges. If they ask you to, fast-forward from the main checkout with `git merge --ff-only chore/release-X.Y.Z`; if that is refused because `main` moved, rebase the branch onto `main` in its worktree, re-run `make gate FINAL=1`, and ask again.

## 5. Tag

After the merge, in the main checkout:

- `git log -1 --format=%s` must be `chore: release X.Y.Z`. If other commits landed on top, stop: the tag belongs on the release commit, and `make tag` only tags `HEAD`. Ask the user how to proceed rather than tagging another commit.
- Run `make tag`. It creates the annotated tag `vX.Y.Z` with the CHANGELOG section as its message, or says the tag already points at `HEAD`. If it refuses, report the refusal and fix its cause on a new branch; never create the tag by hand.
- `tools/build_version.sh` must now print exactly `X.Y.Z`.

## 6. Finish

Report:

- the tag and the commit it points at (`git tag -n20 -l vX.Y.Z`)
- the commands for the user to publish, which you do not run: `git push origin main` and `git push origin vX.Y.Z`
- `make release` builds the optimized binary, which then reports `cudgelvtt X.Y.Z` with `--version`
- that the worktree and branch can go, with `git worktree remove ../cudgelvtt-release-X.Y.Z` and `git branch -d chore/release-X.Y.Z`; remove them only if the user agrees
