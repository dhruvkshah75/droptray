// Scripted drags, run by `make drive` inside headless shells, one per part:
//   gjs -m tests/drive.js drags|tray|triggers|prefs|idle|trays|restored|imports|looks|size|clipboard|many|cpu
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {exit, programArgs} from 'system';

import {APP_ID, IFACE, PATH} from '../droptray@dks75/lib/iface.js';

const UUID = 'droptray@dks75';
let failures = 0;
function check(name, cond, detail = '') {
    print(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : ` ${detail}`}`);
    if (!cond)
        failures++;
}

const loop = GLib.MainLoop.new(null, false);
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (r(), GLib.SOURCE_REMOVE)));

function call(path, iface, method, signature = null, args = []) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call('org.gnome.Shell', path, iface, method,
            signature ? new GLib.Variant(signature, args) : null, null, Gio.DBusCallFlags.NONE, 20000, null, (bus, res) => {
                try {
                    resolve(bus.call_finish(res).recursiveUnpack()[0]);
                } catch (e) {
                    reject(e);
                }
            });
    });
}
const debug = (...args) => call('/org/gnome/Shell/Extensions/DropTray', 'org.gnome.Shell.Extensions.DropTray.Debug', ...args);
const pointer = steps => debug('Pointer', '(a(sii))', [steps]);
const state = async () => JSON.parse(await debug('State'));
const windows = async () => JSON.parse(await debug('Windows'));
const extension = method => call('/org/gnome/Shell', 'org.gnome.Shell.Extensions', method, '(s)', [UUID]);

const property = (method, signature, ...value) => call('/org/gnome/Shell', 'org.freedesktop.DBus.Properties',
    method, signature, ['org.gnome.Shell', 'OverviewActive', ...value]);
const overviewActive = () => property('Get', '(ss)');

/** Waits until fn returns something truthy (an error counts as "not yet"). */
async function until(what, fn) {
    for (let i = 0; i < 50; i++) {
        const value = await Promise.resolve().then(fn).catch(() => null);
        if (value)
            return value;
        await sleep(100);
    }
    throw new Error(`timed out waiting for ${what}`);
}

function line([x0, y0], [x1, y1], steps = 15) {
    return Array.from({length: steps}, (_, i) => {
        const t = (i + 1) / steps;
        return ['move', Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t)];
    });
}

const centre = ({frame: [x, y, w, h]}) => [x + Math.round(w / 2), y + Math.round(h / 2)];
const find = async prefix => (await windows()).find(w => w.title?.startsWith(prefix));

/** Opens a dragsource window, runs fn(centre) once it can be dragged, and closes it. */
async function withSource(kind, paths, fn) {
    const app = Gio.Subprocess.new(['gjs', '-m', 'tests/dragsource.js', kind, ...paths], Gio.SubprocessFlags.NONE);
    try {
        return await fn(await until(`the ${kind} window`, async () => {
            const win = await find(`dragsource:${kind}`);
            const [x, y] = centre(win);
            await pointer([['move', x + 5, y], ['move', x, y]]);
            return win.focused && win.title.endsWith(':ready') && [x, y];
        }));
    } finally {
        app.force_exit();
        await until(`the ${kind} window to close`, async () => !await find('dragsource:'));
    }
}

/** Drags out of a fresh dragsource window and returns the session seen mid-drag. */
function drag(kind, paths = []) {
    return withSource(kind, paths, async from => {
        const to = [from[0] + 260, from[1] + 220];
        await pointer([['press', 0, 0], ...line(from, to), ['wait', 100, 0]]);
        const {drag: session} = await state();
        await pointer([['release', 0, 0], ['wait', 200, 0]]);
        return {session, to, after: (await state()).drag};
    });
}

const TrayProxy = Gio.DBusProxy.makeProxyWrapper(IFACE);
const tray = new TrayProxy(Gio.DBus.session, APP_ID, PATH, null, null, Gio.DBusProxyFlags.DO_NOT_AUTO_START);
const trayRunning = () => tray.g_name_owner !== null;
const trayPid = () => Gio.DBus.session.call_sync('org.freedesktop.DBus', '/', 'org.freedesktop.DBus',
    'GetConnectionUnixProcessID', new GLib.Variant('(s)', [APP_ID]), null, 0, -1, null).deepUnpack()[0];
const trayGone = () => until('the tray to go', async () => !await find('droptray:'));
async function killTray() {
    if (trayRunning())
        Gio.Subprocess.new(['kill', '-9', `${trayPid()}`], Gio.SubprocessFlags.NONE).wait(null);
    await until('the tray app to die', () => !trayRunning());
    await trayGone();
}
async function hideTray() {
    for (const [id] of await list())
        await tray.HideTrayAsync(id);
    await trayGone();
    await sleep(150); // shown again at once, a window comes back empty (see Notes, checkpoint 4)
}
const list = async () => (await tray.ListTraysAsync())[0];
const counts = async () => (await list()).map(t => t[3]);
const trayCount = async () => (await counts())[0];

const DELAY = 300; // the default of auto-delay-ms
const SHADOW = 24; // how far a tray's shadow reaches

/** Pixels outside `frame` and its shadow (and the clock) that differ between two screenshots. */
function changedOutside(a, b, [fx, fy, fw, fh]) {
    const [p, q] = [a, b].map(path => GdkPixbuf.Pixbuf.new_from_file(path));
    const [s, t, n, stride] = [p.get_pixels(), q.get_pixels(), p.n_channels, p.rowstride];
    let changed = 0;
    for (let y = 40; y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
            const i = y * stride + x * n;
            if ((s[i] !== t[i] || s[i + 1] !== t[i + 1]) && !(x >= fx - SHADOW && x < fx + fw + SHADOW && y >= fy - SHADOW && y < fy + fh + SHADOW))
                changed++;
        }
    }
    return changed;
}

/** The middle of the picture of the i-th file of an unfolded tray that was not resized. */
const cell = ({frame: [x, y]}, i) => [x + 60 + 90 * (i % 3), y + 60 + 124 * Math.floor(i / 3)];

/** Drags files until the tray shows. Returns its window and the time that took, still mid-drag. */
async function dragUntilTray(from, to, name) {
    const seen = (await state()).frames.at(-1)?.time ?? 0;
    const shotDir = GLib.path_get_dirname(GLib.getenv('SHELL_LOG'));
    const shots = [];
    const shot = async () => {
        const path = `${shotDir}/${name}-${shots.length}.png`;
        await debug('Shot', '(s)', [path]);
        shots.push(path);
    };
    await shot();
    const moving = pointer([['press', 0, 0], ...line(from, to)]);
    let shown, session;
    await until('the tray to show', async () => {
        await shot();
        const s = await state();
        session = s.drag;
        shown = s.frames.find(f => f.time > seen && f.shown);
        return shown;
    });
    await moving;
    await shot();
    const win = await find('droptray:');
    const frames = (await state()).frames.filter(f => f.time > seen);
    const inside = f => `${f.at}` === `${win.frame.slice(0, 2)}`;
    check(`${name}: painted only in its final place`, frames.filter(f => f.shown).every(inside), JSON.stringify(frames));
    check(`${name}: never painted with the focus`, frames.every(f => !f.focused), JSON.stringify(frames));
    // The moving drag icon accounts for a few thousand pixels, a misplaced tray for 96000.
    const stray = shots.slice(1).map(s => changedOutside(shots[0], s, win.frame));
    check(`${name}: ${shots.length} screenshots change only there`, stray.every(n => n < 5000), `${stray}`);
    check(`${name}: focus stays with the source`, !win.focused && (await find('dragsource:')).focused);
    check(`${name}: not in Alt+Tab or the overview`, !win.altTab && !win.overview, JSON.stringify(win));
    return {win, ms: (shown.time - session.start) / 1000 - DELAY};
}

/** Lets go of the drag: the source must still have the focus afterwards. */
async function letGo(name) {
    const last = (await state()).frames.at(-1).time;
    await pointer([['release', 0, 0], ['wait', 300, 0]]);
    const taken = (await state()).frames.some(f => f.time > last && f.focused);
    check(`${name}: focus stays with the source after the drag`, !taken && (await find('dragsource:')).focused);
}

/** Opens droptarget.js. `take(from)` drags from there onto it, `paste()` pastes; both return the paths that arrive. */
async function openTarget() {
    const app = Gio.Subprocess.new(['gjs', '-m', 'tests/droptarget.js'], Gio.SubprocessFlags.STDOUT_PIPE);
    const out = new Gio.DataInputStream({base_stream: app.get_stdout_pipe()});
    const to = centre(await until('the drop target', async () => {
        const win = await find('droptarget');
        return win?.focused && win.frame[2] > 0 && win;
    }));
    const take = async from => {
        await pointer([['move', ...from], ['wait', 50, 0], ['press', 0, 0], ...line(from, to), ['wait', 100, 0]]);
        await pointer([['release', 0, 0], ['wait', 200, 0]]);
        return next();
    };
    const paste = async () => {
        await click(to);
        await press(CTRL, 'v');
        return next();
    };
    const next = () => {
        return new Promise((resolve, reject) => {
            const timeout = new Gio.Cancellable();
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => (timeout.cancel(), GLib.SOURCE_REMOVE));
            out.read_line_async(0, timeout, (_o, res) => {
                try {
                    resolve(JSON.parse(out.read_line_finish_utf8(res)[0]));
                    GLib.source_remove(id);
                } catch (e) {
                    reject(e);
                }
            });
        });
    };
    return {take, paste, close: () => app.force_exit()};
}

async function trayTests(files) {
    const away = ([x, y]) => [x + 180, y + 150];

    await killTray();
    const cold = [];
    for (let i = 0; i < 3; i++) {
        await killTray();
        await withSource('files', files, async from => {
            const {win, ms} = await dragUntilTray(from, away(from), `cold${i}`);
            cold.push(ms);
            await pointer([...line(away(from), centre(win), 5), ['wait', 100, 0]]);
            await letGo(`cold${i}, dropped on the tray`);
        });
    }
    check('the tray holds the 3 files', await trayCount() === 3, `${await trayCount()}`);
    const [, comm] = GLib.file_get_contents(`/proc/${trayPid()}/comm`);
    check('top shows the app as droptray', new TextDecoder().decode(comm) === 'droptray\n');

    await pointer([['move', ...centre(await find('droptray:'))], ['press', 0, 0], ['release', 0, 0], ['wait', 100, 0]]);
    check('a click focuses the tray', (await find('droptray:')).focused);

    const before = (await find('droptray:')).frame;
    check('after the drop it is unfolded', before[2] === 300, `${before}`);
    const target = await openTarget();
    const got = [];
    for (let i = 0; i < files.length; i++)
        got.push(...await target.take(cell({frame: before}, i)));
    target.close();
    check('each file comes back out', `${got}` === `${files}`, `${got}`);
    check('files stay after dragging them out', await trayCount() === 3);
    check('dragging out does not move the tray', `${(await find('droptray:')).frame}` === `${before}`);

    const warm = [];
    for (let i = 0; i < 5; i++) {
        await hideTray();
        await withSource('files', files, async from => {
            warm.push((await dragUntilTray(from, away(from), `warm${i}`)).ms);
            await letGo(`warm${i}`);
            check(`warm${i}: let go elsewhere, it goes`, !await find('droptray:'));
        });
    }
    const times = l => l.map(ms => ms.toFixed(0)).join(', ');
    print(`     from the end of the delay to a visible tray, ms: cold ${times(cold)}; warm ${times(warm)}`);

    await hideTray();
    await withSource('files', files, async from => {
        await dragUntilTray(from, away(from), 'crash');
        await killTray();
        await pointer([...line(away(from), from, 5), ['release', 0, 0], ['wait', 200, 0]]);
        check('killing the tray app mid-drag: the drag still ends', (await state()).drag === null);
        await pointer([['move', from[0] + 5, from[1]], ['move', ...from]]);
        await dragUntilTray(from, away(from), 'after-crash');
        await letGo('after-crash');
    });
}

const SCHEMA = 'org.gnome.shell.extensions.droptray';
const gsettings = (...args) => Gio.Subprocess.new(['gsettings', '--schemadir', `${UUID}/schemas`, ...args],
    Gio.SubprocessFlags.STDOUT_PIPE).communicate_utf8(null, null)[1].trim();
const set = async (key, value) => {
    gsettings('set', SCHEMA, key, value);
    await sleep(200); // for the shell to hear of it
};
const SUPER = 0xffeb;
const superZ = () => pointer([['down', SUPER, 0], ['key', 122, 0], ['up', SUPER, 0], ['wait', 400, 0]]);

/** What makes a tray come and go: each trigger, the end of the drag, the shortcut. */
async function triggerTests(files) {
    const shown = () => find('droptray:tray:');
    /** Runs `steps` as a drag that starts at the source; fn then looks, still mid-drag. */
    const during = (steps, fn) => withSource('files', files, async from => {
        await pointer([['press', 0, 0], ...steps(from)]);
        const result = await fn(from);
        await pointer(release);
        return result;
    });
    const move = ([x, y]) => line([x, y], [x + 180, y + 150]);
    const shake = ([x, y]) => Array.from({length: 7}, (_, i) => line([x + (i % 2) * 90, y], [x + ((i + 1) % 2) * 90, y], 5)).flat();

    // The shortcut, with no tray yet.
    await superZ();
    await until('a focused tray from the shortcut', async () => (await shown())?.focused);
    check('the shortcut makes and focuses the first tray', true);
    await sleep(400);
    await type('Photos'); // and no Enter
    await superZ();
    check('the shortcut hides it, and keeps the name being typed', !await shown() && (await list())[0][1] === 'Photos', JSON.stringify(await list()));
    await superZ();
    check('and shows it again', (await shown())?.focused, JSON.stringify(await shown()));

    // Where it was is remembered.
    const grip = at(await shown(), LIP);
    await pointer([['move', ...grip], ['press', 0, 0], ...line(grip, [grip[0] + 800, grip[1] + 60]), ...release]);
    const {frame} = await shown();
    await superZ();
    await superZ();
    check('it comes back where it was', `${(await shown()).frame}` === `${frame}`, `${(await shown())?.frame} wanted ${frame}`);
    await during(move, async () => check('a tray the user opened does not move for a drag', `${(await shown()).frame}` === `${frame}`));
    check('nor hide after it', `${(await shown())?.frame}` === `${frame}`);
    await superZ();
    const [[id]] = await list();
    await set('positions', `{'${id}': (5000, 5000), 'deleted': (1, 1)}`);
    await superZ();
    const [x, y, w, h] = (await shown()).frame;
    check('a position off the screen is moved onto it', x + w === 1400 && y + h === 900, `${[x, y, w, h]}`);
    await superZ();
    check('positions of deleted trays are forgotten', gsettings('get', SCHEMA, 'positions') === `{'${id}': (${x}, ${y})}`, gsettings('get', SCHEMA, 'positions'));

    await superZ();
    await withSource('files', files, async from => {
        await pointer([['press', 0, 0], ...line(from, at(await shown(), NAME)), ...release]);
    });
    check('a drop on the name is a drop into the tray', await trayCount() === files.length && (await list())[0][1] === 'Photos', JSON.stringify(await list()));
    await click(cell(await shown(), 0));
    await pointer([['down', CTRL, 0], ['key', 97, 0], ['up', CTRL, 0], ['key', 0xffff, 0], ['wait', 500, 0]]);
    await superZ();

    // Auto.
    const places = gsettings('get', SCHEMA, 'positions');
    await during(from => line(from, [from[0] + 60, from[1]], 5), () => null);
    await sleep(600);
    check('auto: a drag shorter than the delay shows nothing', !await shown());
    await set('auto-delay-ms', '900');
    await during(from => [...move(from), ['wait', 250, 0]], async () => check('auto: the delay setting applies at once', !await shown()));
    await sleep(900);
    await set('auto-delay-ms', '300');
    await during(from => [...move(from), ['wait', 300, 0]], async () => {
        const win = await shown();
        check('auto: the tray appears, folded up', win?.frame[2] === 220 && !win.focused, JSON.stringify(win));
    });
    check('auto: let go elsewhere, it goes', !await shown());
    check('and its place is not remembered', gsettings('get', SCHEMA, 'positions') === places);
    await during(from => [...move(from), ['wait', 300, 0]], async from => {
        await pointer(line([from[0] + 180, from[1] + 150], centre(await shown()), 5));
    });
    await until('the drop', async () => await trayCount() === files.length);
    check('auto: dropped into, it stays', !!await shown());

    // Unfolding at the bottom of the screen.
    await hideTray();
    await withSource('files', files, async from => {
        await pointer([['press', 0, 0], ...line(from, [1100, 700]), ['wait', 300, 0]]);
        await pointer([...line([1100, 700], centre(await shown()), 5), ...release]);
        await sleep(400);
        const [, top, wide, high] = (await shown()).frame;
        check('unfolded near the bottom it stays on screen', wide === 300 && top + high <= 900, `${(await shown()).frame}`);
    });
    await hideTray();

    // Shake.
    await set('trigger-mode', 'shake');
    await during(from => [...move(from), ['wait', 600, 0]], async () => check('shake: a plain drag shows nothing', !await shown()));
    await during(from => [...shake(from), ['wait', 200, 0]], async () => check('shake: a shake shows the tray', !!await shown()));
    check('shake: let go elsewhere, it goes', !await shown());

    // Only at the icon.
    await set('trigger-mode', 'indicator');
    await during(from => [...shake(from), ['wait', 600, 0]], async () => check('indicator: no drag shows a tray', !await shown()));
    await withSource('files', files, async from => {
        check('indicator: the icon still opens the picker', !!await dragToPicker(from));
        await pointer(release);
        await pickerGone();
    });
    await set('trigger-mode', 'auto');

    await set('toggle-shortcut', "['<Super>y']");
    await superZ();
    check('a changed shortcut frees the old one', !await shown());
    await set('toggle-shortcut', "['<Super>z']");

    // Turned off in the middle of a drag, with the timer running and an open tray.
    await superZ();
    check('the shortcut works again', !!await shown());
    const last = (await shown()).frame;
    await during(from => line(from, [from[0] + 60, from[1]], 3), async () => {
        await extension('DisableExtension');
        await sleep(600);
        check('turned off mid-drag: the app and its name are gone', !trayRunning());
        await extension('EnableExtension');
        await until('the extension', state);
    }).catch(() => null); // its pointer went with it
    await sleep(300);
    const [px, py] = last;
    check('and the place of the open tray is kept', gsettings('get', SCHEMA, 'positions').includes(`(${px}, ${py})`), gsettings('get', SCHEMA, 'positions'));
}

/** The settings window: pick a trigger, change the shortcut and turn it off. */
async function prefsTests() {
    Gio.Subprocess.new(['gnome-extensions', 'prefs', UUID], Gio.SubprocessFlags.NONE);
    const win = await until('the settings', async () => {
        const w = await find('DropTray');
        return w?.focused && w.frame[2] > 0 && w;
    });
    await sleep(1000);
    await shotTo('prefs');
    const on = dy => [win.frame[0] + 320, win.frame[1] + dy];
    const shortcut = () => gsettings('get', SCHEMA, 'toggle-shortcut');
    const change = async (...keys) => {
        await click(on(323));
        const dialog = await until('the shortcut dialog', async () => (await find('New shortcut'))?.focused);
        await sleep(300);
        await shotTo('prefs-shortcut');
        await pointer([...keys, ['wait', 500, 0]]);
        return dialog;
    };
    await change(['down', SUPER, 0], ['key', 121, 0], ['up', SUPER, 0]);
    check('a new shortcut is taken', shortcut() === "['<Super>y']" && !await find('New shortcut'), shortcut());
    await change(['key', 121, 0]);
    check('a key without a modifier is not', shortcut() === "['<Super>y']" && !!await find('New shortcut'), shortcut());
    await pointer([['key', 0xff1b, 0], ['wait', 500, 0]]);
    await change(['key', 0xff1b, 0]);
    check('Escape changes nothing', shortcut() === "['<Super>y']" && !await find('New shortcut'), shortcut());
    await change(['key', 0xff08, 0]);
    check('Backspace turns it off', shortcut() === '@as []', shortcut());

    await click(on(150));
    await pointer([['key', 0xff54, 0], ['key', 0xff0d, 0], ['wait', 500, 0]]);
    check('the trigger can be changed', gsettings('get', SCHEMA, 'trigger-mode') === "'shake'", gsettings('get', SCHEMA, 'trigger-mode'));
    await shotTo('prefs-shake');
}

/** CPU during 10 seconds of dragging text, which we ignore, and then files; and with a tray open at rest. */
async function cpuTests(files) {
    const used = async (what, seconds, fn) => {
        const pids = {'gnome-shell': Number(GLib.getenv('SHELL_PID')), ...trayRunning() && {'tray app': trayPid()}};
        const before = Object.values(pids).map(ticks);
        await fn();
        const cpu = Object.entries(pids).map(([name, pid], i) => `${name} ${((ticks(pid) - before[i]) / seconds).toFixed(1)}%`);
        print(`     ${what}, ${seconds} s: ${cpu.join(', ')}`); // 100 ticks a second
    };
    for (const [kind, paths] of [['text', []], ['files', files]]) {
        await withSource(kind, paths, async from => {
            await pointer([['press', 0, 0], ...line(from, [from[0], from[1] + 100]), ['wait', 1000, 0]]); // the tray is up by now
            await used(`dragging ${kind}`, 10, () => pointer(Array.from({length: 600}, (_, i) =>
                ['move', Math.round(from[0] + 150 * Math.sin(i / 20)), Math.round(from[1] + 100 * Math.cos(i / 20))])));
            await pointer(release);
        });
    }
    await tray.ShowTrayAsync((await list())[0][0], 500, 300);
    await sleep(8000); // see looksTests
    await used('a visible tray at rest', 20, () => sleep(20000));
}

const menu = async () => (await state()).menu;
const menuTrays = async () => (await menu()).items.slice(0, -1).map(i => i.texts.join(' '));
const click = at => pointer([['move', ...at], ['wait', 50, 0], ['press', 0, 0], ['release', 0, 0], ['wait', 300, 0]]);
const type = text => pointer([...text].map(c => ['key', c === '\n' ? 0xff0d : c.charCodeAt(0), 0]).concat([['wait', 200, 0]]));
const shotTo = name => debug('Shot', '(s)', [`${GLib.path_get_dirname(GLib.getenv('SHELL_LOG'))}/${name}.png`]);
const saved = name => GLib.build_filenamev([GLib.getenv('DROPTRAY_DIR'), 'Photos', name]);
const savedNames = () => {
    const dir = GLib.Dir.open(saved(''), 0);
    const names = [];
    for (let name = dir.read_name(); name; name = dir.read_name())
        names.push(name);
    return names.sort();
};

/** Starts a drag and rests on the top-bar icon until the picker shows. */
async function dragToPicker(from) {
    await pointer([['press', 0, 0], ...line(from, (await menu()).at)]);
    const win = await until('the picker', () => find('droptray:picker:'));
    await pointer([['wait', 300, 0]]);
    return (await find('droptray:picker:')) ?? win;
}
const pickerGone = () => until('the picker to go', async () => !await find('droptray:picker:'));
/** The middle of a picker row, all of them equally high. */
const pickerRow = ({frame: [x, y, w, h]}, row, rows) => [x + Math.round(w / 2), y + Math.round(h * (row + 0.5) / rows)];
const release = [['wait', 100, 0], ['release', 0, 0], ['wait', 300, 0]];

/** Clicks "Delete tray" on the open tray. */
const deleteTray = async () => pick(await find('droptray:tray:'), 3);

async function traysTests(files) {
    check('the menu starts with no trays and no app', (await menuTrays()).length === 0 && !trayRunning());
    await click((await menu()).at);
    const {isOpen, items} = await menu();
    check('a click opens the menu', isOpen);
    await click(items.at(-1).at);
    const made = await until('the new tray', () => find('droptray:tray:'));
    await sleep(500);
    check('"+ New tray" shows it focused', (await find('droptray:tray:')).focused, JSON.stringify(made));
    await shotTo('new-tray');
    await type('Photos\n');
    check('its name can be typed right away', (await list())[0][1] === 'Photos', JSON.stringify(await list()));
    await tray.NewTrayAsync('');
    await tray.NewTrayAsync('Work');
    check('three trays', `${(await list()).map(t => `${t[1]} ${t[2]}`)}` === 'Photos yellow,Tray 2 pink,Work blue', JSON.stringify(await list()));
    await hideTray();

    await withSource('files', files, async from => {
        const picker = await dragToPicker(from);
        const {at} = await menu();
        await shotTo('picker');
        check('the picker is right below the icon', picker.frame[1] < 60 && Math.abs(picker.frame[0] - at[0]) < 260, `${picker.frame}`);
        check('the tray offered for the drag makes way for the picker', !await find('droptray:tray:'));
        check('the picker takes no focus and is not in Alt+Tab', !picker.focused && !picker.altTab);
        await pointer([...line(at, pickerRow(picker, 1, 4), 5), ...release]);
        await until('the drop', async () => (await counts())[1] === files.length);
        check('a drop on the second tray goes there only', `${await counts()}` === `0,${files.length},0`, `${await counts()}`);
        await pickerGone();
        check('focus stays with the source after using the picker', (await find('dragsource:')).focused);
        await hideTray();

        await pointer([['move', from[0] + 5, from[1]], ['move', ...from]]);
        await dragToPicker(from);
        await pointer([...line(at, [700, 850], 10), ...release]);
        await pickerGone();
        check('letting go elsewhere closes the picker and adds nothing', `${await counts()}` === `0,${files.length},0`);
        await hideTray();

        await pointer([['move', from[0] + 5, from[1]], ['move', ...from], ['press', 0, 0], ...line(from, at), ...line(at, [700, 850], 10), ['wait', 600, 0]]);
        check('passing over the icon shows no picker', !await find('droptray:picker:'));
        await pointer(release);
        await hideTray();
    });

    // Out of one tray and into another, all through our own windows.
    const second = (await list())[1];
    await tray.ShowTrayAsync(second[0], 700, 300); // with room below for its menu
    await until('the second tray', () => find('droptray:tray:'));
    await sleep(300);
    const row = cell(await find('droptray:tray:'), 0);
    await pointer([['move', row[0] + 3, row[1]], ['move', ...row], ['wait', 50, 0]]);
    const picker = await dragToPicker(row);
    await pointer([...line((await menu()).at, pickerRow(picker, 2, 4), 5), ...release]);
    await until('the drop', async () => (await counts())[2] === 1);
    check('a file can be dragged from one tray to another', (await counts())[1] === files.length);

    await deleteTray();
    await shotTo('tray-delete');
    check('deleting a tray with files asks first', (await list()).length === 3);
    await pointer([['key', 0xff1b, 0], ['wait', 400, 0]]);
    check('and Escape keeps it', (await list()).length === 3 && await find('droptray:tray:'));
    await hideTray();

    const before = await list();
    await tray.NewTrayAsync('Empty');
    check('the menu follows', `${await menuTrays()}` === `${[...before, [0, 'Empty', 0, 0]].map(t => `${t[1]} ${t[3]}`)}`, `${await menuTrays()}`);
    await sleep(500);
    await killTray();
    await click((await menu()).at);
    check('the menu shows the counts without the app', (await menu()).isOpen && !trayRunning() &&
        `${await menuTrays()}` === `Photos 0,Tray 2 ${files.length},Work 1,Empty 0`, `${await menuTrays()}`);
    await shotTo('menu');
    await click((await menu()).items[1].at);
    const opened = await until('the tray from the menu', () => find(`droptray:tray:${second[0]}:`));
    await sleep(500);
    check('clicking a tray in the menu shows it', (await find(`droptray:tray:${second[0]}:`)).focused, JSON.stringify(opened));
}

/** Each kind of drop onto an open tray called "Photos". */
async function importTests(files) {
    // The first drag starts the app, and there is no tray yet.
    await withSource('files', files, async from => {
        await pointer([['press', 0, 0], ...line(from, [from[0] + 180, from[1] + 150])]);
        await until('the tray', () => find('droptray:tray:'));
        await pointer(release);
    });
    check('a drag with no trays makes the first', (await list())[0][1] === 'Tray 1', JSON.stringify(await list()));
    await hideTray();
    const [id] = await tray.NewTrayAsync('Photos');

    const web = GLib.dir_make_tmp('droptray-web-XXXXXX');
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    GLib.file_set_contents(`${web}/pic ture.png`, new Uint8Array(png));
    GLib.file_set_contents(`${web}/page.png`, '<!DOCTYPE html><html><body>not an image</body></html>');
    GLib.file_set_contents(`${web}/huge.png`, new Uint8Array(png));
    GLib.spawn_command_line_sync(`truncate -s 101M ${web}/huge.png`);
    const server = Gio.Subprocess.new(['python3', '-u', '-m', 'http.server', '0', '--bind', '127.0.0.1', '--directory', web],
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    const [banner] = new Gio.DataInputStream({base_stream: server.get_stdout_pipe()}).read_line_utf8(null);
    const site = `http://127.0.0.1:${/port (\d+)/.exec(banner)[1]}`;
    // Stands in for a sandbox's document folder.
    const sandboxed = `/run/user/${new Gio.Credentials().get_unix_user()}/droptray-test.txt`;
    GLib.file_set_contents(sandboxed, 'from a sandbox');

    const dropOnPhotos = (kind, args) => withSource(kind, args, async from => {
        await tray.ShowTrayAsync(id, 900, 300);
        const to = centre(await until('the tray', async () => {
            const win = await find(`droptray:tray:${id}:`);
            return win?.frame[0] === 900 && win;
        }));
        await pointer([['press', 0, 0], ...line(from, to), ...release]);
        await sleep(700);
    });
    try {
        const wanted = [];
        for (const [what, kind, args, name] of [
            ['image data', 'image', [], 'image.png'],
            ['the same image again', 'image', [], 'image (2).png'],
            ['an image from Chrome', 'chrome-image', [], 'photo.jpg'],
            ['an image URL', 'url', [`${site}/pic%20ture.png?size=1`], 'pic ture.png'],
            ['a data: URL', 'url', ['data:image/gif;base64,R0lGODlhAQABAAAAACw='], 'image.gif'],
            ['a file from a sandbox', 'files', [sandboxed], 'droptray-test.txt'],
        ]) {
            await dropOnPhotos(kind, args);
            wanted.push(name);
            check(`${what} is saved as ${name}`, GLib.file_test(saved(name), GLib.FileTest.EXISTS) &&
                (await counts())[1] === wanted.length, `${savedNames()}, ${await counts()} in the trays`);
        }
        for (const [what, url] of [['an HTML page', `${site}/page.png`], ['an image over 100 MB', `${site}/huge.png`],
            ['a missing page', `${site}/none.png`], ['a file: link', `file://${sandboxed}`]]) {
            await dropOnPhotos('url', [url]);
            if (what === 'an HTML page')
                await shotTo('refused');
            check(`${what} is refused`, (await counts())[1] === wanted.length && `${savedNames()}` === `${wanted.sort()}`, `${savedNames()}`);
        }
        await hideTray();
    } finally {
        server.force_exit();
        GLib.unlink(sandboxed);
        GLib.spawn_command_line_sync(`rm -r ${web}`);
    }
}

/** Runs in a new shell with the data that traysTests left. */
async function restoredTests(files) {
    check('after a restart the menu has all trays', `${await menuTrays()}` === `Photos 0,Tray 2 ${files.length},Work 1,Empty 0` && !trayRunning(),
        `${await menuTrays()}`);
    await click((await menu()).at);
    await click((await menu()).items[1].at);
    await until('the tray', () => find('droptray:tray:'));
    check('and so has the app', `${await counts()}` === `0,${files.length},1,0`, `${await counts()}`);
    await sleep(300);
    await deleteTray();
    await click(at(await find('droptray:tray:'), [215, 90]));
    await trayGone();
    check('confirming deletes the tray but not its files', `${await counts()}` === '0,1,0' &&
        `${await menuTrays()}` === 'Photos 0,Work 1,Empty 0' && files.every(f => GLib.file_test(f, GLib.FileTest.EXISTS)), `${await menuTrays()}`);
}

async function idleTests(files) {
    await withSource('files', files, async from => {
        await dragUntilTray(from, [from[0] + 180, from[1] + 150], 'idle');
        await pointer([...line([from[0] + 180, from[1] + 150], centre(await find('droptray:')), 5), ['wait', 100, 0]]);
        await letGo('idle');
    });

    // DROPTRAY_EXIT_MS is 8000 here (Makefile).
    await sleep(9000);
    check('a visible tray keeps the app alive', trayRunning());
    const pid = trayPid();
    await hideTray();
    await sleep(1000);
    const start = ticks(pid);
    await sleep(5000);
    check('the hidden app uses no CPU', trayRunning() && ticks(pid) === start, `${ticks(pid) - start} ticks in 5 s`);
    await until('the idle app to exit', () => !GLib.file_test(`/proc/${pid}`, GLib.FileTest.EXISTS));
    check('the idle app exits', !trayRunning());
}

const CTRL = 0xffe3;
const [LIP, NAME, COUNT] = [[150, 38], [36, 37], [36, 18]]; // from the bottom left of a tray
const at = ({frame: [x, y, , h]}, [dx, dy]) => [x + dx, y + h - dy];
/** The buttons on the lip, counted from the right: 0 hide, 1 more, 2 add files. */
const control = ({frame: [x, y, w, h]}, i) => [x + w - 24 - 28 * i, y + h - 28];
/** Picks from the menu behind "more": 0 paste, 1 fold up, 2 new tray, 3 delete tray. */
const pick = async (win, i) => {
    await click(control(win, 1));
    await pointer([...Array.from({length: i}, () => ['key', 0xff54, 0]), ['wait', 100, 0], ['key', 0xff0d, 0], ['wait', 400, 0]]);
};
const press = (mod, key) => pointer([['down', mod, 0], ['key', key.charCodeAt(0), 0], ['up', mod, 0], ['wait', 300, 0]]);
const ticks = pid => {
    const [, stat] = GLib.file_get_contents(`/proc/${pid}/stat`);
    const f = new TextDecoder().decode(stat).split(') ')[1].split(' ');
    return Number(f[11]) + Number(f[12]);
};

/** Wallpapers cut to the given sizes. */
function makeImages(dir, sizes) {
    const dirPath = '/usr/share/backgrounds';
    const walls = GLib.Dir.open(dirPath, 0);
    const names = [];
    for (let name = walls.read_name(); name; name = walls.read_name()) {
        if (/by_.*\.(jpg|png)$/.test(name))
            names.push(name);
    }
    const large = names.sort().map(n => GdkPixbuf.Pixbuf.new_from_file_at_scale(`${dirPath}/${n}`, 1920, 1080, true));
    return sizes.map(([name, width, height], i) => {
        const wall = large[i % large.length];
        const [w, h] = [Math.min(width, wall.width), Math.min(height, wall.height)];
        const path = `${dir}/${name}`;
        wall.new_subpixbuf((wall.width - w) >> 1, (wall.height - h) >> 1, w, h).savev(path, name.endsWith('.png') ? 'png' : 'jpeg', [], []);
        return path;
    });
}

/** A fresh tray open at (x, y), holding `files`. Returns its id. */
async function trayWith(name, files, x, y) {
    // Only the extension can start the app.
    await click((await menu()).at);
    await click((await menu()).items.at(-1).at);
    await until('the new tray', () => find('droptray:tray:'));
    await sleep(500);
    await type(`${name}\n`);
    const [id] = (await list()).at(-1);
    await hideTray();
    await tray.ShowTrayAsync(id, x, y);
    await until(name, () => find(`droptray:tray:${id}:`));
    await sleep(300);
    if (files.length > 0) {
        await withSource('files', files, async from => {
            await pointer([['press', 0, 0], ...line(from, [x + 150, y + 90]), ...release]);
        });
        await until('the files', async () => (await list()).find(t => t[0] === id)[3] === files.length);
        await sleep(500);
    }
    return id;
}

/** What a tray looks like and what its files, keys and buttons do. Leaves a picture of every state. */
async function looksTests() {
    // The last run ends in the dark theme, and the settings are kept between runs.
    GLib.spawn_command_line_sync('gsettings reset org.gnome.desktop.interface color-scheme');
    const dir = GLib.dir_make_tmp('droptray-looks-XXXXXX');
    const images = makeImages(dir, [['Mount Fuji at dawn.jpg', 1600, 900], ['IMG_20240611_184205.jpg', 700, 1080], ['Panorama.png', 1900, 500]]);
    const others = ['Lease 2025 signed.pdf', 'notes.txt', 'budget.xlsx', 'site-backup.zip'].map((name, i) => {
        GLib.file_set_contents(`${dir}/${name}`, name === 'Lease 2025 signed.pdf' ? '%PDF-1.4\n'.padEnd(284000, ' ') : 'x'.repeat(700 * (i + 1) ** 5));
        return `${dir}/${name}`;
    });
    GLib.mkdir(`${dir}/Holiday`, 0o755);
    const all = [images[0], others[0], images[1], others[1], images[2], others[2], others[3], `${dir}/Holiday`];
    const id = await trayWith('Photos', [], 540, 200);
    const shown = () => find(`droptray:tray:${id}:`);
    const target = await openTarget();
    const drop = paths => withSource('files', paths, async from => {
        await pointer([['press', 0, 0], ...line(from, at(await shown(), [150, 90])), ['wait', 200, 0]]);
        await shotTo(`look-drag-over-${paths.length}`);
        await pointer(release);
        await sleep(500);
    });
    try {
        await pointer([['move', 1390, 890], ['wait', 300, 0]]);
        await shotTo('look-empty');
        check('an empty tray is 300 wide', (await shown()).frame[2] === 300, `${(await shown()).frame}`);
        await drop(all);
        await pointer([['move', 1390, 890], ['wait', 300, 0]]);
        await shotTo('look-files');
        const {frame} = await shown();
        check('a tray is 200 to 480 high', frame[2] === 300 && frame[3] >= 200 && frame[3] <= 480, `${frame}`);
        check('dropping does not move it', `${frame.slice(0, 2)}` === '540,200', `${frame}`);

        check('dragging one file gives that one', `${await target.take(cell({frame}, 1))}` === others[0]);
        await click(cell({frame}, 0));
        await pointer([['down', CTRL, 0]]);
        await click(cell({frame}, 2));
        await click(cell({frame}, 4));
        await pointer([['up', CTRL, 0]]);
        await shotTo('look-selected');
        const three = await target.take(cell({frame}, 2));
        check('dragging a selected file gives all 3 selected', `${three}` === `${images}`, `${three}`);
        const other = await target.take(cell({frame}, 1));
        check('dragging one outside the selection gives just that', `${other}` === others[0], `${other}`);
        const everything = await target.take(at({frame}, COUNT));
        check('dragging the count gives everything', `${everything}` === `${all}`, `${everything}`);
        // The button lies in the corner: it must not get in the way of a drag.
        const middle = cell({frame}, 0);
        const viaButton = await target.take([middle[0] + 30, middle[1] - 30]).catch(e => [`${e}`]);
        check('a drag may start on the button of a file', viaButton.includes(images[0]), `${viaButton}`);

        await pointer([...line([1390, 890], cell({frame}, 0)), ['wait', 1200, 0]]);
        await shotTo('look-preview');
        await pointer([['move', 1390, 890], ['wait', 300, 0], ['move', ...cell({frame}, 1)], ['press', 3, 0], ['release', 3, 0], ['wait', 400, 0]]);
        await shotTo('look-menu');
        await pointer([['key', 0xff1b, 0], ['wait', 300, 0]]);
        check('Escape closes only the menu', !!await shown());

        // Moving, renaming.
        const top = at({frame}, LIP);
        await pointer([['move', ...top], ['press', 0, 0], ...line(top, [top[0] - 100, top[1] - 50]), ...release]);
        const moved = await shown();
        check('dragging the lip moves the tray', `${moved.frame.slice(0, 2)}` === '440,150', `${moved.frame}`);
        await click(at(moved, NAME));
        await pointer([['down', CTRL, 0], ['key', 97, 0], ['up', CTRL, 0]]);
        const long = 'A tray with a really long name for one note';
        await type(`${long}\n`);
        check('a click on the name renames', (await list())[0][1] === long, JSON.stringify(await list()));
        check('a long name does not widen the tray', (await shown()).frame[2] === 300, `${(await shown()).frame}`);
        await shotTo('look-long-name');

        // Keys. The first click selects; Delete then removes only that one.
        await click(cell(moved, 3));
        await pointer([['key', 0xffff, 0], ['wait', 500, 0]]);
        check('Delete removes the selected file from the tray', await trayCount() === all.length - 1 && GLib.file_test(others[1], GLib.FileTest.EXISTS), `${await counts()}`);
        await click(cell(moved, 0));
        await pointer([['down', CTRL, 0], ['key', 97, 0], ['up', CTRL, 0], ['wait', 200, 0]]);
        await shotTo('look-all-selected');
        check('Ctrl+A selects everything', (await target.take(cell(moved, 1))).length === all.length - 1);

        // Missing.
        GLib.unlink(images[1]);
        await click(at(moved, [290, 300]));
        await pointer([['key', 0xff1b, 0], ['wait', 300, 0]]);
        check('Escape hides the tray', !await shown());
        await tray.ShowTrayAsync(id, 440, 150);
        await until('the tray', shown);
        await pointer([['move', 1390, 890], ['wait', 600, 0]]);
        await shotTo('look-missing');
        const present = await target.take(at(moved, COUNT));
        check('a missing file is left out', present.length === all.length - 2 && !present.includes(images[1]), `${present}`);

        // Folded, with everything still selected.
        await click(cell(moved, 0));
        await pointer([['down', CTRL, 0], ['key', 97, 0], ['up', CTRL, 0], ['wait', 200, 0]]);
        await pick(await shown(), 1);
        await pointer([['move', 1390, 890], ['wait', 400, 0]]);
        await shotTo('look-folded');
        const folded = await shown();
        check('folded up it is 220 wide', folded.frame[2] === 220 && folded.frame[3] < 140, `${folded.frame}`);
        const small = await target.take([folded.frame[0] + 74, folded.frame[1] + 32]);
        check('a drag of a small picture gives only that file', `${small}` === others[0], `${small}`);
        await drop([others[1]]);
        check('and still takes files', await trayCount() === all.length);
        await deleteTray();
        await shotTo('look-question');
        check('deleting asks first', (await list()).length === 1);
        await pointer([['key', 0xff1b, 0], ['wait', 300, 0]]);
        check('Escape there only says no', !!await shown() && (await list()).length === 1);

        await pointer([['move', 1390, 890]]);
        await sleep(8000); // garbage collection follows once, some seconds after the last action
        const start = ticks(trayPid());
        await sleep(5000);
        check('a visible tray at rest uses no CPU', ticks(trayPid()) === start, `${ticks(trayPid()) - start} ticks in 5 s`);

        await pick(await shown(), 1);
        await pick(await shown(), 2);
        await until('the new tray', async () => (await windows()).filter(w => w.title?.startsWith('droptray:')).length === 2);
        await sleep(400);
        await type('Second\n');
        check('"New tray" on a tray opens one ready for its name', (await list())[1]?.[1] === 'Second', JSON.stringify(await list()));

        const second = () => find(`droptray:tray:${second.id}:`);
        [, [second.id]] = await list();
        await pick(await second(), 1);
        await withSource('files', [images[0]], async from => {
            await pointer([['press', 0, 0], ...line(from, centre(await second())), ...release]);
        });
        await sleep(400);
        check('folded up with one picture it is no higher', (await second()).frame[3] < 140 && (await counts())[1] === 1, `${(await second()).frame}`);

        // The dark theme.
        GLib.spawn_command_line_sync('gsettings set org.gnome.desktop.interface color-scheme prefer-dark');
        await sleep(800);
        await shotTo('look-dark');
    } finally {
        target.close();
        GLib.spawn_command_line_sync(`rm -r ${dir}`);
    }
}

/** Resizing by hand, and what must not resize a tray. */
async function sizeTests(files) {
    const id = await trayWith('Photos', files, 300, 150);
    const shown = () => find(`droptray:tray:${id}:`);
    const size = async () => (await shown()).frame.slice(2);
    const resize = async (dx, dy) => {
        const {frame: [x, y, w, h]} = await shown();
        const corner = [x + w + 2, y + h + 2];
        await pointer([['move', ...corner], ['wait', 200, 0], ['press', 0, 0], ...line(corner, [corner[0] + dx, corner[1] + dy]), ...release]);
        await sleep(500);
    };
    const reopen = async () => {
        await hideTray();
        await tray.ShowTrayAsync(id, 300, 150);
        await until('the tray', shown);
        await sleep(300);
    };
    const [width, height] = await size();
    check('a tray with one row of files has no room to spare', height < 240, `${height}`);
    await click(cell(await shown(), 0));
    await click(at(await shown(), LIP));
    await reopen();
    check('nothing else counts as resizing', `${await size()}` === `${[width, height]}`, `${await size()}`);
    await resize(200, 150);
    const large = `${[width + 200, height + 150]}`;
    check('dragging a corner resizes the tray', `${await size()}` === large, `${await size()}`);
    await shotTo('resized');
    await pick(await shown(), 1);
    check('folded up it is small all the same', (await size())[0] === 220, `${await size()}`);
    await pick(await shown(), 1);
    check('and unfolds to the size it had', `${await size()}` === large, `${await size()}`);
    await reopen();
    check('it opens with that size again', `${await size()}` === large, `${await size()}`);
    for (const side of ['left', 'top']) {
        const grip = at(await shown(), LIP);
        await pointer([['move', ...grip], ['wait', 100, 0], ['press', 0, 0], ...line(grip, side === 'left' ? [0, 500] : [700, 10], 30), ['wait', 100, 0], ...release]);
        await sleep(300);
        check(`moved to the ${side} edge it does not fill the screen`, `${await size()}` === large, `${(await shown()).frame}`);
        await reopen();
    }
    await resize(-400, -330);
    const [least, low] = await size();
    check('it cannot be made too small to use', least >= 200 && least < 230 && low >= 180 && low < 220, `${await size()}`);
    await killTray();
    await click((await menu()).at);
    await click((await menu()).items[0].at);
    await until('the tray', shown);
    await sleep(300);
    check('the size outlives the app', `${await size()}` === `${[least, low]}`, `${await size()}`);
}

/** Ctrl+V, Ctrl+C and the file window. */
async function clipboardTests(files) {
    const id = await trayWith('Photos', [], 700, 150);
    const shown = () => find(`droptray:tray:${id}:`);
    const paste = async () => {
        await click(at(await shown(), LIP));
        await press(CTRL, 'v');
        await sleep(500);
    };
    await paste();
    check('with nothing to paste, nothing happens', await trayCount() === 0);
    for (const [kind, paths, wanted] of [['text', [], 0], ['image', [], 1], ['files', files, 1 + files.length], ['files', files, 1 + files.length]]) {
        await withSource(kind, paths, async () => {
            await press(CTRL, 'c');
            await paste();
        });
        check(`after pasting ${kind} the tray holds ${wanted}`, await trayCount() === wanted, `${await trayCount()}`);
        if (kind === 'text')
            await shotTo('paste-refused');
    }
    check('a pasted image is named after the time', savedNames().length === 1 && /^Pasted \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.png$/.test(savedNames()[0]), `${savedNames()}`);
    await shotTo('pasted');
    const tall = (await shown()).frame[3];
    check('the tray grew to show them, in two rows', tall > 300 && tall < 360, `${tall}`);

    const target = await openTarget();
    await click(cell(await shown(), 1));
    await press(CTRL, 'c');
    const one = await target.paste();
    check('Ctrl+C copies the selected file', `${one}` === files[0], `${one}`);
    await click(cell(await shown(), 1));
    await press(CTRL, 'a');
    await press(CTRL, 'c');
    const all = await target.paste();
    check('or all that are selected', all.length === 1 + files.length, `${all}`);
    target.close();

    const [other] = await tray.NewTrayAsync('Other');
    await tray.ShowTrayAsync(other, 200, 450);
    await until('the other tray', () => find(`droptray:tray:${other}:`));
    await sleep(500);
    await type('\n');
    await press(CTRL, 'v');
    await sleep(300);
    check('and they can be pasted into another tray', (await counts())[1] === 1 + files.length, `${await counts()}`);
    await tray.HideTrayAsync(other);
    await sleep(300);

    await click(cell(await shown(), 0));
    await press(CTRL, 'a');
    await pointer([['key', 0xffff, 0], ['wait', 500, 0]]);
    await press(CTRL, 'v');
    await sleep(300);
    check('and back into the tray, once it is empty', await trayCount() === 1 + files.length, `${await trayCount()}`);

    await click(control(await shown(), 2));
    await until('the file window', async () => (await find('Add files to'))?.focused);
    await sleep(500);
    await shotTo('add-files');
    await type(GLib.build_filenamev([GLib.get_current_dir(), 'README.md']));
    await sleep(500);
    await type('\n');
    await until('the file window to close', async () => !await find('Add files to'));
    await sleep(300);
    check('the plus button adds a file from a file window', await trayCount() === 2 + files.length, `${await trayCount()}`);
}

/** 200 images: opening and scrolling must never keep the app busy for long. */
async function manyTests() {
    const dir = GLib.dir_make_tmp('droptray-many-XXXXXX');
    try {
        const files = makeImages(dir, Array.from({length: 200}, (_, i) => [`photo-${i}.jpg`, 1920, 1080]));
        const id = await trayWith('Many', files, 500, 200);
        await killTray(); // the next start has everything to load
        // The longest the app takes to answer is the longest its main loop was blocked.
        const longest = async (what, fn) => {
            let [max, done] = [0, false];
            const work = fn().finally(() => (done = true));
            while (!done) {
                const start = GLib.get_monotonic_time();
                await list();
                max = Math.max(max, (GLib.get_monotonic_time() - start) / 1000);
                await sleep(2);
            }
            await work;
            print(`     ${what}: longest pause ${max.toFixed(0)} ms`);
            return max;
        };
        await click((await menu()).at);
        await click((await menu()).items.at(-1).at); // starts the app with an empty tray
        await until('the app', () => find('droptray:tray:'));
        await sleep(500);
        await hideTray();
        const open = await longest('opening', async () => {
            await tray.ShowTrayAsync(id, 500, 200);
            await sleep(2500);
        });
        const win = await find('droptray:tray:');
        await pointer([['move', ...cell(win, 4)], ['wait', 300, 0]]);
        const before = ticks(trayPid());
        const scroll = await longest('scrolling', () => pointer(Array.from({length: 150}, () => ['scroll', 12, 0])));
        print(`     CPU time for that: ${(ticks(trayPid()) - before) * 10} ms`);
        await shotTo('many');
        await pointer([['move', 1390, 890]]);
        await sleep(1500);
        const [, smaps] = GLib.file_get_contents(`/proc/${trayPid()}/smaps_rollup`);
        const kb = key => Number(new RegExp(`^${key}:\\s+(\\d+)`, 'm').exec(new TextDecoder().decode(smaps))[1]);
        print(`     memory after scrolling: ${(kb('Rss') / 1024).toFixed(0)} MB, of which its own ${((kb('Private_Dirty') + kb('Private_Clean')) / 1024).toFixed(0)} MB`);
        check('opening 200 images does not block the app', open < 150);
        check('nor does scrolling them', scroll < 100);
    } finally {
        GLib.spawn_command_line_sync(`rm -r ${dir}`);
    }
}

async function main() {
    await until('the debug hooks', state);
    gsettings('reset-recursively', SCHEMA); // left over from the last run
    // The shell starts in the overview, and ignores a request to leave it that comes too early.
    await until('the overview', overviewActive);
    await until('the desktop', async () => {
        await property('Set', '(ssv)', new GLib.Variant('b', false));
        await sleep(300);
        return !await overviewActive();
    });

    const files = ['CLAUDE.md', 'Makefile', 'docs/PLAN.md'].map(f => GLib.build_filenamev([GLib.get_current_dir(), f]));
    await {drags: dragTests, tray: trayTests, triggers: triggerTests, prefs: prefsTests, cpu: cpuTests, idle: idleTests, trays: traysTests, imports: importTests, restored: restoredTests,
        looks: looksTests, many: manyTests, size: sizeTests, clipboard: clipboardTests}[programArgs[0]](files);
}

async function dragTests(files) {
    for (const [kind, paths, isFile] of [['files', files, true], ['text', [], false], ['link', [], false], ['image', [], true]]) {
        const {session, to, after} = await drag(kind, paths);
        const seen = JSON.stringify(session);
        check(`${kind}: the drag is seen`, session !== null);
        check(`${kind}: isFile is ${isFile}`, session?.isFile === isFile, seen);
        check(`${kind}: the position is followed`, session?.moves > 3 && session.x === to[0] && session.y === to[1], `${seen} wanted ${to}`);
        check(`${kind}: the drag ends`, after === null, JSON.stringify(after));
    }

    const before = (await state()).handlers;
    for (let i = 0; i < 10; i++) {
        await extension('DisableExtension');
        await until('the extension to stop', () => state().then(() => false, () => true));
        await extension('EnableExtension');
        await until('the extension to start', state);
    }
    await until('the tray app to stop', () => !trayRunning());
    const now = (await state()).handlers;
    check('10 times off and on leaves no signal handlers', before.every(n => n > 0) && `${now}` === `${before}`, `${before} -> ${now}`);
    check('drags still work afterwards', (await drag('files', files)).session?.isFile);
}

main().catch(e => check('no exception', false, `${e.message}\n${e.stack}`)).finally(() => loop.quit());
loop.run();

const [, log] = GLib.file_get_contents(GLib.getenv('SHELL_LOG'));
// GJS prints this once for any app that reads a drop, with a stack trace that names our files.
const ownLog = new TextDecoder().decode(log).replace(/.*Gio\.UnixInputStream has been moved.*\n(\d+ .*\n)*/g, '');
const errors = ownLog.split('\n').filter(l => /JS ERROR|DropTray: (?!enter|leave)|droptray@dks75/.test(l));
check('no errors in the shell log', errors.length === 0, `\n${errors.join('\n')}`);
exit(failures ? 1 : 0);
