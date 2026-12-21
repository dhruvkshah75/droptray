// DropTray: a place to put files down in the middle of a drag.
//
// This half runs on the desktop's main thread, so it only watches for drags.
// All file and image work belongs to the separate tray app.

import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {DragWatcher} from './lib/dragWatcher.js';
import {guard, logError} from './lib/safe.js';

export default class DropTrayExtension extends Extension {
    enable() {
        const debug = GLib.getenv('DROPTRAY_DEBUG') === '1';
        this._watcher = new DragWatcher(debug);
        this._debug = null;
        if (debug)
            this._loadDebug();
    }

    disable() {
        this._debug?.destroy();
        this._debug = null;
        this._watcher.destroy();
        this._watcher = null;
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
