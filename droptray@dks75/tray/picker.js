// The list under the top-bar icon during a drag: one place to drop per tray.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {accepts} from './importer.js';

export const PickerWindow = GObject.registerClass(class PickerWindow extends Adw.Window {
    _init(app, x, y) {
        super._init({application: app, resizable: false, title: `droptray:picker::${x},${y}`, css_classes: ['picker']});
        this.update_property([Gtk.AccessibleProperty.LABEL], ['Drop into a tray']);

        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, width_request: 240});
        for (const {id, name, items} of app.store.trays)
            list.append(this._row(app, id, name, `${items.length}`));
        list.append(this._row(app, null, '+ New tray', ''));
        this.content = new Gtk.ScrolledWindow({
            child: list,
            overflow: Gtk.Overflow.HIDDEN,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true,
            max_content_height: 480,
        });
    }

    _row(app, id, name, count) {
        const box = new Gtk.Box({spacing: 8, height_request: 40, margin_start: 16, margin_end: 16});
        box.append(new Gtk.Label({label: name, xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.END}));
        box.append(new Gtk.Label({label: count, css_classes: ['count']}));
        const row = new Gtk.ListBoxRow({child: box, activatable: false});
        const target = new Gtk.DropTargetAsync({actions: Gdk.DragAction.COPY});
        target.connect('accept', (_target, drop) => accepts(drop));
        target.connect('drop', (_target, drop) => {
            app.receive(id, drop).catch(e => logError(e, 'drop on the picker'));
            this.destroy();
            return true;
        });
        row.add_controller(target);
        return row;
    }
});
