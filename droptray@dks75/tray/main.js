// The tray app: holds the files and draws the trays. Started by the extension
// (lib/trayProcess.js), driven over D-Bus, and gone after a while with no window open.

import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import {programInvocationName} from 'system';

import {APP_ID, IFACE, PATH} from '../lib/iface.js';
import {TrayWindow} from './trayWindow.js';

const EXIT_MS = Number(GLib.getenv('DROPTRAY_EXIT_MS')) || 5 * 60 * 1000;

const TrayApp = GObject.registerClass(class TrayApp extends Adw.Application {
    _init() {
        super._init({
            application_id: APP_ID,
            flags: Gio.ApplicationFlags.IS_SERVICE,
            // Counts from when the last window is hidden; GApplication does the timing.
            inactivity_timeout: EXIT_MS,
        });
        this._tray = null;
    }

    // Exported before the bus name is taken, so the first call always finds it.
    vfunc_dbus_register(connection, path) {
        this._impl = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._impl.export(connection, PATH);
        return super.vfunc_dbus_register(connection, path);
    }

    vfunc_startup() {
        super.vfunc_startup();
        this._tray = new TrayWindow('default');
    }

    // For now there is one fixed tray, kept in memory; checkpoint 3 adds the rest.
    _find(id) {
        if (id !== this._tray.id)
            throw new Error(`no tray ${id}`);
        return this._tray;
    }

    ShowTray(id, x, y) {
        const tray = this._find(id);
        this.add_window(tray); // a listed window keeps the app alive
        tray.showAt(x, y);
    }

    HideTray(id) {
        this._find(id).close();
    }

    ListTrays() {
        return [[this._tray.id, 'Tray 1', 'yellow', this._tray.count]];
    }
});

new TrayApp().run([programInvocationName]);
