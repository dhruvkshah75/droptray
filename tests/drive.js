// Scripted drags, run by `make drive` inside the headless shell.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {exit} from 'system';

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

/** Drags out of a fresh dragsource window and returns the session seen mid-drag. */
async function drag(kind, paths = []) {
    const app = Gio.Subprocess.new(['gjs', '-m', 'tests/dragsource.js', kind, ...paths], Gio.SubprocessFlags.NONE);
    try {
        const from = await until(`the ${kind} window`, async () => {
            const win = (await windows()).find(w => w.title?.startsWith(`dragsource:${kind}`) && w.focused);
            const [x, y, w, h] = win.frame;
            const centre = [x + Math.round(w / 2), y + Math.round(h / 2)];
            await pointer([['move', centre[0] + 5, centre[1]], ['move', ...centre]]);
            return win.title.endsWith(':ready') && centre;
        });
        const to = [from[0] + 260, from[1] + 220];
        await pointer([['press', 0, 0], ...line(from, to), ['wait', 100, 0]]);
        const {drag: session} = await state();
        await pointer([['release', 0, 0], ['wait', 200, 0]]);
        return {session, to, after: (await state()).drag};
    } finally {
        app.force_exit();
        await until(`the ${kind} window to close`,
            async () => !(await windows()).some(w => w.title?.startsWith('dragsource:')));
    }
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

    const files = ['CLAUDE.md', 'Makefile'].map(f => GLib.build_filenamev([GLib.get_current_dir(), f]));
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
