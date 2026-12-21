# CLAUDE.md - DropTray

Work plan: `docs/PLAN.md`. Do only the checkpoint you are asked for.

## High priority: lightweight and smooth
Zero CPU when not dragging: event-driven only, no polling or repeating timers. The extension runs on the desktop's main thread, so it does only tiny O(1) work; all file/image work goes to the shelf app, which exits when idle.
Measure CPU before and after every change; any rise in idle CPU or any stutter is a bug.

## Testing
- Never test in the real session. Use a nested shell: `dbus-run-session -- gnome-shell --devkit --wayland` (GNOME 49+) or `--nested --wayland` (46–48).
- In the nested shell, measure gnome-shell CPU for 60 s idle with the extension off vs on (`pidstat -p <pid> 1 60`); they must match. The hidden shelf app must show 0.0% CPU.
- `make test` (unit tests for the pure shake detector) must pass before every commit; include the CPU numbers in the commit message.

## Commits 
- On meaningful checkpoints make commits on github with respect to this project
