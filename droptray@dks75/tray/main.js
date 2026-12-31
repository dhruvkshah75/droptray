// The tray app: holds the files and draws the trays. Started by the extension
// (lib/trayProcess.js), driven over D-Bus, and gone after a while with no window open.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import {programInvocationName} from 'system';

import {APP_ID, IFACE, PATH} from '../lib/iface.js';
import {importFrom} from './importer.js';
import {PickerWindow} from './picker.js';
import {Store, TRAYS_FILE, summary} from './store.js';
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
        this._windows = new Map(); // tray id -> TrayWindow, made when first shown
        this._picker = null;
        this._unnamed = null; // a new tray whose name is to be edited when it is shown
    }

    // Exported before the bus name is taken, so the first call always finds it.
    vfunc_dbus_register(connection, path) {
        this._impl = Gio.DBusExportedObject.wrapJSObject(IFACE, this);
        this._impl.export(connection, PATH);
        return super.vfunc_dbus_register(connection, path);
    }

    vfunc_startup() {
        super.vfunc_startup();
        const style = new Gtk.CssProvider();
        style.load_from_file(Gio.File.new_for_uri(import.meta.url).get_parent().get_child('style.css'));
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), style, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        this.store = new Store(TRAYS_FILE, () => this._changed());
    }

    _changed() {
        this._impl.emit_signal('TraysChanged', new GLib.Variant('(a(sssu))', [this.ListTrays()]));
        for (const [id, window] of this._windows) {
            if (this.store.find(id)) {
                window.refresh();
            } else {
                this._windows.delete(id);
                window.destroy();
            }
        }
    }

    _used(id) {
        this._impl.emit_signal('TrayUsed', new GLib.Variant('(s)', [id]));
    }

    /** Puts what a drop or the clipboard holds into a tray (null: a new one), and says so if it cannot. */
    async receive(id, source) {
        const tray = this.store.find(id) ?? this.store.create('');
        this._windows.get(tray.id)?.keep();
        this.hold(); // a download may outlast every window
        const {uris, message} = await importFrom(source, tray.name);
        this.release();
        if (!this.store.find(tray.id)) // deleted meanwhile
            return;
        if (uris.length > 0) {
            this.store.addItems(tray.id, uris);
            this._windows.get(tray.id)?.unfold();
            this._used(tray.id);
        }
        if (message) {
            this.ShowTray(tray.id, -1, -1);
            this._windows.get(tray.id).say(message);
        }
    }

    ShowTray(id, x, y) {
        this._show(id, `${x},${y}`);
    }

    OfferTray(id) {
        this._show(id, 'drag');
    }

    _show(id, at) {
        const tray = id ? this.store.find(id) : this.store.trays[0] ?? this.store.create('');
        if (!tray)
            throw new Error(`no tray ${id}`);
        if (!this._windows.has(tray.id))
            this._windows.set(tray.id, new TrayWindow(this, tray));
        const window = this._windows.get(tray.id);
        this.add_window(window); // a listed window keeps the app alive
        window.showAt(at);
        if (this._unnamed === tray.id)
            window.editName();
        this._unnamed = null;
        this._used(tray.id);
    }

    GrabTray(id, held) {
        this._windows.get(id)?.grabbed(held);
    }

    HideTray(id) {
        this._windows.get(id)?.hide();
    }

    ListTrays() {
        return summary(this.store.trays);
    }

    NewTray(name) {
        const {id} = this.store.create(name);
        this._unnamed = id;
        return id;
    }

    ShowPicker(x, y) {
        if (this._picker)
            return;
        this._withdraw(); // it would be in the way
        this._picker = new PickerWindow(this, x, y);
        this._picker.connect('unrealize', () => (this._picker = null));
        this._picker.visible = true;
    }

    /** Hides a tray that was offered for the drag and got nothing. */
    _withdraw() {
        for (const window of this._windows.values()) {
            if (window.visible && window.offered)
                window.hide();
        }
    }

    /** Called when any file drag ends, also when it ends in a drop on one of our own windows. */
    EndDrag() {
        // The compositor sent that drop before this call, but on another socket:
        // fetch it, and let it be handled first.
        Gdk.Display.get_default().sync();
        GLib.idle_add(GLib.PRIORITY_LOW, () => {
            this._picker?.destroy();
            this._withdraw();
            return GLib.SOURCE_REMOVE;
        });
    }
});

// What `top` and the system monitor show; without this every GJS program is called "gjs".
try {
    Gio.File.new_for_path('/proc/self/comm').append_to(Gio.FileCreateFlags.NONE, null).write('droptray', null);
} catch (e) {
    logError(e, 'naming the process');
}
new TrayApp().run([programInvocationName]);
