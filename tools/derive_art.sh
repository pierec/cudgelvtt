#!/bin/sh
# Derives the shipped art from the tracked source scans. Usage: tools/derive_art.sh
set -eu
cd "$(dirname "$0")/.."
src=spec/design/605544slsdl.jpg
out=client/src/look/art

magick "$src" -crop 1000x750+330+460 +repage -resize 768x576 -strip -quality 62 -define webp:method=6 "$out/vanitas-hero.webp"
magick "$src" -crop 520x520+760+560 +repage -resize 64x64 -strip -colors 128 -define png:compression-level=9 client/public/favicon.png

rivers=spec/design/threshold-rivers

magick "$rivers/left-01-open-book.png" -crop 840x1400+349+140 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-01-open-book.webp"
magick "$rivers/left-02-warning-to-children.png" -crop 720x1200+254+11 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-02-warning-to-children.webp"
magick "$rivers/left-03-princess-labam.png" -crop 1248x2080+196+120 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-03-princess-labam.webp"
magick "$rivers/left-04-sea-monster.png" -crop 768x1280+396+55 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-04-sea-monster.webp"
magick "$rivers/left-05-dragons-teeth.png" -crop 1236x2060+218+80 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-05-dragons-teeth.webp"
magick "$rivers/left-06-lion-man-thorns.png" -crop 852x1420+307+31 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-left-06-lion-man-thorns.webp"
magick "$rivers/right-01-cauldron.png" -crop 672x1120+424+80 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-01-cauldron.webp"
magick "$rivers/right-02-golden-bird.png" -crop 1320x2200+238+40 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-02-golden-bird.webp"
magick "$rivers/right-03-swan-maidens.png" -crop 1200x2000+214+10 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-03-swan-maidens.webp"
magick "$rivers/right-04-hasan-rejoins-wife.png" -crop 1236x2060+192+3 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-04-hasan-rejoins-wife.webp"
magick "$rivers/right-05-dark-doorway.png" -crop 1152x1920+480+3 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-05-dark-doorway.webp"
magick "$rivers/right-06-aladdin-genie.png" -crop 1632x2720+240+80 +repage -resize 720x1200 -strip -quality 62 -define webp:method=6 "$out/river-right-06-aladdin-genie.webp"
