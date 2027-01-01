<div align="center">

<img src="docs/icon.svg" width="128" alt="">

# DropTray

**A tray for your files, right where you need it.**<br>
Put files down in the middle of a drag, paste screenshots in, and take out just the one you need in any app.

GNOME 46 · Wayland · [Install](#install) · [How to use it](#use) · [Settings](#settings)

[![Seven files are dragged out of Files into a tray that appears next to the pointer, a screenshot is pasted into it, the tray is made wider, and after switching to the browser just the screenshot is dragged into a message](docs/demo.gif)](docs/demo.mp4)

</div>

## Why

Dragging a file from one full-screen app to another means holding the mouse button while you hunt for the right window. With DropTray you let go halfway: a small tray appears next to the pointer, stays on top while you switch apps, and gives the files back when you are ready.

- **There when you need it.** Start dragging a file and the tray appears. Let go anywhere else and it leaves.
- **Takes screenshots.** Copy an image or take a screenshot, click the tray, press <kbd>Ctrl</kbd>+<kbd>V</kbd>. It becomes a real file you can drag anywhere.
- **Gives back just what you need.** Collect seven files and drag out only the one you want. The rest stay.
- **Any size.** Drag an edge or a corner. Each tray keeps its size, its place and its files, also after a restart.
- **Works between apps.** Files, browsers, editors, chat, upload fields: anything that can drag, copy or paste a file.
- **Costs nothing when idle.** No polling and no repeating timers ([measured](#performance)).

![A tray holding six files, in the light and the dark theme](docs/tray.png)

## Install

You need GNOME 46 (Ubuntu 24.04, for example) on Wayland. Other versions are not supported yet.

1. Download `droptray@dks75.shell-extension.zip` from the [latest published release](https://github.com/dhruvkshah75/droptray/releases/latest) (under **Assets**, not the source-code ZIP).
2. In a terminal, install the downloaded ZIP:

   ```bash
   gnome-extensions install --force ~/Downloads/droptray@dks75.shell-extension.zip
   ```

   If you saved it elsewhere, use that path instead.
3. **Log out and back in**, because GNOME on Wayland only finds new extensions at login. Then enable it:

   ```bash
   gnome-extensions enable droptray@dks75
   ```

No Git, Make or build tools are needed for the release ZIP. The same steps update an existing ZIP installation.

<details>
<summary>Build from source (development or before the first release)</summary>

```bash
git clone https://github.com/dhruvkshah75/droptray.git
cd droptray
make pack
gnome-extensions install --force droptray@dks75.shell-extension.zip
```

Log out and back in, then enable DropTray as above.

</details>

To uninstall, run `gnome-extensions uninstall droptray@dks75`. Your files and trays stay where they are.

## Use

**Put files in**

| To | Do this |
|---|---|
| Drop files | Start dragging them, and drop them into the tray that appears |
| Paste a screenshot, an image or copied files | Click the tray, then press <kbd>Ctrl</kbd>+<kbd>V</kbd> |
| Pick files in a file window | Press **+** on the tray |
| Choose which tray | While dragging, rest on the top-bar icon and drop onto a name |

With a clipboard manager, choose the picture there first, then paste it into the tray.

**Take files out**

| To | Do this |
|---|---|
| Take one file | Drag its picture out of the tray |
| Take several | <kbd>Ctrl</kbd>+click them, then drag any of them |
| Take everything | Drag the item count, under the tray's name |
| Copy instead of dragging | Select files and press <kbd>Ctrl</kbd>+<kbd>C</kbd>, then paste in another app |

Files stay in the tray until you remove them. **Removing a file or deleting a tray never deletes the file itself.**

**Look after your trays**

| To | Do this |
|---|---|
| Show or hide the last tray | <kbd>Super</kbd>+<kbd>Z</kbd> |
| Open any tray, or a new one | Click the top-bar icon |
| Resize a tray | Drag any edge or corner |
| Move a tray | Drag the strip with its name |
| Rename a tray | Click its name |
| Fold up or delete a tray | Press **⋮** on the tray |
| See a file larger | Rest the pointer on it |
| Open a file, or show it in Files | Right-click it |

In a tray, the arrow keys move, <kbd>Enter</kbd> opens, <kbd>Delete</kbd> removes, <kbd>Ctrl</kbd>+<kbd>A</kbd> selects all and <kbd>Esc</kbd> hides the tray.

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
| Pasted images, pictures from web pages, and files from sandboxed apps | `~/DropTray/<tray name>/` |

DropTray goes online only to fetch a picture that you drag or paste in as a web link. It collects nothing.

## Performance

A small part runs inside GNOME Shell and only watches for drags. Everything to do with files and pictures happens in a separate app, which starts with the first drag and exits five minutes after its last tray is hidden.

Measured in a test shell on Ubuntu 24.04, in % of one CPU core:

| | GNOME Shell | Tray app |
|---|---|---|
| Idle for 60 s, extension off | 0.30% | – |
| Idle for 60 s, extension on | 0.27% | – |
| Dragging text for 10 s (DropTray ignores it) | 15.6% | – |
| Dragging files for 10 s | 17.0% | 0.1% |
| A tray open, untouched | 0.1% | 0.0% |

**To watch it yourself,** look for `droptray` in `top` or the system monitor while a tray has been open in the last five minutes:

```bash
top -p "$(pgrep -x droptray)"
```

The part that watches for drags is not listed on its own: GNOME runs every extension inside `gnome-shell`. `make cpu` shows what that part costs, by comparing two test shells with it off and on.

Once the delay is over, the tray shows within about 10 ms, or 200 to 400 ms if the app has to start first.

## Troubleshooting

- **"Extension does not exist" after installing:** log out and back in first.
- **No tray appears:** check that "Show the tray" is set to dragging, and that you are dragging a file. Links, text and browser tabs are ignored on purpose.
- **Ctrl+V does nothing, or pastes elsewhere:** click the tray first. Keys go to the window you clicked last.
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
