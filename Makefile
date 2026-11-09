BIN      := out/cudgelvtt
SRC      := src
PACKAGES := $(SRC)/core $(SRC)/web $(SRC)/store

.PHONY: all build release run test test-bdd step-lint spec-coverage check check-arch gate hooks vet clean deps spike

all: build

build:
	mkdir -p out
	odin build $(SRC) -out:$(BIN)

release:
	mkdir -p out
	odin build $(SRC) -out:$(BIN) -o:speed -no-bounds-check

run: build
	./$(BIN)

test:
	mkdir -p out
	@for package in $(PACKAGES); do odin test $$package -out:out/test-$$(basename $$package) || exit 1; done

test-bdd:
	.venv/bin/pytest $(ARGS)

step-lint:
	.venv/bin/python tools/step_lint.py $(ARGS)

spec-coverage:
	.venv/bin/python tools/spec_coverage.py

check:
	odin check $(SRC)

check-arch:
	! grep -nE 'import .*"(core:net|core:encoding/json|.*http.*|.*sqlite.*|\.\./web|\.\./store)"' $(SRC)/core/*.odin
	! grep -nE 'import .*"\.\./web"' $(SRC)/store/*.odin
	! grep -nE 'import .*"\.\./store"' $(SRC)/web/*.odin

gate:
	.venv/bin/python tools/gate.py --milestone $(MILESTONE) $(if $(FINAL),--final)

hooks:
	git config core.hooksPath .githooks

vet:
	odin vet $(SRC)

clean:
	rm -rf out

deps:
	.venv/bin/python tools/fetch_deps.py

deps/sqlite/sqlite3.c:
	.venv/bin/python tools/fetch_deps.py

out/libsqlite3.a: deps/sqlite/sqlite3.c
	mkdir -p out
	cc -c -O2 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_DQS=0 deps/sqlite/sqlite3.c -o out/sqlite3.o
	ar rcs $@ out/sqlite3.o

spike: deps out/libsqlite3.a
	odin build spike/m0 -collection:deps=deps -out:out/spike-m0 -o:speed -extra-linker-flags:-static
