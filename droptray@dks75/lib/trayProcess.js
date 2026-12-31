// Starts the tray app when it is first needed and talks to it over D-Bus.

import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

import {TRAYS_FILE, parse, summary} from '../tray/store.js';
import {APP_ID, IFACE, PATH} from './iface.js';
import {guard, logError} from './safe.js';

const TrayProxy = Gio.DBusProxy.makeProxyWrapper(IFACE);

export class TrayProcess {
    /**
     * @param {string} script path of tray/main.js
     * @param {Gio.Settings} settings
     * @param {(trays: Array) => void} onTrays called with [id, name, colour, item count] for each tray, now and on every change
     */
    constructor(script, settings, onTrays) {
        this._script = script;
        this._settings = settings;
        this._onTrays = onTrays;
        this._trays = null; // null until known
        this._client = null;
        this._process = null;
        this._queue = []; // calls to make once the app is on the bus
        this._cancellable = new Gio.Cancellable();
        this._proxy = new TrayProxy(Gio.DBus.session, APP_ID, PATH, guard('tray proxy', (_proxy, error) => {
            if (this._cancellable.is_cancelled())
                return;
            if (error)
                logError('tray proxy', error);
            this._flush();
        }), this._cancellable, Gio.DBusProxyFlags.DO_NOT_AUTO_START | Gio.DBusProxyFlags.DO_NOT_LOAD_PROPERTIES);
        this._ownerId = this._proxy.connect('notify::g-name-owner', guard('tray owner', () => this._flush()));
        this._signalIds = [
            this._proxy.connectSignal('TraysChanged', guard('trays changed', (_p, _owner, [trays]) => this._setTrays(trays))),
            this._proxy.connectSignal('TrayUsed', guard('tray used', (_p, _owner, [id]) => this._settings.set_string('last-tray', id))),
        ];
        this._readFile();
    }

    destroy() {
        this._cancellable.cancel();
        this._proxy.disconnect(this._ownerId);
        this._signalIds.forEach(id => this._proxy.disconnectSignal(id));
        this._proxy = null;
        this._process?.force_exit();
        this._process = null;
        this._client = null;
    }

    /** The tray for a drag or the shortcut: the last one used, or the first. Empty if there is none. */
    get defaultTray() {
        const last = this._settings.get_string('last-tray');
        return this.has(last) ? last : this._trays?.[0]?.[0] ?? '';
    }

    has(id) {
        return this._trays?.some(t => t[0] === id) ?? false;
    }

    /**
     * Calls a D-Bus method of the app, starting the app if it is not running.
     * @param {string} method
     * @param {Array} args
     * @param {(...results: any[]) => void} [done]
     */
    call(method, args, done) {
        this._queue.push([method, args, done]);
        if (!this._process)
            this._spawn();
        this._flush();
    }

    /** Tells the app that the drag is over, and drops what it was still to show for it. */
    endDrag() {
        this._queue = this._queue.filter(([method]) => method !== 'OfferTray' && method !== 'ShowPicker');
        if (this._process)
            this.call('EndDrag', []);
    }

    /** @param {?Meta.Window} win */
    owns(win) {
        return win !== null && (this._client?.owns_window(win) ?? false);
    }

    hideFromWindowList(win) {
        this._client.hide_from_window_list(win);
    }

    _setTrays(trays) {
        this._trays = trays;
        this._onTrays(trays);
    }

    /** Fills the menu without starting the app. */
    _readFile() {
        Gio.File.new_for_path(TRAYS_FILE).load_contents_async(this._cancellable, guard('read trays', (file, res) => {
            let bytes;
            try {
                [, bytes] = file.load_contents_finish(res);
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED) && !e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                    logError('read trays', e);
                return;
            }
            if (this._trays === null) // else the app was quicker, and knows better
                this._setTrays(summary(parse(bytes)));
        }));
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
        // It exits when idle, or may crash; either way the next call() starts a new one.
        process.wait_async(null, guard('tray exit', () => {
            if (this._client !== client)
                return;
            this._process = null;
            this._client = null;
            this._queue = [];
        }));
    }

    _flush() {
        if (!this._process || !this._proxy.g_name_owner)
            return;
        for (const [method, args, done] of this._queue.splice(0)) {
            this._proxy[`${method}Remote`](...args, this._cancellable, guard(method, (result, error) => {
                if (!error)
                    done?.(...result);
                else if (this._process) // the app dying mid-call is not an error: the next call starts it again
                    logError(method, error);
            }));
        }
    }
}
