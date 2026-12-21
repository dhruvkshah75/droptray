#!/bin/sh
# Idle CPU of gnome-shell with the extension off and on: two test shells side by
# side, so both see the same 60 seconds. Leave their windows alone meanwhile.
#   tests/cpu.sh [nested|headless]
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = --measure ]; then
    [ "$2" = on ] || gsettings set org.gnome.shell enabled-extensions '[]'
    sleep 10 # let startup work settle
    active=off
    gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell \
        -m org.gnome.Shell.Extensions.GetExtensionInfo droptray@dks75 | grep -q "'state': <1.0>" && active=on
    [ "$active" = "$2" ] || { echo "FAIL: the extension is $active, expected $2"; exit 1; }
    LC_ALL=C pidstat -p "$SHELL_PID" 1 60 | awk '/^Average/ && $3 != "PID" {print $8}' >"$3"
    exit
fi

mode=${1:-nested}
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
export DROPTRAY_DEBUG=
for state in off on; do
    RUN=cpu-$state tests/shell.sh "$mode" tests/cpu.sh --measure $state "$out/$state" >"$out/$state.log" 2>&1 &
done
wait
if [ ! -s "$out/off" ] || [ ! -s "$out/on" ]; then
    grep -h FAIL "$out"/*.log >&2 || tail -n 5 "$out"/*.log >&2
    exit 1
fi
awk -v off="$(cat "$out/off")" -v on="$(cat "$out/on")" 'BEGIN {
    ok = on - off < 0.105
    printf "gnome-shell idle CPU (%s): off %.2f%%, on %.2f%%: %s\n", "'"$mode"'", off, on, ok ? "ok" : "FAIL"
    exit !ok
}'
