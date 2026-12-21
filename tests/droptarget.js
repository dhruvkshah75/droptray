// A window that prints the path of every file dropped on it, one JSON list per drop.
//   gjs -m tests/droptarget.js
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

Gtk.init();
const loop = GLib.MainLoop.new(null, false);
const window = new Gtk.Window({
    title: 'droptarget',
    default_width: 300,
    default_height: 200,
    child: new Gtk.Label({label: 'Drop on me'}),
});
const target = Gtk.DropTarget.new(Gdk.FileList.$gtype, Gdk.DragAction.COPY);
target.connect('drop', (_target, list) => {
    print(JSON.stringify(list.get_files().map(f => f.get_path())));
    return true;
});
window.add_controller(target);
window.connect('close-request', () => loop.quit());
window.present();
loop.run();
