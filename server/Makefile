OUT        := ../out
DEPS       := ../deps
BIN        := $(OUT)/cudgelvtt
SRC        := src
PACKAGES   := $(SRC) $(SRC)/core $(SRC)/web $(SRC)/store $(SRC)/json_number $(SRC)/json_text $(SRC)/httpd $(SRC)/logfmt $(SRC)/metrics
LINK       := -extra-linker-flags:-static
SQLITE_LIB := $(OUT)/libsqlite3.a

.PHONY: all build release test check check-arch vet clean

all: build

build: $(SQLITE_LIB)
	odin build $(SRC) -out:$(BIN) $(LINK)

release: $(SQLITE_LIB)
	odin build $(SRC) -out:$(BIN) -o:speed -no-bounds-check $(LINK)

test: $(SQLITE_LIB)
	@for package in $(PACKAGES); do odin test $$package -out:$(OUT)/test-$$(basename $$package) || exit 1; done

check:
	odin check $(SRC)

check-arch:
	! grep -nE 'import .*"(core:net|core:encoding/json|core:log|.*http.*|.*sqlite.*|\.\./web|\.\./store|\.\./json_number|\.\./json_text|\.\./logfmt|\.\./metrics)"' $(SRC)/core/*.odin
	! grep -nE 'import .*"\.\./web"' $(SRC)/store/*.odin
	! grep -nE 'import .*"\.\./store"' $(SRC)/web/*.odin
	! grep -nE 'import .*"\.\./(core|web|store)"' $(SRC)/httpd/*.odin
	! grep -nE 'import .*"\.\./' $(SRC)/logfmt/*.odin
	! grep -nE 'import .*"\.\./' $(SRC)/metrics/*.odin
	uv run ../tools/thread_context_check.py

vet:
	odin check $(SRC) -vet

clean:
	rm -f $(BIN) $(OUT)/test-* $(OUT)/sqlite3.o $(SQLITE_LIB)

$(DEPS)/sqlite/sqlite3.c:
	uv run ../tools/fetch_deps.py --server

$(SQLITE_LIB): $(DEPS)/sqlite/sqlite3.c
	mkdir -p $(OUT)
	cc -c -O2 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_DQS=0 $< -o $(OUT)/sqlite3.o
	ar rcs $@ $(OUT)/sqlite3.o
