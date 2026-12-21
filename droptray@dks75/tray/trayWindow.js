// One tray: a plain window that takes files and gives them back.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {accepts} from './importer.js';
import {COLOURS} from './store.js';

export const TrayWindow = GObject.registerClass(class TrayWindow extends Adw.Window {
    /**
     * @param app the TrayApp
     * @param tray the tray's entry in the store
     */
    _init(app, tray) {
        super._init({decorated: false, default_width: 300, default_height: 320, css_classes: ['background', 'tray']});
        this._app = app;
        this._id = tray.id;

        this._name = new Gtk.EditableLabel({hexpand: true, margin_start: 12});
        this._name.connect('notify::editing', () => {
            if (!this._name.editing && this._name.text !== this._tray.name)
                app.store.rename(this._id, this._name.text);
        });

        const menu = new Gio.Menu();
        const colours = new Gio.Menu();
        for (const colour of Object.keys(COLOURS))
            colours.append(colour[0].toUpperCase() + colour.slice(1), `tray.colour::${colour}`);
        menu.append_submenu('Colour', colours);
        menu.append('Delete tray', 'tray.delete');
        const button = new Gtk.MenuButton({icon_name: 'view-more-symbolic', menu_model: menu, css_classes: ['flat']});
        button.update_property([Gtk.AccessibleProperty.LABEL], ['Tray options']);
        this._addActions();

        this._dot = new Gtk.Label({use_markup: true, margin_start: 12});
        const header = new Gtk.Box();
        header.append(this._dot);
        header.append(this._name);
        header.append(button);

        this._list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(header);
        box.append(new Gtk.ScrolledWindow({child: this._list, hscrollbar_policy: Gtk.PolicyType.NEVER, vexpand: true}));
        this._toasts = new Adw.ToastOverlay({child: box});
        this.content = this._toasts;

        const target = new Gtk.DropTargetAsync({actions: Gdk.DragAction.COPY});
        target.connect('accept', (_target, drop) => accepts(drop));
        target.connect('drop', (_target, drop) => {
            app.receive(this._id, drop).catch(e => logError(e, 'drop on a tray'));
            return true;
        });
        this.add_controller(target);

        const keys = new Gtk.ShortcutController();
        keys.add_shortcut(Gtk.Shortcut.new(Gtk.ShortcutTrigger.parse_string('Escape'),
            Gtk.NamedAction.new('window.close')));
        this.add_controller(keys);
        this.refresh();
    }

    get _tray() {
        return this._app.store.find(this._id);
    }

    /** Shows it unless it is already open. The extension reads the position from the title. */
    showAt(x, y) {
        if (this.visible)
            return;
        this.title = `droptray:tray:${this._id}:${x},${y}`;
        this.visible = true;
    }

    /** Draws the tray as it is in the store now. */
    refresh() {
        const {name, colour, items} = this._tray;
        this.update_property([Gtk.AccessibleProperty.LABEL], [`DropTray: ${name}`]);
        if (!this._name.editing)
            this._name.text = name;
        this._dot.label = `<span foreground="${COLOURS[colour]}">●</span>`;
        this._colour.state = GLib.Variant.new_string(colour);
        this._list.remove_all(); // the placeholder too
        this._list.set_placeholder(new Gtk.Label({label: 'Drop files here', margin_top: 24}));
        items.forEach(({uri}) => this._list.append(row(Gio.File.new_for_uri(uri))));
    }

    editName() {
        this._name.start_editing();
    }

    /** A short message that goes away by itself. */
    say(message) {
        this._toasts.add_toast(new Adw.Toast({custom_title: new Gtk.Label({label: message, wrap: true, xalign: 0})}));
    }

    /** Closing only hides it, and lets the app exit once nothing else is open. */
    vfunc_close_request() {
        this.visible = false;
        this.application?.remove_window(this);
        return true;
    }

    _addActions() {
        const {store} = this._app;
        const group = new Gio.SimpleActionGroup();
        this._colour = Gio.SimpleAction.new_stateful('colour', GLib.VariantType.new('s'), GLib.Variant.new_string(this._tray.colour));
        this._colour.connect('activate', (_action, value) => store.recolour(this._id, value.unpack()));
        group.add_action(this._colour);
        const remove = Gio.SimpleAction.new('delete', null);
        remove.connect('activate', () => this._delete());
        group.add_action(remove);
        this.insert_action_group('tray', group);
    }

    _delete() {
        const {name, items} = this._tray;
        if (items.length === 0) {
            this._app.store.delete(this._id);
            return;
        }
        const dialog = new Adw.AlertDialog({
            heading: `Delete “${name}”?`,
            body: 'The files themselves are not deleted.',
        });
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('delete', 'Delete');
        dialog.set_response_appearance('delete', Adw.ResponseAppearance.DESTRUCTIVE);
        dialog.connect('response::delete', () => this._app.store.delete(this._id));
        dialog.present(this);
    }
});

function row(file) {
    const label = new Gtk.Label({
        label: file.get_basename(),
        xalign: 0,
        ellipsize: Pango.EllipsizeMode.MIDDLE,
        height_request: 36,
        margin_start: 12,
        margin_end: 12,
    });
    const source = new Gtk.DragSource({actions: Gdk.DragAction.COPY});
    // Pass the list itself: GObject.Value.set_boxed() silently stores null in GJS 1.80.
    source.connect('prepare', () => Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_array([file])));
    const item = new Gtk.ListBoxRow({child: label, activatable: false});
    item.add_controller(source);
    return item;
}
