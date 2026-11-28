#!/bin/sh
# Prints the version this tree builds as: VERSION alone at its release tag on a clean tree,
# otherwise VERSION with the commit and any uncommitted changes as semver build metadata.
# The README screenshots never reach the binary, so retaking them leaves the tree clean.
# Without VERSION it prints "dev"; without git, VERSION alone.
cd "$(dirname "$0")/.."

version=$(tr -d '[:space:]' 2>/dev/null < VERSION)
if [ -z "$version" ]; then
	echo dev
	exit 0
fi

commit=$(git rev-parse --short HEAD 2>/dev/null) || {
	echo "$version"
	exit 0
}

tagged=$(git rev-parse -q --verify "refs/tags/v$version^{commit}" 2>/dev/null)
dirty=$(git status --porcelain -- . ':(exclude)doc/screenshots' 2>/dev/null)

if [ -z "$dirty" ] && [ "$tagged" = "$(git rev-parse HEAD)" ]; then
	echo "$version"
elif [ -z "$dirty" ]; then
	echo "$version+$commit"
else
	echo "$version+$commit.dirty"
fi
