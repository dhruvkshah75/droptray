// The top-bar icon: a menu of trays, and the way to any tray in the middle of a drag.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {COLOURS} from '../tray/store.js';
import {guard} from './safe.js';

const HOVER_MS = 400;

export const Indicator = GObject.registerClass(class DropTrayIndicator extends PanelMenu.Button {
    /**
     * @param {string} icon path of the icon
     * @param {{open: (id: string) => void, create: () => void, pick: (x: number, y: number) => void}} actions
     */
    _init(icon, {open, create, pick}) {
        super._init(0.5, 'DropTray');
        this._open = open;
        this._pick = pick;
        this._hoverId = 0;
        this._inside = false;
        this.dragEnd();
        this.add_child(new St.Icon({gicon: Gio.icon_new_for_string(icon), style_class: 'system-status-icon'}));
        this._trays = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._trays);
        this.menu.addAction('+ New tray', guard('new tray', create));
    }

    destroy() {
        this.dragEnd();
        super.destroy();
    }

    /** @param {Array} trays [id, name, colour, item count] for each */
    setTrays(trays) {
        this._trays.removeAll();
        for (const [id, name, colour, count] of trays) {
            const item = new PopupMenu.PopupMenuItem(name);
            item.insert_child_below(new St.Widget({
                style_class: 'droptray-dot',
                style: `background-color: ${COLOURS[colour]};`,
                y_align: Clutter.ActorAlign.CENTER,
            }), item.label);
            item.label.x_expand = true;
            item.add_child(new St.Label({text: `${count}`, y_align: Clutter.ActorAlign.CENTER}));
            item.connect('activate', guard('open tray', () => this._open(id)));
            this._trays.addMenuItem(item);
        }
    }

    /** Remembers where the icon is, so that following the pointer costs only comparisons. */
    dragStart() {
        const {origin, size} = this.get_transformed_extents();
        this._left = origin.x;
        this._right = origin.x + size.width;
        this._top = origin.y;
        this._bottom = origin.y + size.height;
    }

    /** Runs on every pointer move of a drag. */
    dragMove(x, y) {
        const inside = x >= this._left && x < this._right && y >= this._top && y < this._bottom;
        if (inside === this._inside)
            return;
        this._inside = inside;
        this._stopHover();
        if (inside) {
            this._hoverId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_MS, guard('drag hover', () => {
                this._hoverId = 0;
                this._pick(Math.round(this._left), Math.round(this._bottom));
                return GLib.SOURCE_REMOVE;
            }, GLib.SOURCE_REMOVE));
        }
    }

    dragEnd() {
        this._stopHover();
        this._inside = false;
        this._left = this._right = this._top = this._bottom = 0; // nothing is inside
    }

    _stopHover() {
        if (this._hoverId)
            GLib.source_remove(this._hoverId);
        this._hoverId = 0;
    }
});
