import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const MODES = [
    ['auto', 'Whenever I drag a file'],
    ['shake', 'When I shake it'],
    ['indicator', 'Only at the top-bar icon'],
];

export default class DropTrayPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();

        const appear = new Adw.PreferencesGroup({
            title: 'During a drag',
            description: 'Resting on the top-bar icon while you drag always lists all trays.',
        });
        const mode = new Adw.ComboRow({
            title: 'Show the tray', model: Gtk.StringList.new(MODES.map(([, text]) => text)),
        });
        appear.add(mode);
        const spin = (key, title, subtitle, step) => {
            const [min, max] = settings.settings_schema.get_key(key).get_range().recursiveUnpack()[1];
            const row = Adw.SpinRow.new_with_range(min, max, step);
            row.set({title, subtitle});
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            appear.add(row);
            return row;
        };
        const rows = {
            auto: [spin('auto-delay-ms', 'Delay', 'Milliseconds from the start of the drag', 50)],
            shake: [
                spin('shake-reversals', 'Changes of direction', 'Fewer is easier to trigger', 1),
                spin('shake-window-ms', 'Within', 'Milliseconds for the whole shake', 50),
                spin('shake-min-leg', 'Distance', 'Pixels to move each way', 5),
            ],
        };
        const update = () => {
            const current = settings.get_string('trigger-mode');
            mode.selected = MODES.findIndex(([id]) => id === current);
            for (const [id, list] of Object.entries(rows))
                list.forEach(row => (row.visible = id === current));
        };
        mode.connect('notify::selected', () => settings.set_string('trigger-mode', MODES[mode.selected][0]));
        settings.connect('changed::trigger-mode', update);
        update();
        page.add(appear);

        const keyboard = new Adw.PreferencesGroup({title: 'Keyboard'});
        keyboard.add(shortcutRow(window, settings));
        page.add(keyboard);
        window.add(page);
    }
}

function shortcutRow(window, settings) {
    const key = 'toggle-shortcut';
    const label = new Gtk.ShortcutLabel({disabled_text: 'Off', valign: Gtk.Align.CENTER});
    const row = new Adw.ActionRow({title: 'Show or hide the last used tray', activatable: true});
    row.add_suffix(label);
    const update = () => (label.accelerator = settings.get_strv(key)[0] ?? '');
    settings.connect(`changed::${key}`, update);
    update();

    row.connect('activated', () => {
        const dialog = new Adw.Window({
            transient_for: window, modal: true, default_width: 380, default_height: 220, title: 'New shortcut',
        });
        const view = new Adw.ToolbarView({
            // One the desktop already uses never gets here, which is just as well.
            content: new Adw.StatusPage({title: 'Press the new shortcut', description: 'Backspace turns it off, Escape cancels.'}),
        });
        view.add_top_bar(new Adw.HeaderBar());
        dialog.content = view;
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_keys, keyval, _code, state) => {
            const mods = state & Gtk.accelerator_get_default_mod_mask();
            if (!mods && keyval === Gdk.KEY_Escape) {
                dialog.close();
            } else if (!mods && keyval === Gdk.KEY_BackSpace) {
                settings.set_strv(key, []);
                dialog.close();
            } else if (mods & ~Gdk.ModifierType.SHIFT_MASK && Gtk.accelerator_valid(keyval, mods)) {
                // Without a modifier it would take that key away from every app.
                settings.set_strv(key, [Gtk.accelerator_name(Gdk.keyval_to_lower(keyval), mods)]);
                dialog.close();
            }
            return Gdk.EVENT_STOP;
        });
        dialog.add_controller(keys);
        dialog.present();
    });
    return row;
}
