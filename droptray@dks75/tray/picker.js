// The list under the top-bar icon during a drag: one place to drop per tray.

import Gdk from 'gi://Gdk?version=4.0';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {accepts} from './importer.js';
import {COLOURS} from './store.js';

export const PickerWindow = GObject.registerClass(class PickerWindow extends Gtk.Window {
    _init(app, x, y) {
        super._init({application: app, decorated: false, title: `droptray:picker::${x},${y}`, default_width: 240});
        this.update_property([Gtk.AccessibleProperty.LABEL], ['Drop into a tray']);

        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE});
        for (const {id, name, colour, items} of app.store.trays)
            list.append(this._row(app, id, name, `${items.length}`, COLOURS[colour]));
        list.append(this._row(app, null, '+ New tray', '', null));
        this.child = new Gtk.ScrolledWindow({
            child: list,
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true,
            max_content_height: 480,
        });
    }

    _row(app, id, name, count, colour) {
        const box = new Gtk.Box({spacing: 8, height_request: 40, margin_start: 12, margin_end: 12});
        if (colour)
            box.append(new Gtk.Label({label: `<span foreground="${colour}">●</span>`, use_markup: true}));
        box.append(new Gtk.Label({label: name, xalign: 0, hexpand: true, ellipsize: Pango.EllipsizeMode.END}));
        box.append(new Gtk.Label({label: count, css_classes: ['dim-label']}));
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
