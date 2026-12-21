// A window whose whole area can be dragged. Run in a test shell:
//   gjs -m tests/dragsource.js files|text|link|image [PATH...]
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import {programArgs} from 'system';

const [kind, ...paths] = programArgs;
const bytes = (mime, data) => Gdk.ContentProvider.new_for_bytes(mime, new GLib.Bytes(data));
const encode = s => new TextEncoder().encode(s);

function content() {
    switch (kind) {
    case 'files': {
        const list = Gdk.FileList.new_from_array(paths.map(p => Gio.File.new_for_path(p)));
        const value = new GObject.Value();
        value.init(Gdk.FileList.$gtype);
        value.set_boxed(list);
        return Gdk.ContentProvider.new_for_value(value);
    }
    case 'text':
        return bytes('text/plain;charset=utf-8', encode('hello'));
    case 'link': // what browsers offer for a link
        return Gdk.ContentProvider.new_union([
            bytes('text/x-moz-url', encode('https://example.org/\nExample')),
            bytes('text/uri-list', encode('https://example.org/\r\n')),
            bytes('text/plain;charset=utf-8', encode('https://example.org/')),
        ]);
    case 'image': // only the type matters here, so the PNG signature is enough
        return bytes('image/png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    default:
        throw new Error('usage: dragsource.js files|text|link|image [PATH...]');
    }
}

const provider = content();
Gtk.init();
const loop = GLib.MainLoop.new(null, false);
const window = new Gtk.Window({
    title: `dragsource:${kind}`,
    default_width: 300,
    default_height: 200,
    child: new Gtk.Label({label: `Drag me: ${kind}`}),
});
const source = new Gtk.DragSource({content: provider, actions: Gdk.DragAction.COPY});
window.child.add_controller(source);
// Tells the driver that a press will now reach this window.
const motion = new Gtk.EventControllerMotion();
motion.connect('enter', () => (window.title = `dragsource:${kind}:ready`));
window.child.add_controller(motion);
window.connect('close-request', () => loop.quit());
window.present();
loop.run();
