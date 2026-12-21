// Starts the tray app when it is first needed and talks to it over D-Bus.

import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

import {APP_ID, IFACE, PATH} from './iface.js';
import {guard, logError} from './safe.js';

const TrayProxy = Gio.DBusProxy.makeProxyWrapper(IFACE);

export class TrayProcess {
    /** @param {string} script path of tray/main.js */
    constructor(script) {
        this._script = script;
        this._client = null;
        this._process = null;
        this._pending = null; // tray to show once the app is on the bus
        this._cancellable = new Gio.Cancellable();
        this._proxy = new TrayProxy(Gio.DBus.session, APP_ID, PATH, guard('tray proxy', (_proxy, error) => {
            if (this._cancellable.is_cancelled())
                return;
            if (error)
                logError('tray proxy', error);
            this._flush();
        }), this._cancellable, Gio.DBusProxyFlags.DO_NOT_AUTO_START | Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES);
        this._ownerId = this._proxy.connect('notify::g-name-owner', guard('tray owner', () => this._flush()));
    }

    destroy() {
        this._cancellable.cancel();
        this._proxy.disconnect(this._ownerId);
        this._proxy = null;
        this._process?.force_exit();
        this._process = null;
        this._client = null;
    }

    /** Shows a tray, starting the app if it is not running. */
    show(id) {
        this._pending = id;
        if (!this._process)
            this._spawn();
        this._flush();
    }

    /** @param {?Meta.Window} win */
    owns(win) {
        return win !== null && (this._client?.owns_window(win) ?? false);
    }

    hideFromWindowList(win) {
        this._client.hide_from_window_list(win);
    }

    _spawn() {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
        const client = Meta.WaylandClient.new(global.context, launcher);
        const process = client.spawnv(global.display, ['gjs', '-m', this._script]);
        // The launcher holds a copy of the app's Wayland socket. Left open, the
        // windows of a crashed app would stay on screen.
        launcher.close();
        this._client = client;
        this._process = process;
        // It exits when idle, or may crash; either way the next show() starts a new one.
        process.wait_async(null, guard('tray exit', () => {
            if (this._client !== client)
                return;
            this._process = null;
            this._client = null;
            this._pending = null;
        }));
    }

    _flush() {
        if (this._pending === null || !this._process || !this._proxy.g_name_owner)
            return;
        const id = this._pending;
        this._pending = null;
        this._proxy.ShowTrayRemote(id, -1, -1, this._cancellable, guard('show tray', (_result, error) => {
            // The app dying mid-call is not an error: the next drag starts it again.
            if (error && this._process)
                logError('show tray', error);
        }));
    }
}
