---
name: tidy-branch
description: Rewrite an unmerged cudgelvtt branch's local history so fixes and iterations fold into the commits that introduced them, including protected spec, scenario, ADR, and step commits, while preserving the final tree. Use before merging a feat/ or fix/ branch whose history has meandered.
---

# Tidy a branch

The optional argument is a branch name; it defaults to the current branch. Work in the branch's own linked worktree, never in the main checkout: reuse the worktree that already has it checked out (`git worktree list`), or add one with `git worktree add ../cudgelvtt-<slug> <branch>`. This is a history chore, not a behavior change: the final tree must equal the tree at the original tip. Only reorganize commits already on the branch; do not introduce new behavior, spec statements, scenarios, ADRs, or step definitions. If the work needs new contract content, stop and use `/skill:change`.

Every commit on the branch is in scope, including commits that touch protected paths. A branch may carry several changes; tidy them together. The finished branch reads as a clean sequence: one `doc:` commit for the spec decisions when the contract changed, one `test:` commit for the scenarios, one `test:` commit for the step definitions, one `feat:` or `fix:` commit per distinct behavior change, ADR commits kept separately by type, and one final `doc: regenerate acceptance ...`. Fold later tweaks, `fix:` commits, and "iterate/polish/tweak" commits into the commit that introduced the behavior. Fold protected commits that add new spec IDs or scenarios into their corresponding contract commit; the unchanged final tree, not the age of an ID, is the check. Keep a fix that repairs a bug already on `main` as its own commit. Keep unrelated behavior changes as separate implementation commits rather than bundling them into one.

## 1. Preflight

Record `ORIG` (tip SHA), `TREE` (`HEAD^{tree}`), `BASE` (`git merge-base main HEAD`), and the branch name before touching history:

```sh
git status --porcelain --untracked-files=normal
git symbolic-ref --short HEAD
git rev-parse HEAD HEAD^{tree}
git merge-base main HEAD
git merge-base --is-ancestor main HEAD
git merge-base --is-ancestor HEAD main
git rev-list --merges "$BASE"..HEAD
```

Read the ancestor checks by exit status: `main` must be an ancestor of the branch (exit 0), and the branch must not be an ancestor of `main` (exit 1). Stop and report if the tree is dirty, HEAD is detached, the branch is `main`, the branch tip is already merged into `main`, `main` is not an ancestor of the branch, or the range contains merge commits. Also stop if a rebase, merge, or cherry-pick is in progress. Do not pull, commit unrelated work, or stash on the user's behalf.

Check whether the branch has an upstream; rewriting a pushed branch needs the user's approval before any force-push.

## 2. Map the fixes

Read every commit and its diff:

```sh
git log --reverse --format='%H %s' --name-only "$BASE"..HEAD
git show --stat --format=fuller <sha>
```

Judge the mapping by files and lines, not messages alone. Then:

- Fold every spec, scenario, and step commit into its corresponding logical commit, including commits that add new spec IDs or scenarios; protected files may be replayed as long as no content is added or lost. Group by role across the whole branch, not by when each addition was made; repeated acceptance regenerations become one final `doc:` commit.
- Keep spec, scenario, ADR, and step commits as separate logical commits; never fold a contract commit into an implementation commit.
- Fold every `fix:` or iteration into the earliest commit on this branch that introduced the defect, even when that commit touches a protected path.
- Keep accepted ADRs separately by type, and keep fixes for bugs that predate the branch as their own `fix:` commits.

Show the user a table of old commits, their destination groups, the proposed final messages, and the commits to disappear. State that protected commits will be replayed and that the tree will be unchanged. Ask for approval in your reply and wait. Conventional types stay in the `feat|fix|test|doc|chore|ci` taxonomy, and every final message names one logical change; a folded fix does not stay as a `fix:` commit.

## 3. Back up

After approval, create a local backup ref before rewriting:

```sh
git branch "backup/tidy-<branch>-<YYYYMMDD-HHMMSS>" "$ORIG"
```

Report its name. Never delete it without instruction.

## 4. Rewrite the whole branch

Write two helper scripts outside the repository (scratchpad or `/tmp`), using full SHAs from the plan. `GIT_SEQUENCE_EDITOR` writes a new todo into `$1`: a `reword <sha>` line for each final commit followed by a `fixup <sha>` line for every commit folded into it, in the planned order. `GIT_EDITOR` writes each approved replacement message into `$1`; if two original subjects are identical, use an ordered message list with a counter instead of keying on the subject.

Run:

```sh
CUDGEL_TIDY_REWRITE=1 GIT_SEQUENCE_EDITOR=<abs-path> GIT_EDITOR=<abs-path> git rebase -i "$BASE"
```

`CUDGEL_TIDY_REWRITE=1` makes `.githooks/pre-commit` skip the fast checks **only while this rebase is in progress**, so protected commits can be replayed. The hook must implement that guard; if it does not, stop and ask for a separate hook fix. Do not use `--no-verify`, do not change the hooks path, and do not edit the hook or the gate as part of the tidy. This bypass ends when the rebase ends; every later commit uses the normal hook. The full gate decides whether the result is acceptable.

If a conflict stops the rebase, run `git rebase --abort`, then stop and report. Do not resolve conflicts to force the plan through; moving a fix ahead of other commits can change their context.

## 5. Verify

The content must not change:

```sh
git diff --exit-code "$ORIG" HEAD
test "$(git rev-parse HEAD^{tree})" = "$TREE"
git status --porcelain --untracked-files=normal
```

On a mismatch, reset to `$ORIG` (the backup ref also holds it), stop, and report.

Then run `make gate FINAL=1`, and inspect the final log against the plan. A plain `make gate` would prove nothing here: the tree is clean, so it finds nothing changed since `HEAD` and skips the suite. The gate may regenerate `acceptance.md` or auto-record a retryable flake in `spec/vtt-backlog.md`. Commit a derived acceptance change as `doc:` with the normal hook, restore `spec/vtt-backlog.md` and `spec/vtt-defects.md` to `HEAD` for an auto-recorded flake, and re-run the gate before checking tree equality again. If a flake recurs, any other file changes, or the gate fails, reset to `$ORIG` and report.

## 6. Finish

Report the final log, the backup ref, the gate results, and any fix commits kept because they predate the branch. Do not push or force-push. If the branch was already pushed, tell the user its history diverged and ask before running `git push --force-with-lease`.
