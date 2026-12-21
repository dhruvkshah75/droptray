// Scripted drags, run by `make drive` inside headless shells, one per part:
//   gjs -m tests/drive.js drags|tray|idle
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
    await tray.HideTrayAsync('default');
    await trayGone();
}
const trayCount = async () => (await tray.ListTraysAsync())[0][0][3];

/** Pixels outside `frame` (and the clock) that differ between two screenshots. */
function changedOutside(a, b, [fx, fy, fw, fh]) {
    const [p, q] = [a, b].map(path => GdkPixbuf.Pixbuf.new_from_file(path));
    const [s, t, n, stride] = [p.get_pixels(), q.get_pixels(), p.n_channels, p.rowstride];
    let changed = 0;
    for (let y = 40; y < p.height; y++) {
        for (let x = 0; x < p.width; x++) {
            const i = y * stride + x * n;
            if ((s[i] !== t[i] || s[i + 1] !== t[i + 1]) && !(x >= fx && x < fx + fw && y >= fy && y < fy + fh))
                changed++;
        }
    }
    return changed;
}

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
    return {win, ms: (shown.time - session.start) / 1000};
}

/** Lets go of the drag: the source must still have the focus afterwards. */
async function letGo(name) {
    const last = (await state()).frames.at(-1).time;
    await pointer([['release', 0, 0], ['wait', 300, 0]]);
    const taken = (await state()).frames.some(f => f.time > last && f.focused);
    check(`${name}: focus stays with the source after the drag`, !taken && (await find('dragsource:')).focused);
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

    await pointer([['move', ...centre(await find('droptray:'))], ['press', 0, 0], ['release', 0, 0], ['wait', 100, 0]]);
    check('a click focuses the tray', (await find('droptray:')).focused);

    const target = Gio.Subprocess.new(['gjs', '-m', 'tests/droptarget.js'], Gio.SubprocessFlags.STDOUT_PIPE);
    const out = new Gio.DataInputStream({base_stream: target.get_stdout_pipe()});
    const to = centre(await until('the drop target', async () => {
        const win = await find('droptarget');
        return win?.focused && win.frame[2] > 0 && win;
    }));
    const before = (await find('droptray:')).frame;
    const got = [];
    for (let i = 0; i < files.length; i++) {
        const from = [before[0] + 60, before[1] + 20 + 40 * i];
        await pointer([['move', ...from], ['wait', 50, 0], ['press', 0, 0], ...line(from, to), ['wait', 100, 0]]);
        await pointer([['release', 0, 0], ['wait', 200, 0]]);
        got.push(await new Promise((resolve, reject) => {
            const timeout = new Gio.Cancellable();
            const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 3000, () => (timeout.cancel(), GLib.SOURCE_REMOVE));
            out.read_line_async(0, timeout, (_o, res) => {
                try {
                    resolve(...JSON.parse(out.read_line_finish_utf8(res)[0]));
                    GLib.source_remove(id);
                } catch (e) {
                    reject(e);
                }
            });
        }));
    }
    target.force_exit();
    check('each file comes back out', `${got}` === `${files}`, `${got}`);
    check('files stay after dragging them out', await trayCount() === 3);
    check('dragging out does not move the tray', `${(await find('droptray:')).frame}` === `${before}`);

    const warm = [];
    for (let i = 0; i < 5; i++) {
        await hideTray();
        await withSource('files', files, async from => {
            warm.push((await dragUntilTray(from, away(from), `warm${i}`)).ms);
            await letGo(`warm${i}`);
            const {frame} = await find('droptray:');
            await pointer([['move', from[0] + 5, from[1]], ['move', ...from], ['press', 0, 0], ...line(from, away(from))]);
            await letGo(`warm${i}, tray already open`);
            check(`warm${i}: an open tray stays where it is`, `${(await find('droptray:')).frame}` === `${frame}`);
        });
    }
    const list = l => l.map(ms => ms.toFixed(0)).join(', ');
    print(`     drag start to visible tray, ms: cold ${list(cold)}; warm ${list(warm)}`);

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

async function idleTests(files) {
    await withSource('files', files, async from => {
        await dragUntilTray(from, [from[0] + 180, from[1] + 150], 'idle');
        await letGo('idle');
    });

    // DROPTRAY_EXIT_MS is 8000 here (Makefile).
    const ticks = pid => {
        const [, stat] = GLib.file_get_contents(`/proc/${pid}/stat`);
        const f = new TextDecoder().decode(stat).split(') ')[1].split(' ');
        return Number(f[11]) + Number(f[12]);
    };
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

async function main() {
    await until('the debug hooks', state);
    // The shell starts in the overview, and ignores a request to leave it that comes too early.
    await until('the overview', overviewActive);
    await until('the desktop', async () => {
        await property('Set', '(ssv)', new GLib.Variant('b', false));
        await sleep(300);
        return !await overviewActive();
    });

    const files = ['CLAUDE.md', 'Makefile', 'docs/PLAN.md'].map(f => GLib.build_filenamev([GLib.get_current_dir(), f]));
    await {drags: dragTests, tray: trayTests, idle: idleTests}[programArgs[0]](files);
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
const errors = new TextDecoder().decode(log).split('\n').filter(l => /JS ERROR|DropTray: (?!enter|leave)|droptray@dks75/.test(l));
check('no errors in the shell log', errors.length === 0, `\n${errors.join('\n')}`);
exit(failures ? 1 : 0);
