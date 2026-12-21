// One tray: a plain window that takes files and gives them back.

import Gdk from 'gi://Gdk?version=4.0';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

export const TrayWindow = GObject.registerClass(class TrayWindow extends Gtk.Window {
    _init(id) {
        super._init({decorated: false, default_width: 300, default_height: 320});
        this.id = id;
        this._uris = new Set();

        this._list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
        this._list.set_placeholder(new Gtk.Label({label: 'Drop files here', margin_top: 24}));
        this.child = new Gtk.ScrolledWindow({child: this._list, hscrollbar_policy: Gtk.PolicyType.NEVER});
        this.update_property([Gtk.AccessibleProperty.LABEL], ['DropTray']);

        const drop = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
        drop.connect('drop', (_target, list) => this._add(list?.get_files() ?? []));
        this.add_controller(drop);

        const keys = new Gtk.ShortcutController();
        keys.add_shortcut(Gtk.Shortcut.new(Gtk.ShortcutTrigger.parse_string('Escape'),
            Gtk.NamedAction.new('window.close')));
        this.add_controller(keys);
    }

    get count() {
        return this._uris.size;
    }

    /** Shows it unless it is already open. The extension reads the position from the title. */
    showAt(x, y) {
        if (this.visible)
            return;
        this.title = `droptray:tray:${this.id}:${x},${y}`;
        this.visible = true;
    }

    /** Closing only hides it, and lets the app exit once nothing else is open. */
    vfunc_close_request() {
        this.visible = false;
        this.application?.remove_window(this);
        return true;
    }

    _add(files) {
        // shortcut: only files with a local path, until importer.js in checkpoint 3.
        const local = files.filter(f => f.get_path());
        for (const file of local) {
            if (this._uris.has(file.get_uri()))
                continue;
            this._uris.add(file.get_uri());
            this._list.append(row(file));
        }
        return local.length > 0;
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
