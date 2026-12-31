// Decides what a drop or the clipboard contains and turns it into files: local files are
// kept as references, image data is saved under ~/DropTray/<tray name>/.

import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isFileDrag} from '../lib/triggers.js';
import {cleanName, numbered} from './store.js';

Gio._promisify(Gdk.Drop.prototype, 'read_async', 'read_finish');
Gio._promisify(Gdk.Drop.prototype, 'read_value_async', 'read_value_finish');
Gio._promisify(Gdk.Clipboard.prototype, 'read_async', 'read_finish');
Gio._promisify(Gdk.Clipboard.prototype, 'read_value_async', 'read_value_finish');
Gio._promisify(Gio.File.prototype, 'query_info_async', 'query_info_finish');
Gio._promisify(Gio.File.prototype, 'read_async', 'read_finish');
Gio._promisify(Gio.File.prototype, 'create_async', 'create_finish');
Gio._promisify(Gio.File.prototype, 'delete_async', 'delete_finish');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async', 'read_bytes_finish');
Gio._promisify(Gio.OutputStream.prototype, 'write_bytes_async', 'write_bytes_finish');
Gio._promisify(Gio.OutputStream.prototype, 'close_async', 'close_finish');

const HOME = GLib.getenv('DROPTRAY_DIR') || GLib.build_filenamev([GLib.get_home_dir(), 'DropTray']);
const MAX_IMAGE_BYTES = 100 * 1024 * 1024;
const CHUNK = 64 * 1024;
// Paths that disappear: sandboxes, mounts, and Firefox's own copy of a dragged image.
const TEMPORARY = /^\/(run\/user\/|tmp\/dnd_file)/;
const PRIORITY = GLib.PRIORITY_DEFAULT;

/**
 * Links are taken too: only fetching one shows whether it is an image.
 * @param {Gdk.Drop|Gdk.Clipboard} source
 */
export function accepts(source) {
    const types = source.get_formats().get_mime_types();
    return isFileDrag(types) || types.includes('text/x-moz-url') || types.includes('text/uri-list');
}

/**
 * Reads a drop, and finishes it, or the clipboard.
 * @param {Gdk.Drop|Gdk.Clipboard} source
 * @param {string} trayName names the folder for saved files
 * @returns {Promise<{uris: string[], message: ?string}>} the files, and what to tell the user if something was refused
 */
export async function importFrom(source, trayName) {
    const folder = GLib.build_filenamev([HOME, cleanName(trayName, 'Tray')]);
    const isDrop = source instanceof Gdk.Drop;
    try {
        let url;
        try {
            const formats = source.get_formats();
            const types = formats.get_mime_types();
            const files = await localFiles(source, formats);
            if (files.length > 0)
                return await keepFiles(files, folder);
            // A screenshot has no name of its own.
            const unnamed = isDrop ? 'image' : GLib.DateTime.new_now_local().format('Pasted %Y-%m-%d %H-%M-%S');
            const image = await offeredImage(source, types, folder, unnamed);
            if (image)
                return {uris: [image], message: null};
            url = await offeredUrl(source, types);
        } finally {
            if (isDrop)
                source.finish(Gdk.DragAction.COPY); // before a download, so the source need not wait for it
        }
        return {uris: [await fetchImage(url, folder)], message: null};
    } catch (e) {
        if (!(e instanceof Refused || e instanceof GLib.Error)) // a bug, not a problem with what was offered
            logError(e, 'reading a drop');
        return {uris: [], message: e.message};
    }
}

async function localFiles(source, formats) {
    if (!['text/uri-list', 'application/vnd.portal.filetransfer', 'application/vnd.portal.files'].some(t => formats.contain_mime_type(t)))
        return [];
    const list = await source.read_value_async(Gdk.FileList.$gtype, PRIORITY, null).catch(() => null);
    const files = [];
    for (const file of list?.get_files() ?? []) {
        // Snap Firefox names a copy of the image in its private /tmp, which is not there for us.
        if (file.get_path() && await exists(file))
            files.push(file);
    }
    return files;
}

function exists(file) {
    return file.query_info_async('standard::type', Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, PRIORITY, null)
        .then(() => true, () => false);
}

async function keepFiles(files, folder) {
    const uris = [];
    let message = null;
    for (const file of files) {
        try {
            uris.push(TEMPORARY.test(file.get_path())
                ? await save(await file.read_async(PRIORITY, null), file.get_basename(), folder)
                : file.get_uri());
        } catch (e) {
            message = `Could not copy ${file.get_basename()}: ${e.message}`;
        }
    }
    return {uris, message};
}

/** Saves the image data on offer. Null if there is none, or it is not really an image. */
async function offeredImage(source, types, folder, unnamed) {
    // Chrome offers the original file under its name. Firefox re-encodes the
    // image into every type it lists, so take the lossless one.
    const type = types.find(t => t.startsWith('application/octet-stream;name=')) ??
        types.find(t => t === 'image/png') ?? types.find(t => t.startsWith('image/'));
    if (!type)
        return null;
    let name = /;name="?([^"]*)/.exec(type)?.[1];
    if (!name && types.includes('application/x-moz-file-promise-dest-filename'))
        name = await readText(source, 'application/x-moz-file-promise-dest-filename').catch(() => null);
    try {
        const [stream] = await source.read_async([type], PRIORITY, null);
        return await save(stream, name || unnamed, folder, MAX_IMAGE_BYTES);
    } catch (e) {
        if (e instanceof NotAnImage)
            return null;
        throw e;
    }
}

async function offeredUrl(source, types) {
    const type = ['text/x-moz-url', 'text/uri-list'].find(t => types.includes(t));
    const lines = type ? (await readText(source, type)).split(/\r?\n/) : [];
    return lines.find(l => l && !l.startsWith('#')) ?? '';
}

async function readText(source, type) {
    const [stream] = await source.read_async([type], PRIORITY, null);
    const {bytes} = await fill(stream, CHUNK);
    // Browsers send UTF-16 for their own types; any ASCII in it leaves zero bytes.
    const data = bytes.toArray();
    return new TextDecoder(data.includes(0) ? 'utf-16le' : 'utf-8').decode(data).replace(/\0+$/, '');
}

async function fetchImage(url, folder) {
    if (/^data:/i.test(url))
        return save(Gio.MemoryInputStream.new_from_bytes(dataBytes(url)), 'image', folder, MAX_IMAGE_BYTES);
    if (!/^https?:/i.test(url))
        throw new NotAnImage();
    const name = GLib.path_get_basename(url.replace(/[?#].*$/, ''));
    return save(await Gio.File.new_for_uri(url).read_async(PRIORITY, null),
        GLib.uri_unescape_string(name, null) ?? name, folder, MAX_IMAGE_BYTES);
}

function dataBytes(url) {
    const comma = url.indexOf(',');
    const body = GLib.uri_unescape_bytes(url.slice(comma + 1), -1, null);
    return /;base64$/i.test(url.slice(0, comma))
        ? new GLib.Bytes(GLib.base64_decode(new TextDecoder().decode(body.toArray())))
        : body;
}

class Refused extends Error {}

class NotAnImage extends Refused {
    constructor() {
        super('Only files and images can be kept here');
    }
}

/**
 * Writes a stream to a new file in `folder` and returns its URI. With a limit,
 * the data must be an image no larger than that, and gets the matching extension.
 */
async function save(stream, name, folder, limit = 0) {
    const first = await fill(stream, CHUNK);
    let {bytes} = first;
    name = cleanName(limit ? imageName(name, bytes) : name, 'file');
    if (GLib.mkdir_with_parents(folder, 0o755) !== 0)
        throw new Refused(`Cannot create ${folder}`);
    const [file, out] = await createNew(folder, name);
    try {
        let total = 0;
        while (bytes.get_size() > 0) {
            total += bytes.get_size();
            if (limit && total > limit)
                throw new Refused('That image is larger than 100 MB');
            while (bytes.get_size() > 0) {
                const n = await out.write_bytes_async(bytes, PRIORITY, null);
                bytes = bytes.new_from_bytes(n, bytes.get_size() - n);
            }
            bytes = first.ended ? bytes : await stream.read_bytes_async(CHUNK, PRIORITY, null);
        }
        await out.close_async(PRIORITY, null);
    } catch (e) {
        await file.delete_async(PRIORITY, null).catch(() => {});
        throw e;
    }
    return file.get_uri();
}

/** Never overwrites: takes the first free name. */
async function createNew(folder, name) {
    for (let n = 1; ; n++) {
        const file = Gio.File.new_for_path(GLib.build_filenamev([folder, numbered(name, n)]));
        try {
            return [file, await file.create_async(Gio.FileCreateFlags.NONE, PRIORITY, null)];
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                throw e;
        }
    }
}

/** Reads until `size` bytes or the end: a single read of a pipe may return very little. */
async function fill(stream, size) {
    const parts = [];
    let length = 0;
    let ended = false;
    while (length < size && !ended) {
        const part = (await stream.read_bytes_async(size - length, PRIORITY, null)).toArray();
        ended = part.length === 0;
        parts.push(part);
        length += part.length;
    }
    const all = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.length;
    }
    return {bytes: new GLib.Bytes(all), ended};
}

const EXTENSIONS = {'jpeg': 'jpg', 'svg+xml': 'svg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico', 'x-ms-bmp': 'bmp'};

/** Gives the name the extension its data calls for. The data decides, not the name or the server. */
export function imageName(name, bytes) {
    const [type] = Gio.content_type_guess(null, bytes.toArray());
    if (!type.startsWith('image/'))
        throw new NotAnImage();
    const [named] = Gio.content_type_guess(name, null);
    if (named === type)
        return name;
    const subtype = type.slice('image/'.length);
    const stem = Gio.content_type_is_unknown(named) ? name : name.replace(/\.[^.]*$/, '');
    return `${stem || 'image'}.${EXTENSIONS[subtype] ?? subtype}`;
}
