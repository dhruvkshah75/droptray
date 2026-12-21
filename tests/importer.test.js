// Run: gjs -m tests/importer.test.js
import GLib from 'gi://GLib';
import {exit} from 'system';
import {imageName} from '../droptray@dks75/tray/importer.js';

const encode = s => new TextEncoder().encode(s);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
let failures = 0;
for (const [name, data, wanted] of [
    ['photo.png', PNG, 'photo.png'],
    ['photo.jpg', PNG, 'photo.png'],
    ['photo.jpeg', JPEG, 'photo.jpeg'],
    ['photo', JPEG, 'photo.jpg'],
    ['image.php', JPEG, 'image.jpg'],
    ['', PNG, 'image.png'],
    ['x', encode('GIF89a'), 'x.gif'],
    ['x', encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.svg'],
    ['x', encode('RIFF\x20\0\0\0WEBPVP8 '), 'x.webp'],
    ['x', encode('\0\0\0\x20ftypavif'), 'x.avif'],
    ['photo.jpg', encode('<!DOCTYPE html><html><body>no</body></html>'), null],
    ['photo.png', encode('hello'), null],
    ['photo.png', new Uint8Array(), null],
]) {
    let got = null;
    try {
        got = imageName(name, new GLib.Bytes(data));
    } catch {}
    const ok = got === wanted;
    print(`${ok ? 'ok  ' : 'FAIL'} image name ${JSON.stringify(name)} -> ${got}${ok ? '' : `, wanted ${wanted}`}`);
    if (!ok)
        failures++;
}
exit(failures ? 1 : 0);
