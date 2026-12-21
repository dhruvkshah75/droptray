// DropTray: a place to put files down in the middle of a drag.
//
// This half runs on the desktop's main thread, so it only watches for drags and
// places the tray's window.
// All file and image work belongs to the separate tray app.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DragWatcher} from './lib/dragWatcher.js';
import {Indicator} from './lib/indicator.js';
import {guard, logError} from './lib/safe.js';
import {TrayProcess} from './lib/trayProcess.js';
import {TrayWindows} from './lib/trayWindows.js';

export default class DropTrayExtension extends Extension {
    enable() {
        const debug = GLib.getenv('DROPTRAY_DEBUG') === '1';
        this._indicator = new Indicator(`${this.path}/icons/droptray-symbolic.svg`, {
            open: id => this._windows.open(id),
            create: () => this._process.call('NewTray', [''], id => this._windows.open(id)),
            pick: (x, y) => this._process.call('ShowPicker', [x, y]),
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._process = new TrayProcess(`${this.path}/tray/main.js`, trays => this._indicator.setTrays(trays));
        this._watcher = new DragWatcher(debug, {
            start: () => this._dragStart(),
            move: (x, y) => this._indicator.dragMove(x, y),
            end: () => this._dragEnd(),
        });
        this._windows = new TrayWindows(this._process, this._watcher);
        this._debug = null;
        if (debug)
            this._loadDebug();
    }

    disable() {
        this._debug?.destroy();
        this._debug = null;
        this._windows.destroy();
        this._windows = null;
        this._watcher.destroy();
        this._watcher = null;
        this._process.destroy();
        this._process = null;
        this._indicator.destroy();
        this._indicator = null;
    }

    _dragStart() {
        this._indicator.dragStart();
        // Pressing on a tray focuses it, so this is a drag out of the tray itself.
        if (this._process.owns(global.display.focus_window))
            return;
        this._process.call('ShowTray', [this._process.defaultTray, -1, -1]);
    }

    _dragEnd() {
        this._indicator.dragEnd();
        this._process.hidePicker();
    }

    /** Test hooks for the nested shell; lib/debug.js is not in the package. */
    _loadDebug() {
        const watcher = this._watcher;
        import('./lib/debug.js').then(guard('debug', ({DebugService}) => {
            if (this._watcher === watcher) // still enabled
                this._debug = new DebugService(watcher);
        })).catch(e => logError('debug hooks', e));
    }
}
