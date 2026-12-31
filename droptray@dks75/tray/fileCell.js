// How one file looks in a tray: its picture, name, type and size.

import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {PREVIEW, THUMB, badge} from './thumbs.js';

const ICON = 0.7; // an icon fills its square, a photo rarely does: this evens them out

/** The picture of a file, or the icon of its type, in a square of `size`. */
export const Thumb = GObject.registerClass(class Thumb extends Gtk.Box {
    _init(size, valign = Gtk.Align.CENTER) {
        // Not hexpand, which it would take over from the picture: alone in a row, that would make it as high as it is wide.
        super._init({width_request: size, height_request: size, hexpand: false, halign: Gtk.Align.CENTER, valign: Gtk.Align.CENTER});
        this._size = size;
        this._file = null;
        this._picture = new Gtk.Picture({
            hexpand: true, vexpand: true, halign: Gtk.Align.CENTER, valign, can_target: false,
        });
        this.append(this._picture);
    }

    /** @param {?TrayFile} file */
    show(file) {
        if (this._file)
            this._file.disconnect(this._changedId);
        this._file = file;
        if (!file)
            return;
        this._changedId = file.connect('changed', () => this._draw());
        file.want(this.scale_factor);
        this._draw();
    }

    /** What to show under the pointer while it is dragged. */
    get dragIcon() {
        return new Gtk.WidgetPaintable({widget: this}).get_current_image();
    }

    _draw() {
        const {texture, info, missing} = this._file;
        this._picture.paintable = texture ? fit(texture, this._size) : this._icon(info);
        this._picture.css_classes = [texture ? 'print' : 'icon', ...missing ? ['missing'] : []];
    }

    _icon(info) {
        const theme = Gtk.IconTheme.get_for_display(this.get_display());
        const size = Math.round(this._size * ICON);
        return info?.get_icon()
            ? theme.lookup_by_gicon(info.get_icon(), size, this.scale_factor, this.get_direction(), 0)
            : theme.lookup_icon('text-x-generic', null, size, this.scale_factor, this.get_direction(), 0);
    }
});

/** The texture shrunk into a square, so that a border hugs the picture and not the square. */
function fit(texture, size) {
    const {width, height} = texture;
    const k = size / Math.max(width, height);
    const [w, h] = [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
    const snapshot = new Gtk.Snapshot();
    snapshot.append_scaled_texture(texture, size < THUMB ? Gsk.ScalingFilter.TRILINEAR : Gsk.ScalingFilter.LINEAR,
        new Graphene.Rect().init(0, 0, w, h));
    return snapshot.to_paintable(new Graphene.Size({width: w, height: h}));
}

/**
 * Lets a widget be dragged as files.
 * @param {TrayWindow} tray
 * @param {() => TrayFile[]} files what to drag; those that are missing stay behind
 * @param {() => ?Gdk.Paintable} icon
 */
export function dragSource(tray, files, icon) {
    const source = new Gtk.DragSource({actions: Gdk.DragAction.COPY});
    source.connect('prepare', () => {
        const list = files().filter(f => !f.missing).map(f => f.file);
        if (list.length === 0)
            return null;
        source.set_icon(icon(), 0, 0);
        // Pass the list itself: GObject.Value.set_boxed() silently stores null in GJS 1.80.
        return Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_array(list));
    });
    source.connect('drag-begin', () => (tray.dragging = true));
    source.connect('drag-end', () => (tray.dragging = false));
    return source;
}

export const FileCell = GObject.registerClass(class FileCell extends Gtk.Box {
    /** @param {TrayWindow} tray */
    _init(tray) {
        super._init({orientation: Gtk.Orientation.VERTICAL, css_classes: ['file'], has_tooltip: true});
        this.file = null;
        this._tray = tray;
        this._thumb = new Thumb(THUMB, Gtk.Align.END);
        this._overlay = new Gtk.Overlay({child: this._thumb, halign: Gtk.Align.CENTER});
        this._name = new Gtk.Label({
            css_classes: ['name'], wrap: true, wrap_mode: Pango.WrapMode.WORD_CHAR, lines: 2,
            ellipsize: Pango.EllipsizeMode.END, justify: Gtk.Justification.CENTER, valign: Gtk.Align.START,
            yalign: 0, width_chars: 1, max_width_chars: 1, hexpand: true, halign: Gtk.Align.FILL,
        });
        this._badge = new Gtk.Label({css_classes: ['badge']});
        this._size = new Gtk.Label();
        const meta = new Gtk.Box({css_classes: ['meta'], spacing: 4, halign: Gtk.Align.CENTER});
        meta.append(this._badge);
        meta.append(this._size);
        this.append(this._overlay);
        this.append(this._name);
        this.append(meta);

        this.add_controller(dragSource(tray, () => tray.group(this.file), () => this._thumb.dragIcon));
        const motion = new Gtk.EventControllerMotion();
        motion.connect('enter', () => {
            if (!this._buttons)
                this._addButtons();
            if (this.file)
                tray.hover(this.file);
        });
        this.add_controller(motion);
        const click = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
        click.connect('pressed', (_click, _n, x, y) => tray.openMenu(this, x, y));
        this.add_controller(click);
        this.connect('query-tooltip', (_cell, _x, _y, _keyboard, tooltip) => this._tooltip(tooltip));
    }

    /** Shows a file, or lets go of the last one (null). Cells are used again as the grid scrolls. */
    show(file) {
        if (this.file)
            this.file.disconnect(this._changedId);
        this.file = file;
        this._large = null;
        this._thumb.show(file);
        this.css_classes = ['file', ...file?.fresh ? ['fresh'] : []];
        if (!file)
            return;
        file.fresh = false;
        this._changedId = file.connect('changed', () => this._draw());
        this._draw();
    }

    /** Made when first needed; the style shows them under the pointer. */
    _addButtons() {
        this._buttons = new Gtk.Box({css_classes: ['actions'], halign: Gtk.Align.CENTER, valign: Gtk.Align.START});
        const icon = names => Gio.ThemedIcon.new_from_names(names);
        this._open = button(icon(['external-link-symbolic', 'document-open-symbolic']), 'Open', null, () => this._tray.openItem(this.file));
        this._reveal = button(icon(['folder-symbolic']), 'Show in Files', null, () => this._tray.reveal(this.file));
        this._buttons.append(this._open);
        this._buttons.append(this._reveal);
        this._buttons.append(button(icon(['list-remove-symbolic']), 'Remove from tray', null, () => this._tray.remove([this.file])));
        this._overlay.add_overlay(this._buttons);
        this._draw();
    }

    _draw() {
        if (!this.file)
            return;
        const {name, missing, size} = this.file;
        this._name.label = name;
        this._name[missing ? 'add_css_class' : 'remove_css_class']('missing');
        this._badge.label = missing ? 'Missing' : badge(name);
        this._badge.visible = this._badge.label !== '';
        this._size.label = size > 0 ? GLib.format_size(size) : '';
        this._size.visible = size > 0;
        if (this._buttons)
            this._open.visible = this._reveal.visible = !missing; // it can only be removed
    }

    /** After a rest on the file: a larger picture, or else its whole name. */
    _tooltip(tooltip) {
        const {file} = this;
        if (!file)
            return false;
        if (!file.texture) {
            tooltip.set_text(file.name);
            return true;
        }
        if (!this._large) {
            this._large = file.picture(PREVIEW * this.scale_factor).then(texture => {
                if (file !== this.file)
                    return;
                this._large = new Gtk.Picture({paintable: fit(texture ?? file.texture, PREVIEW)});
                this.trigger_tooltip_query();
            });
        }
        if (this._large instanceof Promise)
            return false;
        tooltip.set_custom(this._large);
        return true;
    }
});

/** The name of a control without text, for the eye and for a screen reader. */
export function label(widget, text) {
    widget.tooltip_text = text;
    widget.update_property([Gtk.AccessibleProperty.LABEL], [text]);
}

/** @param {string|Gio.Icon} icon */
export function button(icon, text, action_name, clicked) {
    const child = icon instanceof Gio.Icon ? new Gtk.Image({gicon: icon}) : new Gtk.Image({icon_name: icon});
    const widget = new Gtk.Button({child, action_name, css_classes: ['flat'], focus_on_click: false});
    label(widget, text);
    if (clicked)
        widget.connect('clicked', clicked);
    return widget;
}
