// Pure decisions about drags: no shell or GTK imports, so `gjs -m` can test them.

/**
 * Does a drag carry files (or an image that can be saved as one)?
 * Browsers offer text/uri-list for links too, but add text/x-moz-url.
 * Chrome offers an image as application/octet-stream;name="photo.jpg".
 * @param {string[]} mimetypes
 */
export function isFileDrag(mimetypes) {
    return mimetypes.some(m => m.startsWith('application/vnd.portal.') || m.startsWith('image/') ||
            m.startsWith('application/octet-stream;name=')) ||
        (mimetypes.includes('text/uri-list') && !mimetypes.includes('text/x-moz-url'));
}

const OFFSET = 48;

/**
 * Where to put a tray so it is near the pointer but not under it: down and to
 * the right, on the other side near an edge, and always fully on screen.
 * @param {number[]} pointer [x, y]
 * @param {number[]} size [width, height]
 * @param {{x: number, y: number, width: number, height: number}} area work area of the monitor
 * @returns {number[]} [x, y] of the top-left corner
 */
export function placeNear([px, py], [width, height], area) {
    const place = (p, size, end) => p + OFFSET + size <= end ? p + OFFSET : p - OFFSET - size;
    return keepInside([place(px, width, area.x + area.width), place(py, height, area.y + area.height)], [width, height], area);
}

/** The nearest position at which a window is fully inside the area, or at least its top-left corner is. */
export function keepInside([x, y], [width, height], area) {
    return [
        Math.max(area.x, Math.min(x, area.x + area.width - width)),
        Math.max(area.y, Math.min(y, area.y + area.height - height)),
    ];
}
