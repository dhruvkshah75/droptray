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

/** Recognises a quick left-right shake. Its state never grows, however long the drag. */
export class ShakeDetector {
    /**
     * @param {number} reversals changes of direction that make a shake
     * @param {number} windowMs time within which they must happen
     * @param {number} minLeg pixels to move between two of them
     */
    constructor(reversals, windowMs, minLeg) {
        this._windowMs = windowMs;
        this._minLeg = minLeg;
        this._times = new Array(reversals).fill(-Infinity); // of the last reversals, as a ring
        this._next = 0;
        this._direction = 0; // unknown until the first full leg
        this._far = null; // the furthest point in that direction
    }

    /** Runs on every pointer move of a drag. Returns whether this move completes a shake. */
    push(x, timeMs) {
        this._far ??= x;
        const moved = x - this._far;
        if (moved * this._direction > 0)
            this._far = x;
        if (Math.abs(moved) < this._minLeg || moved * this._direction > 0)
            return false;
        const first = this._direction === 0;
        this._direction = Math.sign(moved);
        this._far = x;
        if (first)
            return false;
        this._times[this._next] = timeMs;
        this._next = (this._next + 1) % this._times.length;
        return timeMs - this._times[this._next] <= this._windowMs; // now the oldest one
    }
}
