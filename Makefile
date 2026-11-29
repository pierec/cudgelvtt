BIN := out/cudgelvtt
BDD_WORKERS ?= 3
ifndef CUDGEL_VERSION
CUDGEL_VERSION := $(shell tools/build_version.sh)
endif
export CUDGEL_VERSION

.PHONY: all build release run test client client-check client-test client-audit client-signatures lockfile-check browser test-bdd test-transport perf readme-shots step-lint spec-coverage check check-arch gate land prune-worktrees tag hooks vet clean deps

all: build

client:
	$(MAKE) -C client build

build: client
	$(MAKE) -C server build

release: client
	$(MAKE) -C server release

run: build
	./$(BIN)

test: client
	$(MAKE) -C server test
	$(MAKE) -C client test
	uv run pytest tools/test_build_version.py tools/test_release_tag.py tools/test_gate.py tools/test_land.py tools/test_bdd_lock.py tools/test_spec.py

check: client
	$(MAKE) -C server check

check-arch:
	$(MAKE) -C server check-arch
	$(MAKE) -C client check-arch

vet: client
	$(MAKE) -C server vet

client-check:
	$(MAKE) -C client check

client-test:
	$(MAKE) -C client test

client-audit:
	$(MAKE) -C client audit

client-signatures:
	$(MAKE) -C client signatures

lockfile-check:
	uv run tools/lockfile_check.py

browser:
	uv run playwright install chromium-headless-shell

BDD_LOCK_FILE := out/.bdd.lock
BDD_WAITING := echo "waiting for another acceptance run in this worktree to finish" >&2

test-bdd:
	@mkdir -p out
ifndef CUDGEL_BDD_LOCK_HELD
	@flock -n $(BDD_LOCK_FILE) true || $(BDD_WAITING)
endif
	$(if $(CUDGEL_BDD_LOCK_HELD),,flock $(BDD_LOCK_FILE)) uv run pytest -n $(BDD_WORKERS) --dist worksteal $(ARGS)

test-transport: build
	uv run pytest tests/transport $(ARGS)

perf: build
	uv run tools/perf.py $(ARGS)

readme-shots: build
	uv run tools/readme_shots.py $(ARGS)

step-lint:
	uv run tools/step_lint.py $(ARGS)

spec-coverage:
	@mkdir -p out
ifndef CUDGEL_BDD_LOCK_HELD
	@flock -n -s $(BDD_LOCK_FILE) true || $(BDD_WAITING)
endif
	$(if $(CUDGEL_BDD_LOCK_HELD),,flock -s $(BDD_LOCK_FILE)) uv run tools/spec_coverage.py

gate:
	uv run tools/gate.py $(if $(FINAL),--final) $(if $(FULL),--full)

land:
	uv run tools/land.py '$(BRANCH)' $(ARGS)

prune-worktrees:
	uv run tools/land.py --prune $(ARGS)

tag:
	uv run tools/release_tag.py

hooks:
	git config core.hooksPath .githooks

deps:
	uv run tools/fetch_deps.py

clean:
	rm -rf out
