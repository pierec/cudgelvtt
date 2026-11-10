BIN      := out/cudgelvtt
SRC      := src
PACKAGES := $(SRC) $(SRC)/core $(SRC)/web $(SRC)/store $(SRC)/json_number
COLLECTIONS := -collection:deps=deps
LINK     := -extra-linker-flags:-static
DEPS     := deps/odin-http.stamp
ODIN_HTTP_PATCHES := patches/odin-http $(wildcard patches/odin-http/*.patch)
SQLITE_LIB := out/libsqlite3.a

.PHONY: all build release run test test-bdd test-transport step-lint spec-coverage check check-arch gate hooks vet clean deps spike

all: build

build: $(DEPS) $(SQLITE_LIB)
	mkdir -p out
	odin build $(SRC) $(COLLECTIONS) -out:$(BIN) $(LINK)

release: $(DEPS) $(SQLITE_LIB)
	mkdir -p out
	odin build $(SRC) $(COLLECTIONS) -out:$(BIN) -o:speed -no-bounds-check $(LINK)

run: build
	./$(BIN)

test: $(DEPS) $(SQLITE_LIB)
	mkdir -p out
	@for package in $(PACKAGES); do odin test $$package $(COLLECTIONS) -out:out/test-$$(basename $$package) || exit 1; done

test-bdd:
	.venv/bin/pytest $(ARGS)

test-transport: build
	.venv/bin/pytest tests/transport $(ARGS)

step-lint:
	.venv/bin/python tools/step_lint.py $(ARGS)

spec-coverage:
	.venv/bin/python tools/spec_coverage.py

check: $(DEPS)
	odin check $(SRC) $(COLLECTIONS)

check-arch:
	! grep -nE 'import .*"(core:net|core:encoding/json|.*http.*|.*sqlite.*|\.\./web|\.\./store|\.\./json_number)"' $(SRC)/core/*.odin
	! grep -nE 'import .*"\.\./web"' $(SRC)/store/*.odin
	! grep -nE 'import .*"\.\./store"' $(SRC)/web/*.odin

gate:
	.venv/bin/python tools/gate.py --milestone $(MILESTONE) $(if $(FINAL),--final)

hooks:
	git config core.hooksPath .githooks

vet: $(DEPS)
	odin check $(SRC) $(COLLECTIONS) -vet

clean:
	rm -rf out

deps:
	.venv/bin/python tools/fetch_deps.py

deps/sqlite/sqlite3.c:
	.venv/bin/python tools/fetch_deps.py

$(DEPS): tools/fetch_deps.py $(ODIN_HTTP_PATCHES)
	.venv/bin/python tools/fetch_deps.py

$(SQLITE_LIB): deps/sqlite/sqlite3.c
	mkdir -p out
	cc -c -O2 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_DQS=0 deps/sqlite/sqlite3.c -o out/sqlite3.o
	ar rcs $@ out/sqlite3.o

spike: deps $(SQLITE_LIB)
	odin build spike/m0 -collection:deps=deps -out:out/spike-m0 -o:speed -extra-linker-flags:-static
