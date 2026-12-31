// Run: gjs -m tests/store.test.js
import GLib from 'gi://GLib';
import {exit} from 'system';
import {Store, cleanName, numbered, parse, summary} from '../droptray@dks75/tray/store.js';

let failures = 0;
function check(name, got, wanted = true) {
    const ok = JSON.stringify(got) === JSON.stringify(wanted);
    print(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(got)}`}`);
    if (!ok)
        failures++;
}
function throws(fn) {
    try {
        fn();
        return false;
    } catch {
        return true;
    }
}

const dir = GLib.dir_make_tmp('droptray-XXXXXX');
const path = `${dir}/data/trays.json`;
const read = p => GLib.file_get_contents(p)[1];
const text = p => new TextDecoder().decode(read(p));
const files = () => {
    const d = GLib.Dir.open(`${dir}/data`, 0);
    return Array.from({length: 20}, () => d.read_name()).filter(n => n).sort();
};
const saved = store => {
    while (store._saving)
        GLib.MainContext.default().iteration(true);
};

let changes = 0;
let store = new Store(path, () => changes++);
check('starts empty', store.trays, []);
const a = store.create('');
const b = store.create('  Work ');
const c = store.create('');
check('names', store.trays.map(t => t.name), ['Tray 1', 'Work', 'Tray 3']);
check('colours in order', store.trays.map(t => t.colour), ['yellow', 'pink', 'blue']);
store.delete(b.id);
check('a number in use is not given again', store.create('').name, 'Tray 4');
store.rename(a.id, 'Photos');
store.rename(c.id, '   ');
store.recolour(a.id, 'orange');
check('unknown colour', throws(() => store.recolour(a.id, 'toString')));
store.addItems(a.id, ['file:///1', 'file:///2', 'file:///1']);
store.addItems(a.id, ['file:///2', 'file:///3']);
check('no duplicates in a tray', store.find(a.id).items.map(i => i.uri), ['file:///1', 'file:///2', 'file:///3']);
store.addItems(c.id, ['file:///1']);
store.removeItems(a.id, ['file:///2']);
const wanted = [['Photos', 'orange', 2], ['Tray 3', 'blue', 1], ['Tray 4', 'green', 0]];
check('summary', summary(store.trays).map(t => t.slice(1)), wanted);
store.resize(a.id, 500, 400);
check('every change is announced', changes, 13);
saved(store);
check('what is on disk', summary(parse(read(path))).map(t => t.slice(1)), wanted);
check('loads again', JSON.stringify(new Store(path, () => {}).trays) === JSON.stringify(store.trays));

for (const [i, bad] of ['{"version": 1, "trays": [', '', '[]', '{"version": 2, "trays": []}', '{"version": 1, "trays": [{"id": "x"}]}',
    '{"version": 1, "trays": [{"id": "x", "name": "", "colour": "pink", "items": [], "size": [300]}]}'].entries()) {
    GLib.file_set_contents(path, bad);
    const before = files().length;
    store = new Store(path, () => {});
    const broken = files().filter(n => n.startsWith('trays.json.broken-'));
    check(`broken file ${i}: starts empty and keeps it`, [store.trays.length, files().length, text(`${dir}/data/${broken.at(-1)}`)], [0, before, bad]);
    GLib.usleep(2000); // the names differ by the millisecond
}
GLib.spawn_command_line_sync(`rm -r ${dir}`);

const long = cleanName(`${'é'.repeat(300)}.png`, 'x');
for (const [name, wantedName] of [
    ['photo.jpg', 'photo.jpg'],
    ['../x', '_x'],
    ['../../etc/passwd', '_.._etc_passwd'],
    ['.hidden', 'hidden'],
    ['', 'image'],
    ['  ', 'image'],
    ['..', 'image'],
    ['a\nb\0c', 'a_b_c'],
    ['.png', 'png'],
])
    check(`cleanName ${JSON.stringify(name)}`, cleanName(name, 'image'), wantedName);
check('cleanName very long', new TextEncoder().encode(long).length <= 200 && long.endsWith('é.png'));
check('cleanName keeps a taken long name under 255 bytes', new TextEncoder().encode(numbered(long, 9999)).length < 255);
check('existing name', [1, 2, 3].map(n => numbered('name.png', n)), ['name.png', 'name (2).png', 'name (3).png']);
check('existing name without extension', numbered('v1. notes', 2), 'v1. notes (2)');
exit(failures ? 1 : 0);
