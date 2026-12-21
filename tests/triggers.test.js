// Run: gjs -m tests/triggers.test.js
import {exit} from 'system';
import {isFileDrag, placeNear} from '../droptray@dks75/lib/triggers.js';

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
exit(failures ? 1 : 0);
