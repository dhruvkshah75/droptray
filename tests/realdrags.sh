#!/bin/sh
# Opens Files, Chrome and snap Firefox in the nested shell for real drags by hand
# (`make drags`), with sample files and throwaway browser profiles. Files takes
# about 25 seconds: the desktop portal is slow to start here. Close the nested
# window to finish; the mimetypes of every drag are then printed.
set -eu
profiles=$HOME/snap/firefox/common/droptray-test # snap Firefox can only use a folder of its own
sample=$PWD/.nested/sample
page=https://www.wikipedia.org
mkdir -p "$profiles/firefox" "$sample"
trap 'rm -rf "$profiles"' EXIT
echo one >"$sample/one.txt"
echo two >"$sample/two.txt"

nautilus --new-window "$sample" >/dev/null 2>&1 &
google-chrome --no-first-run --no-default-browser-check --password-store=basic \
    --user-data-dir="$XDG_CONFIG_HOME/chrome-test" "$page" >/dev/null 2>&1 &
# A snap wants a systemd scope of its own, which it cannot ask for on this private bus.
systemd-run --user --scope --quiet --unit="snap.firefox.firefox-$(cat /proc/sys/kernel/random/uuid)" \
    firefox --no-remote --profile "$profiles/firefox" "$page" >/dev/null 2>&1 &
firefox=$!

tail --pid="$SHELL_PID" -f /dev/null
# Firefox saves its profile while closing, so deleting that must wait.
timeout 15 tail --pid="$firefox" -f /dev/null || true
grep 'DropTray: enter' "$SHELL_LOG" || echo 'No drags were seen.'
