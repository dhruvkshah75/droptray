// Pure decisions about drags: no shell or GTK imports, so `gjs -m` can test them.

/**
 * Does a drag carry files (or an image that can be saved as one)?
 * Browsers offer text/uri-list for links too, but add text/x-moz-url.
 * @param {string[]} mimetypes
 */
export function isFileDrag(mimetypes) {
    return mimetypes.some(m => m.startsWith('application/vnd.portal.') || m.startsWith('image/')) ||
        (mimetypes.includes('text/uri-list') && !mimetypes.includes('text/x-moz-url'));
}
