// Places the tray app's windows. Wayland apps can neither position themselves nor
// decline focus, so each new window stays invisible until it has been moved.

import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {guard} from './safe.js';
import {keepInside, placeNear} from './triggers.js';

const TOGGLE_US = 150000; // shown again within 100 ms of hiding, a window comes back empty

export class TrayWindows {
    /**
     * @param {import('./trayProcess.js').TrayProcess} process
     * @param {import('./dragWatcher.js').DragWatcher} watcher
     * @param {import('gi://Gio').default.Settings} settings
     */
    constructor(process, watcher, settings) {
        this._process = process;
        this._watcher = watcher;
        this._settings = settings;
        this._shown = new Set(); // trays on screen
        this._toggled = 0;
        this._incoming = null; // a new window, not yet revealed
        this._previous = global.display.focus_window; // the last one focused that is not a tray
        this._wanted = null; // id of a tray the user asked for, which gets the focus when it shows
        this._ids = [
            global.display.connect('window-created', guard('tray window', (_display, win) => this._created(win))),
            global.display.connect('notify::focus-window', guard('tray focus', () => this._focusChanged())),
            global.display.connect('grab-op-begin', guard('tray grab', (_display, win) => this._grabbed(win, true))),
            global.display.connect('grab-op-end', guard('tray grab', (_display, win) => this._grabbed(win, false))),
        ];
    }

    destroy() {
        this._ids.forEach(id => global.display.disconnect(id));
        this._ids = [];
        this._shown.forEach(win => {
            win.disconnectObject(this);
            this._savePosition(win);
        });
        this._shown.clear();
        this._incoming = null;
        this._previous = null;
    }

    /** Shows a tray because the user asked for it, so unlike one that shows by itself it gets the focus. */
    open(id) {
        const shown = this._find(id);
        if (shown) {
            shown.activate(global.get_current_time());
            return;
        }
        this._wanted = id;
        const [x, y] = this._settings.get_value('positions').deepUnpack()[id] ?? [-1, -1];
        this._process.call('ShowTray', [id, x, y]);
    }

    /** Hides a tray if it is on screen, else opens it. */
    toggle(id) {
        const now = GLib.get_monotonic_time();
        if (now - this._toggled < TOGGLE_US)
            return;
        this._toggled = now;
        if (this._find(id))
            this._process.call('HideTray', [id]);
        else
            this.open(id);
    }

    _find(id) {
        return [...this._shown].find(win => win.title.startsWith(`droptray:tray:${id}:`));
    }

    _savePosition(win) {
        const [, , id, at] = win.title.split(':');
        if (at === 'drag') // it came and went by itself
            return;
        const {x, y} = win.get_frame_rect();
        const all = Object.entries(this._settings.get_value('positions').deepUnpack()).filter(([i]) => this._process.has(i));
        this._settings.set_value('positions', new GLib.Variant('a{s(ii)}',
            {...Object.fromEntries(all), [id]: [Math.max(0, x), Math.max(0, y)]})); // below 0 means "none"
    }

    /** Tells the app which sizes are the user's: it cannot be certain by itself. */
    _grabbed(win, held) {
        if (this._shown.has(win))
            this._process.call('GrabTray', [win.title.split(':')[2], held]);
    }

    /** A tray that unfolds near an edge would grow off the screen. */
    _keepOnScreen(win) {
        if (global.display.is_grabbed()) // the user is moving or resizing it
            return;
        const {x, y, width, height} = win.get_frame_rect();
        const [toX, toY] = keepInside([x, y], [width, height], win.get_work_area_current_monitor());
        if (toX !== x || toY !== y)
            win.move_frame(false, toX, toY);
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
        const [app, kind, id, at] = win.title?.split(':') ?? []; // droptray:<kind>:<id>:<x>,<y>
        if (app !== 'droptray') { // a menu of the tray, already in its place
            actor.opacity = 255;
            return;
        }
        if (at === 'drag' && !this._watcher.session) // the drag was quicker; the app is about to hide it
            return;
        const {width, height} = win.get_frame_rect();
        let [x, y] = at.split(',').map(Number);
        if (x >= 0) {
            const monitor = global.display.get_monitor_index_for_rect(new Mtk.Rectangle({x, y, width, height}));
            [x, y] = keepInside([x, y], [width, height],
                Main.layoutManager.getWorkAreaForMonitor(monitor < 0 ? Main.layoutManager.primaryIndex : monitor));
        } else {
            [x, y] = placeNear(global.get_pointer(), [width, height],
                Main.layoutManager.getWorkAreaForMonitor(global.display.get_current_monitor()));
        }
        win.move_frame(false, x, y);
        win.make_above();
        win.raise();
        actor.get_allocation_box(); // lays it out now, so it is never drawn at its old place
        actor.opacity = 255;
        if (kind === 'tray') {
            this._shown.add(win);
            win.connectObject(
                'size-changed', guard('tray size', () => this._keepOnScreen(win)),
                'unmanaging', guard('tray hidden', () => {
                    win.disconnectObject(this);
                    this._shown.delete(win);
                    this._savePosition(win);
                }), this);
        }
        if (id && id === this._wanted && !this._watcher.session) {
            this._wanted = null;
            win.activate(global.get_current_time());
        }
    }
}
