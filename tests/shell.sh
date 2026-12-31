#!/bin/sh
# Starts a test GNOME Shell, never the real one: its own D-Bus, settings, data
# and cache, all under .nested/<mode>/ (or .nested/$RUN/, to run several at once).
#
#   tests/shell.sh nested|headless              run until closed (Ctrl+C)
#   tests/shell.sh nested|headless CMD ARGS...  run CMD against it, then stop it
#
# ZIP=FILE installs that release zip instead of using the source folder.
# CMD gets $SHELL_PID and $SHELL_LOG.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" != --inside ]; then
    mode=$1
    root=$PWD/.nested/${RUN:-$mode}
    mkdir -p "$root/config" "$root/data/gnome-shell/extensions" "$root/state" "$root/cache"
    export SHELL_LOG="$root/shell.log" XDG_CONFIG_HOME="$root/config" XDG_DATA_HOME="$root/data" \
        XDG_STATE_HOME="$root/state" XDG_CACHE_HOME="$root/cache" \
        DROPTRAY_DIR="$root/DropTray" GVFS_DISABLE_FUSE=1 DROPTRAY_DEBUG="${DROPTRAY_DEBUG-1}"
    extension=$root/data/gnome-shell/extensions/droptray@dks75
    rm -rf "$extension" # a link to the source, or an unpacked zip
    if [ -n "${ZIP:-}" ]; then
        gnome-extensions install --force "$ZIP"
        # The test hooks are not in the zip.
        [ -z "$DROPTRAY_DEBUG" ] || cp droptray@dks75/lib/debug.js "$extension/lib/"
    else
        ln -s "$PWD/droptray@dks75" "$extension"
    fi
    if [ "$mode" = headless ]; then
        export DROPTRAY_HEADLESS=1 GNOME_SHELL_SESSION_MODE=user
        unset DISPLAY WAYLAND_DISPLAY XAUTHORITY
    fi
    if [ "$mode" = headless ] || [ -n "${RUN:-}" ]; then
        # Its own sockets too. Only `make nested` shares the real folder: snap
        # Firefox cannot reach any other.
        XDG_RUNTIME_DIR=$(mktemp -d)
        export XDG_RUNTIME_DIR
        # The document portal may still have its folder mounted there.
        trap 'fusermount3 -uqz "$XDG_RUNTIME_DIR/doc" || true; rm -rf "$XDG_RUNTIME_DIR"' EXIT
    else
        # GNOME's marker for "crashed while starting". Left behind by a test
        # shell, it would turn off all extensions at the next real login.
        trap 'rm -f "$XDG_RUNTIME_DIR/gnome-shell-disable-extensions"' EXIT
    fi
    dbus-run-session -- "$0" --inside "$@"
    exit
fi

shift
mode=$1
shift
display=wayland-9 # snap Firefox may only open sockets named wayland-N
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['droptray@dks75']"

if [ "$mode" = headless ]; then
    set -- "--headless --no-x11 --virtual-monitor 1400x900" "$@"
else
    export MUTTER_DEBUG_DUMMY_MODE_SPECS=1400x900
    set -- --nested "$@"
fi
flags=$1
shift
# shellcheck disable=SC2086 # flags is a list of words
gnome-shell --wayland $flags --wayland-display="$display" >"$SHELL_LOG" 2>&1 &
SHELL_PID=$!
trap 'kill $SHELL_PID 2>/dev/null; wait $SHELL_PID 2>/dev/null || true' EXIT
trap 'exit 130' INT TERM

# From here on, everything started on this bus opens inside the test shell.
unset DISPLAY
export WAYLAND_DISPLAY="$display" GDK_BACKEND=wayland SHELL_PID
dbus-update-activation-environment WAYLAND_DISPLAY GDK_BACKEND \
    XDG_CONFIG_HOME XDG_DATA_HOME XDG_STATE_HOME XDG_CACHE_HOME GVFS_DISABLE_FUSE

if ! timeout 30 gdbus wait --session org.gnome.Shell; then
    echo "gnome-shell did not start; see $SHELL_LOG" >&2
    exit 1
fi
if [ $# -gt 0 ]; then
    "$@"
else
    echo "$mode shell running (pid $SHELL_PID), log: $SHELL_LOG"
    wait $SHELL_PID
fi
