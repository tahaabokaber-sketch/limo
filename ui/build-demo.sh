#!/bin/sh
# يبني نسخة العرض التجريبي الثابتة (GitHub Pages) في ui/dist-demo. لا يمس حزمة الإنتاج.
set -e
cd "$(dirname "$0")"
npx vite build -c vite.config.demo.js
cd dist-demo && mv index-demo.html index.html
for f in icon-192.png icon-512.png apple-touch-icon.png manifest.webmanifest; do cp ../../app/public/$f .; done
sed -i 's#<link rel="canonical"[^>]*>##' index.html
touch .nojekyll
