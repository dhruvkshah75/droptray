// The trays and their file on disk. No shell or GTK imports: the extension reads
// the file with `parse`, and `gjs -m` can test all of it.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const TRAYS_FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'droptray', 'trays.json']);

export const COLOURS = {
    yellow: '#FFF2A8',
    pink: '#FFD3DC',
    blue: '#CFE6FF',
    green: '#D5F0C4',
    purple: '#E4D7FB',
    orange: '#FFDDB8',
};
const COLOUR_NAMES = Object.keys(COLOURS);

/**
 * The trays in the bytes of trays.json. Throws if they are not a valid list.
 * @param {Uint8Array} bytes
 */
export function parse(bytes) {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    const valid = data?.version === 1 && Array.isArray(data.trays) && data.trays.every(t =>
        typeof t?.id === 'string' && typeof t.name === 'string' && COLOUR_NAMES.includes(t.colour) &&
        (t.size === undefined || t.size?.length === 2 && t.size.every(Number.isInteger)) &&
        Array.isArray(t.items) && t.items.every(i => typeof i?.uri === 'string'));
    if (!valid)
        throw new Error('not a version 1 list of trays');
    return data.trays;
}

/** What D-Bus and the menu need: [id, name, colour, item count] for each tray. */
export function summary(trays) {
    return trays.map(t => [t.id, t.name, t.colour, t.items.length]);
}

export class Store {
    /**
     * @param {string} path
     * @param {() => void} changed called after every change
     */
    constructor(path, changed) {
        this._file = Gio.File.new_for_path(path);
        this._changed = changed;
        this._saving = false;
        this._dirty = false;
        this.trays = [];
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
        let bytes;
        try {
            [, bytes] = GLib.file_get_contents(path);
        } catch (e) {
            if (e.matches(GLib.FileError, GLib.FileError.NOENT))
                return;
            throw e; // unreadable is not empty: going on would overwrite it
        }
        try {
            this.trays = parse(bytes);
        } catch (e) {
            const broken = `${path}.broken-${Date.now()}`;
            if (GLib.rename(path, broken) !== 0)
                throw new Error(`cannot move the broken ${path} aside`);
            console.warn(`DropTray: ${e.message}; moved to ${broken}`);
        }
    }

    find(id) {
        return this.trays.find(t => t.id === id);
    }

    create(name) {
        let n = this.trays.length + 1;
        while (this.trays.some(t => t.name === `Tray ${n}`))
            n++;
        const last = COLOUR_NAMES.indexOf(this.trays.at(-1)?.colour);
        const tray = {
            id: GLib.uuid_string_random(),
            name: name.trim() || `Tray ${n}`,
            colour: COLOUR_NAMES[(last + 1) % COLOUR_NAMES.length],
            expanded: true,
            items: [],
        };
        this.trays.push(tray);
        this._save();
        return tray;
    }

    rename(id, name) {
        this.find(id).name = name.trim() || this.find(id).name;
        this._save();
    }

    recolour(id, colour) {
        if (!COLOUR_NAMES.includes(colour))
            throw new Error(`no colour ${colour}`);
        this.find(id).colour = colour;
        this._save();
    }

    /** Unfolds a tray, or folds it up. */
    expand(id, expanded) {
        this.find(id).expanded = expanded;
        this._save();
    }

    /** Remembers the size the user gave a tray; until then it is as large as its files need. */
    resize(id, width, height) {
        this.find(id).size = [width, height];
        this._save();
    }

    delete(id) {
        this.trays = this.trays.filter(t => t.id !== id);
        this._save();
    }

    /** Adds files, skipping those already in the tray. */
    addItems(id, uris) {
        const {items} = this.find(id);
        const known = new Set(items.map(i => i.uri));
        const added = new Date().toISOString();
        for (const uri of new Set(uris)) {
            if (!known.has(uri))
                items.push({uri, added});
        }
        this._save();
    }

    removeItems(id, uris) {
        const tray = this.find(id);
        tray.items = tray.items.filter(i => !uris.includes(i.uri));
        this._save();
    }

    /** Writes a new file and renames it into place. One write at a time, always ending with the newest state. */
    _save() {
        this._dirty = true;
        this._write();
        this._changed();
    }

    _write() {
        if (this._saving || !this._dirty)
            return;
        this._saving = true;
        this._dirty = false;
        const json = JSON.stringify({version: 1, trays: this.trays}, null, 2);
        this._file.replace_contents_bytes_async(new GLib.Bytes(new TextEncoder().encode(json)), null, false,
            Gio.FileCreateFlags.PRIVATE, null, (file, res) => {
                this._saving = false;
                try {
                    file.replace_contents_finish(res);
                } catch (e) {
                    console.error(`DropTray: cannot save the trays: ${e.message}`);
                }
                this._write();
            });
    }
}

const MAX_NAME_BYTES = 200; // of the 255 a file system allows, leaving room for " (2)"

/** A name from outside, made safe as one file or folder name: no `/`, no leading dot, never empty. */
export function cleanName(name, fallback) {
    // eslint-disable-next-line no-control-regex
    const safe = name.replace(/[/\u0000-\u001f\u007f]/g, '_').replace(/^[.\s]+/, '').trim();
    const [stem, ext] = split(safe);
    const size = s => new TextEncoder().encode(s).length;
    const chars = [...stem];
    while (chars.length > 1 && size(chars.join('')) + size(ext) > MAX_NAME_BYTES)
        chars.pop();
    return chars.join('') + ext || fallback;
}

/** The n-th choice for a name that may be taken: photo.png, photo (2).png, ... */
export function numbered(name, n) {
    const [stem, ext] = split(name);
    return n === 1 ? name : `${stem} (${n})${ext}`;
}

/** Splits off a short extension: ["photo", ".png"]. */
function split(name) {
    const ext = /(?<=.)\.[^.\s]{1,10}$/u.exec(name)?.[0] ?? '';
    return [name.slice(0, name.length - ext.length), ext];
}
