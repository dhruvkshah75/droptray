// A window that prints the path of every file dropped on it or pasted with Ctrl+V, one JSON list each time.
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
const show = list => {
    print(JSON.stringify(list.get_files().map(f => f.get_path())));
    return true;
};
target.connect('drop', (_target, list) => show(list));
window.add_controller(target);
const keys = new Gtk.ShortcutController();
keys.add_shortcut(Gtk.Shortcut.new(Gtk.ShortcutTrigger.parse_string('<Control>v'), Gtk.CallbackAction.new(() => {
    window.get_clipboard().read_value_async(Gdk.FileList.$gtype, 0, null, (clipboard, res) => show(clipboard.read_value_finish(res)));
    return true;
})));
window.add_controller(keys);
window.connect('close-request', () => loop.quit());
window.present();
loop.run();
