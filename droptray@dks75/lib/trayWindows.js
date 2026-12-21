// Places the tray app's windows. Wayland apps can neither position themselves nor
// decline focus, so each new window stays invisible until it has been moved.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {guard} from './safe.js';
import {placeNear} from './triggers.js';

export class TrayWindows {
    /**
     * @param {import('./trayProcess.js').TrayProcess} process
     * @param {import('./dragWatcher.js').DragWatcher} watcher
     */
    constructor(process, watcher) {
        this._process = process;
        this._watcher = watcher;
        this._incoming = null; // a new window, not yet revealed
        this._previous = global.display.focus_window; // the last one focused that is not a tray
        this._ids = [
            global.display.connect('window-created', guard('tray window', (_display, win) => this._created(win))),
            global.display.connect('notify::focus-window', guard('tray focus', () => this._focusChanged())),
        ];
    }

    destroy() {
        this._ids.forEach(id => global.display.disconnect(id));
        this._ids = [];
        this._incoming = null;
        this._previous = null;
    }

    _created(win) {
        if (!this._process.owns(win))
            return;
        const actor = win.get_compositor_private();
        this._incoming = win;
        Main.wm.skipNextEffect(actor); // the opening animation would make it visible
        actor.opacity = 0;
        this._process.hideFromWindowList(win);
        const id = actor.connect('first-frame', guard('tray first frame', () => {
            actor.disconnect(id);
            this._reveal(win, actor);
        }));
    }

    /**
     * Hands focus back when a tray gets it without a click: as it appears, or
     * during a drag. Mutter focuses a window that opened mid-drag as the drag ends.
     */
    _focusChanged() {
        const win = global.display.focus_window;
        if (!this._process.owns(win))
            this._previous = win;
        else if (win === this._incoming || this._watcher.session)
            this._previous?.focus(global.display.get_current_time_roundtrip());
    }

    _reveal(win, actor) {
        if (this._incoming === win)
            this._incoming = null; // from now on a click may focus it
        const {width, height} = win.get_frame_rect();
        // droptray:<kind>:<id>:<x>,<y>
        let [x, y] = win.title.split(':').pop().split(',').map(Number);
        if (x < 0) {
            [x, y] = placeNear(global.get_pointer(), [width, height],
                Main.layoutManager.getWorkAreaForMonitor(global.display.get_current_monitor()));
        }
        win.move_frame(false, x, y);
        win.make_above();
        win.raise();
        actor.get_allocation_box(); // lays it out now, so it is never drawn at its old place
        actor.opacity = 255;
    }
}
