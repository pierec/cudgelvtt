#!/bin/sh
# Derives the shipped art from the source painting. Usage: tools/derive_art.sh
set -eu
cd "$(dirname "$0")/.."
src=spec/design/605544slsdl.jpg
out=client/src/look/art

magick "$src" -crop 1000x750+330+460 +repage -resize 768x576 -strip -quality 62 -define webp:method=6 "$out/vanitas-hero.webp"
magick "$src" -crop 520x520+760+560 +repage -resize 64x64 -strip -colors 128 -define png:compression-level=9 client/public/favicon.png
