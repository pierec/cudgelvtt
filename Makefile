BIN      := out/cudgelvtt
SRC      := src
PACKAGES := $(SRC) $(SRC)/core $(SRC)/web $(SRC)/store $(SRC)/json_number $(SRC)/json_text $(SRC)/httpd
LINK     := -extra-linker-flags:-static
SQLITE_LIB := out/libsqlite3.a

.PHONY: all build release run test client client-check client-test client-audit client-signatures lockfile-check test-bdd test-transport step-lint spec-coverage check check-arch gate hooks vet clean deps spike spike-threaded

all: build

client:
	@if [ ! -f client/node_modules/.package-lock.json ] || [ client/package-lock.json -nt client/node_modules/.package-lock.json ]; then cd client && npm ci; fi
	cd client && npm run build

client-check:
	cd client && npm run check

client-test:
	cd client && npm test

client-audit:
	cd client && npm audit signatures
	cd client && npm audit --audit-level=high

client-signatures:
	cd client && npm audit signatures

lockfile-check:
	uv run tools/lockfile_check.py

build: client $(SQLITE_LIB)
	mkdir -p out
	odin build $(SRC) -out:$(BIN) $(LINK)

release: client $(SQLITE_LIB)
	mkdir -p out
	odin build $(SRC) -out:$(BIN) -o:speed -no-bounds-check $(LINK)

run: build
	./$(BIN)

test: client $(SQLITE_LIB)
	mkdir -p out
	@for package in $(PACKAGES); do odin test $$package -out:out/test-$$(basename $$package) || exit 1; done

test-bdd:
	uv run pytest $(ARGS)

test-transport: build
	uv run pytest tests/transport $(ARGS)

step-lint:
	uv run tools/step_lint.py $(ARGS)

spec-coverage:
	uv run tools/spec_coverage.py

check: client
	odin check $(SRC)

check-arch:
	! grep -nE 'import .*"(core:net|core:encoding/json|.*http.*|.*sqlite.*|\.\./web|\.\./store|\.\./json_number|\.\./json_text)"' $(SRC)/core/*.odin
	! grep -nE 'import .*"\.\./web"' $(SRC)/store/*.odin
	! grep -nE 'import .*"\.\./store"' $(SRC)/web/*.odin
	! grep -nE 'import .*"\.\./(core|web|store)"' $(SRC)/httpd/*.odin
	! grep -rnE "from ['\"]svelte|\b(document|window)\b" client/src/domain 2>/dev/null
	! grep -rn --include='*.svelte' '{@html' client/src 2>/dev/null

gate:
	uv run tools/gate.py --milestone $(MILESTONE) $(if $(FINAL),--final)

hooks:
	git config core.hooksPath .githooks

vet:
	odin check $(SRC) -vet

clean:
	rm -rf out

deps:
	uv run tools/fetch_deps.py

deps/sqlite/sqlite3.c:
	uv run tools/fetch_deps.py

$(SQLITE_LIB): deps/sqlite/sqlite3.c
	mkdir -p out
	cc -c -O2 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_DQS=0 deps/sqlite/sqlite3.c -o out/sqlite3.o
	ar rcs $@ out/sqlite3.o

spike: $(SQLITE_LIB)
	uv run tools/fetch_deps.py --spike
	odin build spike/m0 -collection:deps=deps -out:out/spike-m0 -o:speed -extra-linker-flags:-static

spike-threaded: $(SQLITE_LIB)
	odin build spike/threaded -out:out/spike-threaded -o:speed -extra-linker-flags:-static
