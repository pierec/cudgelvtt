OUT := ../out/client

.PHONY: all install build check test audit signatures check-arch clean

all: build

install:
	@if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci; fi

build: install
	npm run build

check: install
	npm run check

test: install
	npm test

audit: install
	npm audit signatures
	npm audit --audit-level=high

signatures: install
	npm audit signatures

check-arch:
	! grep -rnE "from ['\"]svelte|\b(document|window)\b" src/domain 2>/dev/null
	! grep -rn --include='*.svelte' '{@html' src 2>/dev/null

clean:
	rm -rf $(OUT)
