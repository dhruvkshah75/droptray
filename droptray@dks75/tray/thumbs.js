// The files of a tray as the grid sees them: name, size, whether they are still
// there, and a small picture. Everything is read asynchronously.

import Gdk from 'gi://Gdk?version=4.0';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.File.prototype, 'read_async', 'read_finish');
Gio._promisify(GdkPixbuf.Pixbuf, 'new_from_stream_at_scale_async', 'new_from_stream_finish');

export const THUMB = 80;
export const PREVIEW = 320;
const MAX_IMAGE_BYTES = 50 * 1000 * 1000;
const ATTRIBUTES = 'standard::type,standard::size,standard::content-type,standard::icon,time::modified,time::modified-usec,' +
    'thumbnail::path,thumbnail::is-valid';
const PRIORITY = GLib.PRIORITY_DEFAULT_IDLE; // drawing and scrolling go first

/** The type to print next to a file: its extension, if that is short enough to be one. */
export function badge(name) {
    return /.\.([^.\s]{1,4})$/.exec(name)?.[1].toUpperCase() ?? '';
}

/** "6 items · 14.2 MB". Folders and missing files have no size. */
export function summarise(files) {
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    const count = `${files.length} item${files.length === 1 ? '' : 's'}`;
    return bytes > 0 ? `${count} · ${GLib.format_size(bytes)}` : count;
}

export const TrayFile = GObject.registerClass({
    Signals: {changed: {}},
}, class TrayFile extends GObject.Object {
    /**
     * @param {string} uri
     * @param {boolean} fresh just dropped, so its arrival is worth showing
     */
    _init(uri, fresh) {
        super._init();
        this.uri = uri;
        this.file = Gio.File.new_for_uri(uri);
        this.name = this.file.get_basename();
        this.fresh = fresh;
        this.info = null; // until read, and when missing
        this.missing = false;
        this.texture = null; // null: show the icon of its type
        this._scale = 0; // set once something shows its picture
    }

    get size() {
        return this.info?.get_file_type() === Gio.FileType.REGULAR ? this.info.get_size() : 0;
    }

    /** Looks at the file again, and says so if it changed. Never throws. */
    async check() {
        const before = this._state();
        try {
            this.info = await this.file.query_info_async(ATTRIBUTES, Gio.FileQueryInfoFlags.NONE, PRIORITY, null);
            this.missing = false;
        } catch (e) {
            this.info = null;
            // Any other error, such as no permission, does not mean it is gone.
            this.missing = e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ||
                e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_MOUNTED);
        }
        if (this._state() === before)
            return;
        this.emit('changed');
        this._loadTexture();
    }

    /** Asks for the picture; `changed` follows when there is one. */
    want(scale) {
        if (scale <= this._scale)
            return;
        this._scale = scale;
        this._loadTexture();
    }

    /** A picture at most `size` pixels wide and high, or null if there is none to be had. */
    async picture(size) {
        const {info} = this;
        if (!info)
            return null;
        const cached = info.get_attribute_boolean('thumbnail::is-valid') && info.get_attribute_byte_string('thumbnail::path');
        const image = info.get_content_type()?.startsWith('image/') && info.get_size() <= MAX_IMAGE_BYTES;
        if (!cached && !image)
            return null;
        const file = cached && (size <= THUMB * 2 || !image) ? Gio.File.new_for_path(cached) : this.file;
        try {
            const stream = await file.read_async(PRIORITY, null);
            const pixbuf = await GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(stream, size, size, true, null);
            return Gdk.Texture.new_for_pixbuf(pixbuf.apply_embedded_orientation());
        } catch {
            return null; // damaged, or a format without a loader: its icon will do
        }
    }

    async _loadTexture() {
        const state = this._state();
        if (!this._scale || !this.info)
            return;
        const texture = await this.picture(THUMB * this._scale);
        if (texture === this.texture || this._state() !== state)
            return;
        this.texture = texture;
        this.emit('changed');
    }

    _state() {
        const {info} = this;
        return `${this.missing} ${info?.get_size()} ${info?.get_modification_date_time()?.format_iso8601()}`;
    }
});
