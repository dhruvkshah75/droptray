// Run: gjs -m tests/triggers.test.js
import {exit} from 'system';
import {isFileDrag} from '../droptray@dks75/lib/triggers.js';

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
// `make nested` writes to .nested/nested/shell.log. null = not recorded yet.
const REAL = [
    ['Files: two files', true, null],
    ['Firefox (snap): image', true, null],
    ['Firefox (snap): link', false, null],
    ['Firefox (snap): tab', false, null],
    ['Chrome: image', true, null],
    ['Chrome: link', false, null],
    ['Chrome: tab', false, null],
];
for (const [name, isFile, mimetypes] of REAL) {
    if (mimetypes)
        check(`real drag, ${name}`, isFileDrag(mimetypes) === isFile);
    else
        print(`MISSING real drag, ${name}`);
}
exit(failures ? 1 : 0);
