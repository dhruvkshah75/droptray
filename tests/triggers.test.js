// Run: gjs -m tests/triggers.test.js
import {exit} from 'system';
import {ShakeDetector, isFileDrag, placeNear} from '../droptray@dks75/lib/triggers.js';

let failures = 0;
function check(name, cond) {
    print(`${cond ? 'ok  ' : 'FAIL'} ${name}`);
    if (!cond)
        failures++;
}

check('portal files', isFileDrag(['application/vnd.portal.filetransfer', 'text/plain']));
check('plain uri-list', isFileDrag(['text/plain', 'text/uri-list']));
check('image bytes', isFileDrag(['image/png']));
check('browser image that is also a link', isFileDrag(['text/x-moz-url', 'text/uri-list', 'image/png']));
check('browser link', !isFileDrag(['text/x-moz-url', 'text/uri-list', 'text/plain']));
check('text', !isFileDrag(['text/plain;charset=utf-8', 'UTF8_STRING']));
check('nothing announced', !isFileDrag([]));

// Mimetype lists of real drags, copied from the "DropTray: enter" lines that
// `make drags` writes to .nested/nested/shell.log.
const REAL = [
    ['Files: two files', true, ['text/plain;charset=utf-8', 'text/uri-list', 'application/x-gtk-local-dnd']],
    ['Firefox (snap): image', true, ['application/x-moz-file-promise-dest-filename', 'text/uri-list', 'application/x-moz-file-promise-url', 'application/x-moz-file-promise', 'image/gif', 'image/jpg', 'image/jpeg', 'image/png', 'application/x-moz-nativeimage', 'STRING', 'UTF8_STRING', 'text/plain; charset=utf-8', 'text/plain', 'text/html', 'text/_moz_htmlinfo', 'text/_moz_htmlcontext', 'application/x-moz-custom-clipdata', 'text/x-moz-url-desc', 'text/x-moz-url-data', '_NETSCAPE_URL', 'text/x-moz-url']],
    ['Firefox (snap): link', false, ['text/html', '_NETSCAPE_URL', 'text/x-moz-url', 'STRING', 'UTF8_STRING', 'text/plain; charset=utf-8', 'text/plain']],
    ['Firefox (snap): tab', false, ['text/x-moz-text-internal', 'application/x-moz-tabbrowser-tab']],
    ['Chrome: image', true, ['application/octet-stream;name="photo.jpg"', 'text/plain', 'text/plain;charset=utf-8', 'text/html', 'text/x-moz-url']],
    ['Chrome: link', false, ['text/plain', 'text/plain;charset=utf-8', 'text/x-moz-url']],
    ['Chrome: tab', false, ['chromium/x-window-drag']],
];
for (const [name, isFile, mimetypes] of REAL)
    check(`real drag, ${name}`, isFileDrag(mimetypes) === isFile);

const area = {x: 100, y: 32, width: 1000, height: 800};
for (const [name, at, size, wanted] of [
    ['down and right of the pointer', [300, 200], [300, 320], [348, 248]],
    ['flips left at the right edge', [900, 200], [300, 320], [552, 248]],
    ['flips up at the bottom edge', [300, 700], [300, 320], [348, 332]],
    ['flips both ways in the corner', [1090, 820], [300, 320], [742, 452]],
    ['just fits', [752, 464], [300, 320], [800, 512]],
    ['stays on screen when neither side fits', [600, 400], [900, 700], [100, 32]],
    ['too big: keeps the top-left corner on screen', [600, 400], [2000, 2000], [100, 32]],
])
    check(`placeNear ${name}`, `${placeNear(at, size, area)}` === `${wanted}`);

/** Feeds x positions, one every `every` ms, to a detector with the default settings. */
function shakes(xs, every) {
    const detector = new ShakeDetector(3, 400, 40);
    return xs.map((x, i) => detector.push(x, 1000 + i * every)).filter(hit => hit).length;
}
/** There and back `legs` times, `size` pixels each way in steps of 10. */
const zigzag = (legs, size) => Array.from({length: legs * size / 10 + 1}, (_, i) => {
    const at = i * 10 % (2 * size);
    return 500 + (at <= size ? at : 2 * size - at);
});
check('shake: a real one, 100 px every 80 ms', shakes(zigzag(6, 100), 8) > 0);
check('shake: mirrored', shakes(zigzag(6, 100).map(x => -x), 8) > 0);
check('shake: one after a long straight move', shakes([...Array.from({length: 50}, (_, i) => i * 10), ...zigzag(6, 100)], 8) > 0);
check('shake: two changes of direction are not enough', shakes(zigzag(3, 100), 8) === 0);
check('shake: a slow wiggle is not one', shakes(zigzag(12, 100), 30) === 0);
check('shake: short legs are not one', shakes(zigzag(20, 30), 4) === 0);
check('shake: a fast straight move is not one', shakes(Array.from({length: 100}, (_, i) => i * 20), 4) === 0);
check('shake: nor is a vertical one', shakes(new Array(100).fill(500), 8) === 0);
exit(failures ? 1 : 0);
