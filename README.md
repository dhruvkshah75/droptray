<div align="center">

<img src="docs/icon.svg" width="96" alt="">

# DropTray

**Put files down in the middle of a drag. Pick them up again in any app.**

A lightweight GNOME Shell extension for GNOME 46 on Wayland.

[![Seven files are dragged out of Files, a tray appears next to the pointer and takes them, and after switching to the browser just one picture is dragged out of it into a message](docs/demo.gif)](docs/demo.mp4)

</div>

## Why

Dragging a file from one full-screen app to another means holding the mouse button while you hunt for the right window. With DropTray you let go halfway: a small tray appears next to the pointer, stays on top while you switch apps, and gives the files back when you are ready.

- **Appears when you need it.** Start dragging a file and the tray is there. Let go anywhere else and it leaves.
- **Works between apps.** Files, browsers, editors, chat, upload fields: anything that can drag or take a file.
- **Gives back just what you need.** Collect seven files and drag out only the one you want. The rest stay. A selection, or everything at once, works too.
- **Takes pictures from web pages.** An image dragged out of a browser is saved as a real file.
- **Remembers.** Name as many trays as you like. They survive a restart and reopen where you left them.
- **Costs nothing when idle.** No polling and no repeating timers ([measured](#performance)).

![A tray holding six files, in the light and the dark theme](docs/tray.png)

## Install

You need GNOME 46 (Ubuntu 24.04, for example) on Wayland. Other versions are not supported yet.

```bash
git clone https://github.com/dhruvkshah75/droptray.git
cd droptray
make pack
gnome-extensions install --force droptray@dks75.shell-extension.zip
```

**Log out and back in**, because GNOME on Wayland only finds new extensions at login. Then:

```bash
gnome-extensions enable droptray@dks75
```

To uninstall, run `gnome-extensions uninstall droptray@dks75`. Your files and trays stay where they are.

## Use

| To | Do this |
|---|---|
| Put files down | Drag them, and drop them into the tray that appears |
| Choose which tray | While dragging, rest on the top-bar icon and drop onto a name |
| Take one file | Drag its picture out of the tray |
| Take several | Ctrl+click them, then drag any of them |
| Take everything | Drag the item count, under the tray's name |
| Show or hide the last tray | <kbd>Super</kbd>+<kbd>Z</kbd> |
| Open any tray, or a new one | Click the top-bar icon |
| Rename a tray | Click its name |
| Move a tray | Drag its lower edge |
| Preview a file | Rest the pointer on it |
| Open, show in Files, remove | Right-click a file, or use the buttons on it |

In a tray, the arrow keys move, <kbd>Enter</kbd> opens, <kbd>Delete</kbd> removes, <kbd>Ctrl</kbd>+<kbd>A</kbd> selects all and <kbd>Esc</kbd> hides the tray.

Files stay in the tray after you drag them out, until you remove them. **Removing a file or deleting a tray never deletes the file itself.**

<table>
<tr>
<td width="42%"><img src="docs/picker.png" alt="A list of trays under the top-bar icon during a drag, with one of them highlighted"></td>
<td><img src="docs/settings.png" alt="The settings: when to show the tray, the delay, and the keyboard shortcut"></td>
</tr>
<tr>
<td>Drop straight into any tray from the top bar</td>
<td>Settings</td>
</tr>
</table>

## Settings

Open them with `gnome-extensions prefs droptray@dks75`. Changes apply at once.

| Setting | Default | Choices |
|---|---|---|
| Show the tray | Whenever I drag a file | When I shake it (left and right while dragging); Only at the top-bar icon |
| Delay | 300 ms | 100 to 2000 ms |
| Shake | 3 changes of direction within 400 ms, 40 px each | all three adjustable |
| Shortcut | <kbd>Super</kbd>+<kbd>Z</kbd> | any, or off |

## Where things are kept

A tray holds references, not copies: if you move or delete a file, its tray marks it as missing.

| What | Where |
|---|---|
| The list of trays | `~/.local/share/droptray/trays.json` |
| Pictures from web pages, and files from sandboxed apps | `~/DropTray/<tray name>/` |

DropTray goes online only to fetch a picture that you drag in as a web link. It collects nothing.

## Performance

A small part runs inside GNOME Shell and only watches for drags. Everything to do with files and pictures happens in a separate app, which starts with the first drag and exits five minutes after its last tray is hidden.

Measured in a test shell on Ubuntu 24.04, in % of one CPU core:

| | GNOME Shell | Tray app |
|---|---|---|
| Idle for 60 s, extension off | 0.28% | – |
| Idle for 60 s, extension on | 0.28% | – |
| Dragging text for 10 s (DropTray ignores it) | 15.7% | – |
| Dragging files for 10 s | 16.2% | 0.1% |
| A tray open, untouched | 0.1% | 0.0% |

Once the delay is over, the tray shows within about 10 ms, or 200 to 400 ms if the app has to start first.

## Troubleshooting

- **"Extension does not exist" after installing:** log out and back in first.
- **No tray appears:** check that "Show the tray" is set to dragging, and that you are dragging a file. Links, text and browser tabs are ignored on purpose.
- **Something else:** look at the log with `make logs`, and [open an issue](https://github.com/dhruvkshah75/droptray/issues) with what it says.

## Development

```bash
make install     # link this folder as the extension, then log out and in
make test        # unit tests
make drive       # scripted drags in headless test shells
make drive-zip   # the same for the packed zip
make nested      # a test shell in a window, to try things by hand
make cpu         # idle CPU with the extension off and on
```

Nothing here tests in your real session: the test shells have their own settings and data in `.nested/`. The design, the D-Bus contract, the measurements and a checklist for trying a release by hand are in [docs/PLAN.md](docs/PLAN.md).

<sub>The sample pictures are Ubuntu 24.04 wallpapers by amaral and orbitelambda.</sub>
