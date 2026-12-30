// Places the tray app's windows. Wayland apps can neither position themselves nor
// decline focus, so each new window stays invisible until it has been moved.

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {guard} from './safe.js';
import {keepInside, placeNear} from './triggers.js';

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
        this._wanted = null; // id of a tray the user asked for, which gets the focus when it shows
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

    /** Shows a tray because the user asked for it, so unlike one that shows by itself it gets the focus. */
    open(id) {
        const shown = global.get_window_actors().find(a =>
            this._process.owns(a.meta_window) && a.meta_window.title?.startsWith(`droptray:tray:${id}:`));
        if (shown) {
            shown.meta_window.activate(global.get_current_time());
            return;
        }
        this._wanted = id;
        this._process.call('ShowTray', [id, -1, -1]);
    }

    _created(win) {
        if (!this._process.owns(win))
            return;
        const actor = win.get_compositor_private();
        // Someone at work in one tray may open the next, or its menu, with the focus.
        if (this._watcher.session || !this._process.owns(global.display.focus_window))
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
        const [app, , id, at] = win.title?.split(':') ?? []; // droptray:<kind>:<id>:<x>,<y>
        if (app !== 'droptray') { // a menu of the tray, already in its place
            actor.opacity = 255;
            return;
        }
        const {width, height} = win.get_frame_rect();
        const area = Main.layoutManager.getWorkAreaForMonitor(global.display.get_current_monitor());
        let [x, y] = at.split(',').map(Number);
        [x, y] = x < 0
            ? placeNear(global.get_pointer(), [width, height], area)
            : keepInside([x, y], [width, height], area);
        win.move_frame(false, x, y);
        win.make_above();
        win.raise();
        actor.get_allocation_box(); // lays it out now, so it is never drawn at its old place
        actor.opacity = 255;
        if (id && id === this._wanted && !this._watcher.session) {
            this._wanted = null;
            win.activate(global.get_current_time());
        }
    }
}
