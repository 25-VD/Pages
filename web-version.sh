#!/bin/sh
# Neue Version der Web-App:  ./web-version.sh 8
# Setzt die Nummer in alle Dateien und an alle Adressen (app.js?v=8), damit kein Browser alte und neue Teile mischt.
set -e
cd "$(dirname "$0")/docs"
old=$(sed -n 's/.*APP_VERSION = "\([0-9]*\)".*/\1/p' app.js)
new=$1
case "$new" in ''|*[!0-9]*) echo "Jetzt: Version $old. Aufruf: ./web-version.sh $((old + 1))"; exit 1;; esac
for f in index.html ./*.js vendor/pdfjs/pdf.worker.entry.mjs; do
  sed -i.bak -e "s/?v=$old\([^0-9]\)/?v=$new\1/g" -e "s/VERSION = \"$old\"/VERSION = \"$new\"/" -e "s/WANT = \"$old\"/WANT = \"$new\"/" "$f"
  rm "$f.bak"
done
echo "Version $old → $new"
