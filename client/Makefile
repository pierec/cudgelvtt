OUT := ../out/client
CUDGEL_VERSION ?= $(shell ../tools/build_version.sh)

.PHONY: all install build check test audit signatures check-arch clean

all: build

install:
	@if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci; fi

build: install
	CUDGEL_VERSION='$(CUDGEL_VERSION)' npm run build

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
	! grep -rnE "from ['\"](svelte|(\.\./)+(state|board)/)" src/render 2>/dev/null
	! grep -nE "from ['\"]\./animation/(policy|animation|animator)['\"]" src/render/paint.ts src/render/ticker.ts 2>/dev/null
	! grep -Pzo '(?m)^import(?!\s+type\b)(\s+[^;\x27"]*?\bfrom)?\s*[\x27"]\./animation/' src/render/paint.ts src/render/ticker.ts
	! grep -rnE "from ['\"](\.\./)+(render/(animation|paint)|board)/?['\"/]" src/state 2>/dev/null
	! grep -nP "from ['\"](\./(?!emitter['\"])|(\.\./)+state/(?!emitter['\"]))" src/state/sync* src/state/selection* 2>/dev/null
	! grep -nP "from ['\"](\./(?!(sync(\.svelte)?|emitter)['\"])|(\.\./)+state/(?!(sync(\.svelte)?|emitter)['\"]))" src/state/board* 2>/dev/null
	! grep -rnE "from ['\"](\.\./)+(state|board)/" src/tools 2>/dev/null
	! grep -rnE "\b(document|window|location|localStorage|setTimeout|Audio)\b" src/state 2>/dev/null
	! grep -rnE "from ['\"](\./|(\.\./)+state/)wiring(/[^'\"]*)?['\"]" src 2>/dev/null | grep -vE '^src/state/(chamber\.svelte\.ts|wiring/[^:]*):'

clean:
	rm -rf $(OUT)
