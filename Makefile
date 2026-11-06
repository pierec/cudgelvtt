BIN      := out/cudgelvtt
SRC      := src
PACKAGES := $(SRC)/core $(SRC)/web $(SRC)/store

.PHONY: all build release run test test-bdd step-lint spec-coverage check check-arch vet clean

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
	odin test $(PACKAGES)

test-bdd:
	.venv/bin/pytest $(ARGS)

step-lint:
	.venv/bin/python tools/step_lint.py $(ARGS)

spec-coverage:
	.venv/bin/python tools/spec_coverage.py

check:
	odin check $(SRC) -all-packages

check-arch:
	! grep -nE 'import .*"(core:net|core:encoding/json|.*http.*|.*sqlite.*|\.\./web|\.\./store)"' $(SRC)/core/*.odin
	! grep -nE 'import .*"\.\./web"' $(SRC)/store/*.odin
	! grep -nE 'import .*"\.\./store"' $(SRC)/web/*.odin

vet:
	odin vet $(SRC)

clean:
	rm -rf out
