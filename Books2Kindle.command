#!/bin/zsh
# Doppelklick im Finder startet Books2Kindle im Terminal.
cd "$(dirname "$0")"
if ! command -v python3 >/dev/null 2>&1 || ! python3 -c "" >/dev/null 2>&1; then
  echo "Python 3 fehlt. Es öffnet sich gleich die Installation der Apple-Entwicklerwerkzeuge."
  echo "Danach diese Datei einfach noch einmal doppelklicken."
  xcode-select --install
  read -k1 "?Taste drücken zum Schließen …"; exit 1
fi
python3 ./books2kindle.py "$@"
echo; read -k1 "?Fertig – Taste drücken zum Schließen …"
