// Development-only test hooks. Loaded just when gnome-shell runs with
// DROPTRAY_DEBUG=1 (the test shells), and left out by `make pack`.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {guard, logError} from './safe.js';

const DEBUG_IFACE = `
<node>
  <interface name="org.gnome.Shell.Extensions.DropTray.Debug">
    <!-- ('move', x, y) · ('press', button, 0) · ('release', button, 0), 0 being the primary one ·
         ('key', keyval, 0) · ('down', keyval, 0) · ('up', keyval, 0) · ('scroll', dy, 0) · ('wait', ms, 0); returns when all are done -->
    <method name="Pointer"><arg type="a(sii)" direction="in"/></method>
    <method name="Windows"><arg type="s" direction="out"/></method>
    <method name="State"><arg type="s" direction="out"/></method>
    <!-- full-screen PNG of the test shell, written to the given path; returns when it is saved -->
    <method name="Shot"><arg type="s" direction="in"/></method>
  </interface>
</node>`;
const STEP_MS = 16;

export class DebugService {
    constructor(watcher) {
        this._watcher = watcher;
        // Never in --nested: there GNOME 46 sends it through XTest, which can
        // click in the real session. Made now, not on first use, because an app
        // that opens before there is a pointer misses the first press.
        const device = type => GLib.getenv('DROPTRAY_HEADLESS') === '1'
            ? Clutter.get_default_backend().get_default_seat().create_virtual_device(type)
            : null;
        this._pointer = device(Clutter.InputDeviceType.POINTER_DEVICE);
        this._keyboard = device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._timers = new Set();
        this._frames = [];
        this._paintId = global.stage.connect('before-paint', guard('debug frame', () => this._recordFrame()));
        this._impl = Gio.DBusExportedObject.wrapJSObject(DEBUG_IFACE, {
            PointerAsync: ([steps], invocation) => reply(invocation, () => this._run(steps)),
            Windows: () => JSON.stringify(this._windows()),
            State: () => JSON.stringify({
                drag: this._watcher.session,
                frames: this._frames,
                handlers: this._countHandlers(),
                menu: this._menu(),
            }),
            ShotAsync: ([path], invocation) => reply(invocation, () => this._shot(path)),
        });
        this._impl.export(Gio.DBus.session, '/org/gnome/Shell/Extensions/DropTray');
    }

    destroy() {
        this._impl.unexport();
        global.stage.disconnect(this._paintId);
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers.clear();
        this._pointer = null;
        this._keyboard = null;
        this._watcher = null;
    }

    /** Logs each change in how a tray window was painted, to catch a flicker of one frame. */
    _recordFrame() {
        const actor = global.get_window_actors().find(a => a.meta_window?.title?.startsWith('droptray:tray:'));
        const shown = actor && actor.visible && actor.opacity > 0;
        const [left, top] = shown ? actor.get_transformed_position() : [];
        // The actor includes the shadow, the frame does not.
        const [buffer, inner] = shown ? [actor.meta_window.get_buffer_rect(), actor.meta_window.get_frame_rect()] : [];
        const [x, y] = shown ? [left + inner.x - buffer.x, top + inner.y - buffer.y] : [];
        const frame = {shown: !!shown, at: shown ? [x, y] : null, focused: actor?.meta_window.has_focus() ?? false};
        const last = this._frames.at(-1);
        if (last && `${last.shown} ${last.at} ${last.focused}` === `${frame.shown} ${frame.at} ${frame.focused}`)
            return;
        this._frames.push({time: GLib.get_monotonic_time(), ...frame});
        if (this._frames.length > 100)
            this._frames.shift();
    }

    async _run(steps) {
        if (!this._pointer)
            throw new Error('the scripted pointer works only in `make headless`');
        for (const [what, a, b] of steps) {
            const now = GLib.get_monotonic_time();
            if (what === 'move')
                this._pointer.notify_absolute_motion(now, a, b);
            else if (what === 'press' || what === 'release')
                this._pointer.notify_button(now, a || Clutter.BUTTON_PRIMARY,
                    what === 'press' ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
            else if (what === 'key')
                [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED].forEach(s => this._keyboard.notify_keyval(now, a, s));
            else if (what === 'down' || what === 'up')
                this._keyboard.notify_keyval(now, a, what === 'down' ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
            else if (what === 'scroll')
                this._pointer.notify_scroll_continuous(now, 0, a, Clutter.ScrollSource.FINGER, Clutter.ScrollFinishFlags.NONE);
            else if (what !== 'wait')
                throw new Error(`unknown step ${what}`);
            await this._sleep(what === 'wait' ? a : STEP_MS);
        }
    }

    _sleep(ms) {
        return new Promise(resolve => {
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this._timers.delete(id);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            this._timers.add(id);
        });
    }

    /** The top-bar icon and its menu: what each item says, and where to click. */
    _menu() {
        const centre = actor => {
            const {origin, size} = actor.get_transformed_extents();
            return [origin.x + size.width / 2, origin.y + size.height / 2].map(Math.round);
        };
        const button = Main.panel.statusArea['droptray@dks75'];
        const texts = item => item.get_children().map(c => c.text).filter(t => t);
        const items = button.menu._getMenuItems().flatMap(i => i._getMenuItems?.() ?? [i]);
        return {at: centre(button), isOpen: button.menu.isOpen, items: items.map(i => ({texts: texts(i), at: centre(i)}))};
    }

    _windows() {
        // The same filter as the shell's own window switcher.
        const altTab = global.display.get_tab_list(Meta.TabList.NORMAL_ALL, null).filter(w => !w.skip_taskbar);
        return global.get_window_actors().map(({meta_window: w}) => {
            const {x, y, width, height} = w.get_frame_rect();
            return {title: w.title, frame: [x, y, width, height], focused: w.has_focus(),
                altTab: altTab.includes(w), overview: !w.skip_taskbar};
        });
    }

    /** How many handlers (ours and the shell's) sit on the signals we use. */
    _countHandlers() {
        // GObject cannot count handlers, so block them one by one until none is left.
        const count = (obj, signal) => {
            const mask = GObject.SignalMatchType.ID | GObject.SignalMatchType.UNBLOCKED;
            const signalId = GObject.signal_lookup(signal, obj.constructor.$gtype);
            const ids = [];
            let id;
            while ((id = GObject.signal_handler_find(obj, mask, signalId, 0, null, null, null))) {
                GObject.signal_handler_block(obj, id);
                ids.push(id);
            }
            ids.forEach(i => GObject.signal_handler_unblock(obj, i));
            return ids.length;
        };
        const dnd = global.backend.get_dnd();
        return ['dnd-enter', 'dnd-position-change', 'dnd-leave'].map(s => count(dnd, s))
            .concat(count(global.display.get_selection(), 'owner-changed'))
            .concat(['window-created', 'notify'].map(s => count(global.display, s)));
    }

    async _shot(path) {
        const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
        await new Promise((resolve, reject) => {
            new Shell.Screenshot().screenshot(false, stream, (shooter, res) => {
                try {
                    shooter.screenshot_finish(res);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
        stream.close(null);
    }
}

function reply(invocation, fn) {
    fn().then(() => invocation.return_value(null)).catch(e => {
        logError('debug call', e);
        invocation.return_dbus_error('org.gnome.Shell.Extensions.DropTray.Error', `${e.message}`);
    });
}
