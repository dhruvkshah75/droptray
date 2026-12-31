// DropTray: a place to put files down in the middle of a drag.
//
// This half runs on the desktop's main thread, so it only watches for drags and
// places the tray's window.
// All file and image work belongs to the separate tray app.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DragWatcher} from './lib/dragWatcher.js';
import {Indicator} from './lib/indicator.js';
import {guard, logError} from './lib/safe.js';
import {TrayProcess} from './lib/trayProcess.js';
import {TrayWindows} from './lib/trayWindows.js';
import {ShakeDetector} from './lib/triggers.js';

export default class DropTrayExtension extends Extension {
    enable() {
        const debug = GLib.getenv('DROPTRAY_DEBUG') === '1';
        this._settings = this.getSettings();
        this._autoId = 0;
        this._shake = null;
        const create = () => this._process.call('NewTray', [''], id => this._windows.open(id));
        this._indicator = new Indicator(`${this.path}/icons/droptray-symbolic.svg`, {
            open: id => this._windows.open(id),
            create,
            pick: (x, y) => this._process.call('ShowPicker', [x, y]),
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);
        this._process = new TrayProcess(`${this.path}/tray/main.js`, this._settings, trays => this._indicator.setTrays(trays));
        this._watcher = new DragWatcher(debug, {
            start: () => this._dragStart(),
            move: (x, y) => this._dragMove(x, y),
            end: () => this._dragEnd(),
        });
        this._windows = new TrayWindows(this._process, this._watcher, this._settings);
        Main.wm.addKeybinding('toggle-shortcut', this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL,
            guard('shortcut', () => {
                const id = this._process.defaultTray;
                if (id)
                    this._windows.toggle(id);
                else
                    create();
            }));
        this._debug = null;
        if (debug)
            this._loadDebug();
    }

    disable() {
        this._debug?.destroy();
        this._debug = null;
        Main.wm.removeKeybinding('toggle-shortcut');
        this._stopTriggers();
        this._windows.destroy();
        this._windows = null;
        this._watcher.destroy();
        this._watcher = null;
        this._process.destroy();
        this._process = null;
        this._indicator.destroy();
        this._indicator = null;
        this._settings = null;
    }

    _dragStart() {
        this._indicator.dragStart();
        // Pressing on a tray focuses it, so this is a drag out of the tray itself.
        if (this._process.owns(global.display.focus_window))
            return;
        const setting = key => this._settings.get_int(key);
        switch (this._settings.get_string('trigger-mode')) {
        case 'auto':
            this._autoId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, setting('auto-delay-ms'), guard('auto-appear', () => {
                this._autoId = 0;
                this._offer();
                return GLib.SOURCE_REMOVE;
            }, GLib.SOURCE_REMOVE));
            break;
        case 'shake':
            this._shake = new ShakeDetector(setting('shake-reversals'), setting('shake-window-ms'), setting('shake-min-leg'));
            break;
        }
    }

    /** Runs on every pointer move of a file drag. */
    _dragMove(x, y) {
        this._indicator.dragMove(x, y);
        if (this._shake?.push(x, GLib.get_monotonic_time() / 1000)) {
            this._shake = null; // once per drag
            this._offer();
        }
    }

    _offer() {
        this._process.call('OfferTray', [this._process.defaultTray]);
    }

    _stopTriggers() {
        if (this._autoId)
            GLib.source_remove(this._autoId);
        this._autoId = 0;
        this._shake = null;
    }

    _dragEnd() {
        this._stopTriggers();
        this._indicator.dragEnd();
        this._process.endDrag();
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
