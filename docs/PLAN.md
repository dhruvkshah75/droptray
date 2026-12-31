# DropTray plan

## How to use this file
1. Read `CLAUDE.md`, then all of "Shared facts" and "Contracts", then only your checkpoint.
2. Check the status table. If the previous checkpoint is not done, stop and say so.
3. Work in a build → test → fix loop until every "Done when" item passes.
4. Commit small steps to `main` with the CPU numbers in the message. Push to `origin` once the checkpoint is done (see "Commits" in `CLAUDE.md`).
5. Finish by updating the status table and adding anything surprising to "Notes for later sessions".

| # | Checkpoint | Status |
|---|---|---|
| 1 | Skeleton, test rig, drag detection | done |
| 2 | Tray window appears mid-drag, takes a drop, gives it back | done (real drags by hand still to do) |
| 3 | Many trays: storage, top-bar menu, drag picker, browser images | done (real drags by hand still to do) |
| 4 | Tray UI | done (real drags by hand still to do) |
| 5 | Triggers, shortcut, settings, release | done (manual checklist in the real session still to do) |
| 6 | Resizing, copy and paste, adding files, a new look and icon | done (try by hand: resizing, a real screenshot pasted) |

## Goal
A drop tray for files on GNOME 46, Ubuntu 24.04, Wayland. The aim is that it works well on Dhruv's machine; other versions come later. Lightweight and smooth beats every feature.

## Shared facts (checked on this machine or in mutter 46.2 source)

**Drag signals**
- `global.backend.get_dnd()` emits `dnd-enter`, `dnd-position-change(x, y)` and `dnd-leave` for every Wayland drag, including text and browser tabs.
- They do not say what is dragged. Inside `dnd-enter`, call `global.display.get_selection().get_mimetypes(Meta.SelectionType.SELECTION_DND)`; it is already filled in for Wayland apps.
- For X11 apps the list may arrive late (not checked). If it is empty, re-check once on the selection's `owner-changed`.
- `dnd-leave` fires for both a drop and a cancel, and does not say which.
- Releasing over anything drawn by the shell cancels the drag. Only app windows can take a drop.

**Tray windows**
- A new Wayland window takes focus when it appears, so the extension must hand focus back. One that opens during a drag gets the focus only when the drag ends, just before `dnd-leave`.
- The shell animates new windows from opacity 0 to 255, which would undo our hiding. Call `Main.wm.skipNextEffect(actor)` in `window-created`.
- Spawn with `Meta.WaylandClient.new(global.context, launcher)` then `.spawnv(global.display, argv)`. This gives `owns_window(win)` (more reliable than `get_pid()`) and `hide_from_window_list(win)`, which removes the window from Alt+Tab and the overview.
- Do not use `make_dock()`. Dock windows cannot be moved by the user and do not take focus on click, which breaks renaming.
- Hiding a GTK window destroys its mutter window, so each show triggers `window-created` again.
- Working example of this pattern: `/usr/share/gnome-shell/extensions/ding@rastersoft.com/`.

**Toolkit**: GJS 1.80, GTK 4.14.5, libadwaita 1.5 (no `Adw.WrapBox`). `Gdk.FileList.new_from_array()` works. The PDF thumbnailer (evince) is installed.

**Reuse from `/home/dhruv/stash`** (Dhruv's own extension; copy the approach and keep the style):
- `Makefile`: `schemas`, `install`, `pack`, `test`, `nested`, `logs`, with nested data isolated in `.nested/`
- `stash@dks75/lib/safe.js`: `guard()` around every callback, so nothing throws into the shell
- `stash@dks75/lib/debug.js`, `debugKeyboard.js`: test-only D-Bus hooks, loaded by an environment variable and left out by `make pack`

## Contracts (do not change without updating this file)

**Files**
```
droptray@dks75/
  metadata.json  extension.js  prefs.js  schemas/  icons/
  lib/   safe.js  iface.js  triggers.js*  dragWatcher.js  trayProcess.js
         trayWindows.js  indicator.js  debug.js (test only)
  tray/  main.js  store.js*  importer.js  thumbs.js  fileCell.js  trayWindow.js  picker.js  style.css
tests/   *.test.js  dragsource.js  droptarget.js  drive.js  cpu.sh  shell.sh  realdrags.sh
```
`*` = pure logic with no shell or GTK imports, unit-tested with `gjs -m`. `lib/iface.js` holds the D-Bus XML and is imported by both processes.

**D-Bus** name and interface `io.github.dhruvkshah75.DropTray`, path `/io/github/dhruvkshah75/DropTray`:

| Member | Signature | Meaning |
|---|---|---|
| `ShowTray(id, x, y)` | `sii` | `-1,-1` means "extension decides"; an empty id means the first tray, made if there is none |
| `OfferTray(id)` | `s` | shows a tray folded up for the drag in progress |
| `GrabTray(id, held)` | `sb` | the user took hold of the window to move or resize it, or let go |
| `HideTray(id)` | `s` | |
| `ListTrays()` | → `a(sssu)` | id, name, colour, item count |
| `NewTray(name)` | `s` → `s` | returns id; empty name means "Tray N" |
| `ShowPicker(x, y)` | `ii` | list of drop targets shown during a drag; replaces an offered tray |
| `EndDrag()` | – | sent after every file drag: closes the picker, and an offered tray that got nothing |
| signal `TraysChanged` | `a(sssu)` | sent after any change |
| signal `TrayUsed` | `s` | sent on show and on drop |

**Window title** is how the extension identifies and places a window: `droptray:tray:<id>:<x>,<y>` or `droptray:picker::<x>,<y>`. A tray offered for a drag has `drag` in place of the position, and `kept` once something was dropped into it. Set a readable accessible label separately.

**Show sequence** (extension):
1. `window-created` and `owns_window`: `skipNextEffect`, opacity 0, `hide_from_window_list`.
2. Actor `first-frame`: read the title, compute the position from `get_frame_rect()`, then `move_frame`, `make_above`, `raise`, `get_allocation_box()` (forces the layout), opacity 255.
3. If the tray gets focus before step 2, or at any time during a drag, give it back to the last window focused outside the tray.

**Storage**: `~/.local/share/droptray/trays.json`
`{version: 1, trays: [{id, name, colour, expanded, size?, items: [{uri, added}]}]}`; `size` is `[width, height]` once the user has resized the tray
- Written only by the tray app, asynchronously and atomically. If it cannot be parsed, rename it to `trays.json.broken-<time>` and start empty; never overwrite it.
- The extension reads it once in `enable()` (async) so the menu opens instantly without starting the app, then follows `TraysChanged`.

**Performance rules**
- No repeating timers. One-shot timers only, each removed in `disable()` or on cancel.
- `dnd-position-change` does fixed work: a few comparisons, no allocation, no D-Bus, no logging outside debug mode.
- The app exits 5 minutes after the last window hides, and never while a window is visible.

## Testing rules
- **Hands-on and CPU:** `make nested` (`gnome-shell --nested --wayland`, isolated as in stash).
- **Real drags by hand:** `make drags` is `make nested` with Files, Chrome and snap Firefox already open.
- **Scripted drags:** `make drive` runs the parts of `tests/drive.js` side by side in headless shells (`gnome-shell --headless --wayland --virtual-monitor 1400x900`). Never script the pointer in `--nested`: on GNOME 46 it goes through XTest and can click in the real session.
- **CPU:** `make cpu` runs `pidstat -p <pid> 1 60` idle in two nested shells side by side, extension off and on, and prints both. Leave the two windows alone while it runs. Pass = difference ≤ 0.1 percentage points. A hidden tray app must show 0.0%.
- `make test` passes before every commit.
- Scripted drags do not replace real ones. List what Dhruv should try by hand at the end of each checkpoint.

---

## Checkpoint 1: Skeleton, test rig, drag detection
**Outcome:** the extension loads, recognises file drags, ignores all others, and can be tested without a person.

**Build**
- Extension skeleton, `metadata.json` (`"shell-version": ["46"]`), empty schema, `Makefile`, `.gitignore`, `safe.js`.
- `triggers.js`: `isFileDrag(mimetypes)`. Starting rule: true for `application/vnd.portal.*`, `image/*` or `application/octet-stream;name=*` (a Chrome image); true for `text/uri-list` unless `text/x-moz-url` is also there (that is a link).
- `dragWatcher.js`: wraps the three signals into one drag session (start time, position, `isFile`) and logs enter and leave in debug mode.
- `debug.js`, only when `DROPTRAY_DEBUG=1`: D-Bus `Pointer(steps)` using a Clutter virtual pointer, `Windows()` (title, frame, focused, in Alt+Tab), `State()`, `Shot(path)`.
- `tests/dragsource.js` (GTK4 window offering files, text, a link or image bytes, chosen by argument), `tests/drive.js` (runs a scripted drag), `tests/cpu.sh`.

**Do first:** prove that headless mode starts and a scripted drag fires `dnd-enter`. If it cannot work, tell Dhruv before building on it; the fallback is manual drags in `make nested`.

**Done when**
- Scripted file drag logs enter → positions → leave with `isFile: true`; text and link drags give `false`.
- Mimetype lists from real drags out of Files, Firefox (snap) and Chrome are saved as test fixtures. Dhruv does these drags in `make nested`; until then, say they are missing.
- Enabling and disabling 10 times leaves no errors and no leftover signal handlers.
- `make test` and `make cpu` pass.

**Not here:** any window, indicator or setting.

## Checkpoint 2: Tray window appears mid-drag, takes a drop, gives it back
**Outcome:** the riskiest part works. A plain window appears during a drag without flicker or focus theft, accepts files, and lets them be dragged out.

**Build**
- `iface.js`; `trayProcess.js` (spawn on a file `dnd-enter`, D-Bus proxy, respawn after a crash only on next use, stop in `disable()`); `trayWindows.js` (the show sequence above).
- `tray/main.js`: `Adw.Application`, D-Bus methods for one fixed tray `default`, 5-minute exit timer.
- `trayWindow.js`: undecorated window listing file names, a drop target for `Gdk.FileList`, and a drag source offering a `Gdk.FileList`. Items stay after dragging out.
- `triggers.js`: `placeNear(pointer, size, workArea)`. Offset 48 px down-right; flip to the other side near an edge; always fully on screen.
- `tests/droptarget.js`: prints the files it receives.
- For now, show the tray on every file drag (checkpoint 5 replaces this). Ignore drags that start inside a tray window.

**Done when** (scripted)
- Drag 3 files from the test source to the tray: it receives exactly those 3. Drag one on to `droptarget.js`: it receives the same path.
- Focused window is the same before and after the tray appears. The tray is absent from Alt+Tab and the overview.
- Screenshots across the show sequence never catch the tray at a wrong position.
- Killing the tray app mid-drag causes no shell error, and the next drag works.
- Cold and warm time from `dnd-enter` to visible is measured and written in Notes.
- The hidden app shows 0.0% CPU and exits after its timeout (use a short one via an environment variable in tests).

**By hand:** drag from Files to the tray, then from the tray to Files, Chrome, snap Firefox, VS Code and a terminal.

**Not here:** styling, several trays, saving to disk.

## Checkpoint 3: Many trays, storage, top-bar menu, drag picker, browser images
**Outcome:** named trays that survive a restart and can be reached from the top bar, with or without a drag.

**Build**
- `store.js`: create, rename, recolour, delete, add items (no duplicates within a tray), remove items; load and save per the contract. Colours: `yellow pink blue green purple orange`; new trays take the next one.
- `indicator.js`: top-bar icon and menu listing each tray with a colour dot and count, plus "+ New tray". Clicking a tray shows it. "+ New tray" shows the new tray focused, ready for its name.
- Drag hover: cache the icon's rectangle at `dnd-enter`; after 400 ms inside it, call `ShowPicker` just below the icon.
- `picker.js`: small tray-app window with one drop target per tray plus "+ New tray". Dropping adds the files, then closes it. The extension calls `HidePicker` when the drag ends elsewhere.
- `importer.js`, deciding what a drop contains:
  1. Local files: store a reference. Files under `/run/user/` (sandbox paths that disappear) are copied instead.
  2. Raw `image/*` data: save the original bytes.
  3. An `http(s)` or `data:` URL whose content is an image: fetch with async Gio, limit 100 MB. Refuse anything else with a short message in the tray.

  Saved files go to `~/DropTray/<tray name>/`. Clean both tray and file names (no `/`, no leading dot, never empty) and never overwrite: use `name (2).png`.
- Minimal rename, colour and delete controls. Deleting a non-empty tray asks first. Renaming a tray does not move files already saved.

**Done when**
- Unit tests cover the store (including a corrupt file and duplicates) and name cleaning (`../x`, `.hidden`, empty, very long, existing name).
- Scripted: create 3 trays, drop onto the second through the picker, restart the shell, and all trays and items are still there.
- The menu opens with correct counts while the tray app is not running.
- Image bytes and an image URL each become a real file with the right extension; an HTML URL is refused.
- `make test` and `make cpu` pass.

**By hand:** drag an image from snap Firefox and from Chrome into a tray.

**Not here:** final styling, thumbnails, auto-appear settings.

## Checkpoint 4: Tray UI
**Outcome:** each tray looks like a tray you drop things into, showing its files, each with a small preview you can recognise at a glance.

**Look** (Dhruv changed this during the checkpoint: a tray, not a sticky note, and no colours)
- A tray seen from above: a rim around a sunken well where the files lie, and a lip in front with the name, count and buttons. Plain and neutral: it follows the light or dark theme and has no colours of its own.
- **Expanded:** 300 px wide, 200–480 px tall, then it scrolls. Lip: tray name (click to rename), then "6 items · 14.2 MB". In the well, 3 columns of 80 px previews with a two-line name, size and a type badge such as `PDF`.
- **Collapsed:** 220 px wide: up to 4 previews of 32 px in a shallow well, then "+N", and the lip. Each preview can be dragged out by itself. It still accepts drops.
- **Empty:** a tray icon and "Drop files here". While files are dragged over it, the well darkens and gets an outline.
- Tray colours stay in `trays.json` and on D-Bus (checkpoint 3's contract), but nothing shows them any more.

**Build**
- `Gtk.GridView` with `Gtk.MultiSelection` over a `Gio.ListStore`; all styling in `tray/style.css`.
- `thumbs.js`, async only: `query_info_async` for `thumbnail::path`, size, type and icon. For an image without a cached thumbnail, load it scaled with `GdkPixbuf.Pixbuf.new_from_stream_at_scale_async` (skip above 50 MB). Everything else, including PDFs without a cached thumbnail, shows its type icon.
- Item actions on hover and by right-click: open (`Gtk.FileLauncher`), show in Files (`open_containing_folder`), remove. Resting 400 ms shows a 320 px preview.
- Dragging a selected item drags the whole selection. Dragging the count on the lip drags everything.
- Lip buttons: new tray, collapse, delete, hide. Drag the lip to move the window (`Gtk.WindowHandle`).
- Missing files: greyed preview, struck-through name, "Missing" badge, only "remove" offered, left out of drags. Checked when the tray is shown and when an item is used.
- Keyboard: arrows, Enter opens, Delete removes, Ctrl+A selects all, Escape hides. Every button has an accessible label.
- Animations of 150 ms on collapse, expand, add and remove. None that loop; none when the system has animations off.

**Done when**
- Screenshots of every state (expanded, collapsed, empty, drag-over, missing, light and dark) are reviewed and sent to Dhruv.
- A tray with 200 images scrolls smoothly and opening it never blocks the app; memory use is written in Notes.
- Scripted: select 3 items and drag them out, target receives 3; drag the count on the lip, target receives all.
- Deleting a file on disk and showing the tray again marks it missing.
- A visible, untouched tray shows 0.0% CPU. `make test` and `make cpu` pass.

**Not here:** new triggers or settings.

## Checkpoint 5: Triggers, shortcut, settings, release
**Outcome:** complete, configurable, documented, and ready for Dhruv to install in the real session.

**Build**
- `triggers.js`: shake detector `push(x, timeMs) → bool`. At least 3 direction reversals within 400 ms, each leg at least 40 px. Fixed-size state.
- Auto-appear: one-shot 300 ms timer from a file `dnd-enter`; shows the last-used tray collapsed near the pointer. Replaces checkpoint 2's "always show".
- When the drag ends: if the pointer is not over the tray, hide it. Never hide a tray the user had already opened, or one they dropped into.
- Shortcut through `Main.wm.addKeybinding` toggles the last-used tray.
- Remember each tray's position when it hides; restore it for menu and shortcut opens, moved on screen if monitors changed.
- Settings and `prefs.js` (libadwaita):

| Key | Default |
|---|---|
| `trigger-mode` | `auto` (or `shake`, `indicator`; the indicator always works) |
| `auto-delay-ms` | 300 |
| `shake-reversals`, `shake-window-ms`, `shake-min-leg` | 3, 400, 40 |
| `toggle-shortcut` | `['<Super>z']` |
| `last-tray`, `positions` | internal |

- `README.md`, with `docs/icon.svg` at the top: what it does, "supports GNOME 46 at this point", install by `make install` and by zip, **log out and back in after installing on Wayland**, and the manual checklist below.
- `make pack` builds a zip without `debug.js` or tests.

**Done when**
- Unit tests for shake: real shake, slow wiggle, short legs, straight fast move, vertical shake. For auto-appear: a drag shorter than the delay shows nothing.
- Scripted: each trigger mode shows the tray only when it should; dropping elsewhere hides it; settings apply without a reload.
- The zip installs and runs in a clean `.nested/`. `disable()` leaves no timers, keybinding, process or D-Bus name.
- Full CPU run: off vs on, app hidden, tray visible, and during a 10-second continuous drag. Numbers go in the README.

**Manual checklist (Dhruv, real session, after logging out and in)**
1. Drag from Files, the desktop, Chrome and snap Firefox into a tray.
2. Drag one, several and all items out to Files, a browser upload field, a terminal and VS Code.
3. Shake; hover the top-bar icon; press the shortcut.
4. Type in an editor while a tray appears: no lost keystrokes, no flicker.
5. Second monitor, and a full-screen app.
6. Log out and in: trays, items and positions are back.
7. Lock and unlock: nothing breaks.

## Checkpoint 6: Resizing, copy and paste, adding files, a new look and icon
**Outcome** (asked for by Dhruv on 2026-12-31): a tray can be made any size, takes a screenshot straight from the clipboard, is simpler, and looks like a real object.

- **Size:** drag any edge or corner; the files flow into more columns. A tray is as large as its files need (300 px wide) until it is resized, and keeps its own size from then on. Folded up it is always 220 px wide.
- **Clipboard:** Ctrl+V takes files, or an image, saved as `Pasted <date> <time>.png` in `~/DropTray/<tray>/`. Ctrl+C copies the selected files.
- **Lip:** `+` opens a file window, "more" has paste, fold up, new tray and delete, `×` hides. A file has one button, remove; open, show in Files and copy are in its right-click menu. Type badges and sizes are gone; the tooltip has the size.
- **Look:** a moulded rim lit from the top, a well lined with felt (`tray/felt.png`, a 128 px tile), photos as prints with a white border. Still no colours of its own except the desktop's accent for selection and drops.
- **Icon:** `icons/droptray-symbolic.svg` for the top bar: a page, seen from the front, going into an open tray. It must not look like Stash's (flat lines over a box), which is in the same top bar. `docs/icon.svg` is in colour.

## Later, not now
GNOME 47–50 (49 replaces `Meta.WaylandClient.spawnv` with `new_subprocess`, and moves `hide_from_window_list` to `Meta.Window`), publishing to extensions.gnome.org, plain text, removing items after dragging out, live watching for moved files.

## Notes for later sessions
(Add measurements, surprises and decisions here, with the checkpoint number.)

**Checkpoint 1**
- Scripted drags in headless mode work: `dnd-enter`, positions and `dnd-leave` all fire, and the mimetypes are already filled in at `dnd-enter`. The full `make drive` takes about 8 s and passed 16 times in a row, four at a time.
- Idle CPU (nested, 60 s): off 0.43% / on 0.45%, then off 0.30% / on 0.22%. So the noise between shells is about 0.1 points.
- Real drags recorded: two files from Files, and an image, a link and a tab from both Firefox and Chrome. Files offers only `text/uri-list` and text here, no portal types. A Chrome image has no `image/*` and no `text/uri-list`: only `application/octet-stream;name="photo.jpg"`, `text/html`, `text/x-moz-url` and text, so the importer in checkpoint 3 must read one of those.
- To record more real drags: `make drags`, then copy the `DropTray: enter` lists into `REAL` in `tests/triggers.test.js`. The next `make drags` or `make nested` overwrites the log.
- The X11 path (mimetypes arriving late, re-check on `owner-changed`) is written but not tested: headless runs without Xwayland.
- `tests/shell.sh MODE CMD...` runs a command against a fresh shell and stops it. Set `RUN=<name>` to run several headless ones at once.
- Scripted input: create the virtual pointer before the app opens, or the app misses the first press. Do not press just because a window has focus; `dragsource.js` adds `:ready` to its title once it sees the pointer.
- The shell starts in the overview and ignores a request to leave it that comes too early; `drive.js` waits for it.
- A test shell sharing `/run/user/1000` also shares GNOME's `gnome-shell-disable-extensions` crash marker, which can turn off extensions at the next real login. Headless and CPU runs use a private runtime folder; `make nested` removes the marker on exit.
- Snap Firefox can only open Wayland sockets named `wayland-N` (hence `wayland-9`) and needs a systemd scope, so its dock icon does nothing in the nested shell. Use `make drags`.
- In the nested shell the first portal app (Files, for example) takes about 25 s to open, because the desktop portal times out waiting for the keyring. In checkpoint 2, do not mistake this for a slow tray app.

**Checkpoint 2**
- From `dnd-enter` to the first painted frame (headless): 350–430 ms for the very first start, about 160 ms for later cold starts, 4–6 ms when the app is already running. Starting the app blocks the shell once for about 10 ms.
- Focus comes back without a painted flicker: the debug hook `State().frames` logs what every paint is about to draw (position, focus), and no frame had the tray focused or out of place.
- Call `launcher.close()` after `spawnv()`. The launcher keeps a copy of the app's Wayland socket, so without it the window of a killed app stays on screen until garbage collection.
- `GObject.Value.set_boxed()` silently stores null for a `Gdk.FileList` in GJS 1.80. Use `Gdk.ContentProvider.new_for_value(list)`.
- `get_tab_list(NORMAL_ALL)` still lists the tray; the shell's switcher filters on `skip_taskbar`, and so does our debug hook.
- The 5-minute exit is GApplication's own `inactivity_timeout`: hiding a tray calls `remove_window()`, showing it calls `add_window()`. No timer of ours.
- Until storage exists (checkpoint 3), the app exiting, crashing or being disabled forgets the files in the tray. Only files with a local path are accepted.
- A tray stays open until Escape (click it first) or `HideTray`; checkpoint 5 hides it when the drag ends elsewhere. An open tray does not move when a new drag starts.
- Memory of the app with a tray open: 166 MB with GTK's default renderer, 65 MB with `GSK_RENDERER=cairo`. Not switched; decide in checkpoint 4, when scrolling 200 previews can be judged.
- `make drive` runs `drive-drags`, `drive-tray` and `drive-idle` in parallel (about 25 s); output of the shells is in `.nested/drive-*/shell.log`.
- "Attempting to call back into JSAPI during the sweeping phase" in a test shell's log after "Shutting down GNOME Shell" is harmless: the Wayland client is collected while the shell exits.

**Checkpoint 3**
- Idle CPU (nested, 60 s): off 0.22% / on 0.27%. Drag start to visible tray: cold 390, 184, 181 ms, warm 5–6 ms, so many trays and storage cost next to nothing.
- For now every file drag shows the last tray used since login, or the first one. Checkpoint 5 keeps `last-tray` in the settings.
- Tests save to `.nested/<run>/DropTray` (`DROPTRAY_DIR`, set in `tests/shell.sh`), never to the real `~/DropTray`. `make drive` clears the trays of the last run first.
- `HidePicker` is called at the end of every file drag, also one that ends in a drop on the picker. The app first calls `display.sync()`, so that a drop already sent over Wayland is handled before the picker goes.
- A real image drag out of Chrome (headless, scripted) arrives byte for byte under its own name, from `application/octet-stream;name=`.
- Firefox, not tested yet: as far as we know it re-encodes a dragged image into each `image/*` type it lists, so those bytes are not the original. We take `image/png` (lossless, but a photo gets bigger and an animation loses its movement). The original is only at the URL in `application/x-moz-file-promise-url`.
- The menu, popovers and dialogs of a tray are windows of the app too, so `window-created` fires for them. `trayWindows.js` leaves alone anything whose title does not start with `droptray:`.
- Setting `css_classes` in a constructor drops GTK's own `background` class and makes the window see-through. With `background` and no decorations, round corners come out black. Checkpoint 4 wants 4 px corners, so it must paint the paper on a child instead.
- `ListBox.remove_all()` also removes the placeholder. `GLib.Bytes` is sliced with `bytes.new_from_bytes(offset, length)`.
- GJS prints a `Gio.UnixInputStream has been moved` warning once when a drop is read; harmless, and `drive.js` skips it.
- Disabling the extension (the lock screen does that too) kills the app, so a download or copy running at that moment is lost and may leave part of a file in `~/DropTray`.

**Checkpoint 4**
- Idle CPU (nested, 60 s): off 0.37% / on 0.35%. A visible tray at rest: 0 ticks in 5 s, once the one garbage collection a few seconds after the last action is over. Hidden app: still 0.
- Drag start to visible tray: cold 504, 218, 213 ms, warm 6–10 ms (checkpoint 3: 390, 184, 181 and 5–6). The richer window costs about 35 ms cold, about 2 ms warm.
- 200 images (`make drive-many`): opening a tray of them pauses the app's main loop once for 120–145 ms (making about 90 cells); after that only thumbnails load, in threads. Scrolling: longest pause 10–12 ms.
- Renderer: kept GTK's default (GPU). Memory with 200 images after scrolling: 248 MB (117 MB its own) vs 140 MB (82 MB) with `GSK_RENDERER=cairo`, but cairo took 1080 ms of CPU for the same scroll against 810 ms, with equal pauses. The app exits 5 minutes after its last tray hides, so the memory is held only while in use.
- `Adw.Window` with `resizable: false` and no header bar gives rounded corners, a shadow and a window exactly as large as its content (expand, fold and the 200–480 px height come from that). Mutter's frame rect leaves the shadow out, so placement is unchanged; the debug hook and `drive.js` now allow for the shadow.
- A window hidden and shown again within about 100 ms comes back empty: GTK reuses the Wayland surface, and Mutter's clean-up of the old window takes its content. This was already so in checkpoint 3. Unrealizing on hide makes it worse. Tests wait 150 ms after hiding. Checkpoint 5's shortcut (a held key repeats) must not toggle faster than that.
- Never hold JS references to the grid's own children (`[...gridView]`, `get_focus_child()`): when collected, GTK runs `unbind` during garbage collection. Cells are kept in a set of our own, from `setup` to `teardown`.
- Moving one shared button box between cells as they are recycled crashed GTK (SIGSEGV while scrolling). Each cell now makes its own buttons on first hover, shown and hidden by CSS only.
- `Gtk.WindowHandle` takes any drag inside it as a window move, even with a `DragSource` in the capture phase. The count is an overlay on top of the handle, not inside it.
- The preview is GTK's own tooltip, so it shows after 500 ms (GTK's fixed delay, not 400). `Tooltip.set_tip_area` turns it off whenever the pointer is outside that area, so it is not used; the file buttons sit at the top of the picture, where the preview does not cover them.
- `Gtk.EditableLabel` has no ellipsize property; its label (first page of its stack) is set to ellipsize so that a long name does not widen the tray.
- A tray opened by "New tray" on another tray takes the focus: `trayWindows.js` gives the focus back only when no tray had it (or during a drag).
- `make drive` has two more parts, `looks` (every state, with screenshots in `.nested/drive-looks/`) and `many` (200 images), and runs 4 at a time: 7 at once made start-up checks flaky.

**Checkpoint 5**
- Idle CPU (nested, 60 s): off 0.27% / on 0.22%. Dragging for 10 s (headless): text, which we ignore, 15.4%; files, with the tray up, 15.7%, tray app 0.0%. A tray open at rest: shell 0.1%, tray app 0.0%.
- From the end of the auto-appear delay to a visible tray: cold 408, 220, 202 ms, warm 7–9 ms (as in checkpoint 4).
- Settings are read at the start of each drag, so there is nothing to keep in step and changes apply at once.
- `Gtk.EditableLabel` has a text drag source on its label and a text drop target. Unnoticed since checkpoint 4, they lost files dropped on the tray's name and sometimes turned moving the tray into dragging its name (7 of 12 runs right after a rename). `trayWindow.js` removes both.
- `hexpand` spreads from a child to its parents unless the parent sets it itself. That gave a folded tray with one picture 190 px of height instead of about 121.
- `make drive-zip` installs the packed zip into an empty test shell (`ZIP=` in `tests/shell.sh`) and runs the trigger tests on it. `make drive-cpu` measures drags and an open tray.
- The at-rest check of `drive-looks` can show 1–2 ticks when four or more shells run at once; alone it is 0.
- `inhibit_system_shortcuts()` in the settings window makes the shell ask for permission first, so it is not used: a shortcut the desktop already uses simply cannot be picked.
- A tray offered during a drag unfolds once something is dropped into it. Before, it stayed folded, where only the count could be dragged: that made taking everything the default. A tray that was folded up by hand stays folded. CPU, old and new version side by side, two runs: dragging files 16.2 and 16.3% / 15.6 and 16.7%, tray app 0.1% in all; idle off 0.28% / on 0.28%.
- Not tested: a second monitor and full-screen apps (headless has one monitor), the shake by hand.
- The recording in `docs/` was made in a headless shell with real Files and Chrome: one screenshot per pointer step, played at 20 fps, so its speed is not a measurement.

**Checkpoint 6**
- Which size is the user's cannot be told inside the app: the desktop sometimes repeats an old size after ours (with the focus, for example). The extension sees `grab-op-begin` and `grab-op-end` and calls `GrabTray`; any other unexpected size is corrected, at most 5 times.
- A window that can be resized is tiled to half the screen when it is moved to an edge (GNOME's `edge-tiling`; Ubuntu's tiling assistant turns that off, and skips windows that are not in the window list). So the tray is `resizable: false` while the pointer is on its lip. New limits only reach the desktop with the next drawn frame, which is why the grip on the lip brightens under the pointer: do not remove that without a replacement.
- `Gtk.GridView` makes cells for `max_columns` × about 30 rows, whatever fits. With `max_columns: 24` opening 200 images took 355 ms; it now follows the width.
- `window.get_focus()` can return one of the grid's own children, with the crash risk from checkpoint 4. Focus left on a widget in a hidden page swallows all keys, so it is cleared when the page changes.
- A `Gtk.FileDialog` goes through the desktop portal here; the files come back with their real paths.
- Idle CPU (nested, 60 s): off 0.30% / on 0.27%. Dragging for 10 s: text 15.6%, files 17.0%, tray app 0.1%; side by side with the version before, files were 16.0% against 15.3%, within the usual spread. Open tray at rest: shell 0.1%, app 0.0%. From the end of the delay to a visible tray: cold 401, 231, 260 ms, warm 8-9 ms. 200 images: opening pause 127 ms, scrolling 16 ms, 248 MB.
- `make drive` has two more parts: `size` and `clipboard`.
- Ctrl+V needs the tray to have the focus: click it, or open it with the shortcut. After a drop the focus stays with the other app, on purpose.
- The app writes `droptray` to `/proc/self/comm` when it starts, so `top` and the system monitor list it by that name and not as `gjs`. The extension itself cannot have a name there: it is part of the `gnome-shell` process.
