// Turns Mutter's three drag signals into one drag session.

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import {guard} from './safe.js';
import {isFileDrag} from './triggers.js';

export class DragWatcher {
    /**
     * @param {boolean} debug log each drag's start and end
     * @param {{start: () => void, move: (x: number, y: number) => void, end: () => void}} fileDrag
     *   called once a drag turns out to carry files, on every move after that, and when it ends
     */
    constructor(debug, fileDrag) {
        this._debug = debug;
        this._fileDrag = fileDrag;
        /** The drag in progress, or null. */
        this.session = null;
        this._selection = global.display.get_selection();
        this._ownerId = 0;
        this._dnd = global.backend.get_dnd();
        this._ids = [
            this._dnd.connect('dnd-enter', guard('drag enter', () => this._enter())),
            this._dnd.connect('dnd-position-change', guard('drag move', (_dnd, x, y) => this._move(x, y))),
            this._dnd.connect('dnd-leave', guard('drag leave', () => this._leave())),
        ];
    }

    destroy() {
        this._ids.forEach(id => this._dnd.disconnect(id));
        this._ids = [];
        this._stopWaiting();
        this.session = null;
    }

    _enter() {
        this._stopWaiting();
        const [x, y] = global.get_pointer();
        this.session = {start: GLib.get_monotonic_time(), x, y, moves: 0, isFile: false};
        if (this._readTypes())
            return;
        // X11 apps may announce their types only after the drag has started.
        this._ownerId = this._selection.connect('owner-changed', guard('drag owner', (_sel, type) => {
            if (type !== Meta.SelectionType.SELECTION_DND)
                return;
            this._stopWaiting();
            this._readTypes();
        }));
    }

    /** Runs on every pointer move of a drag: keep it to a few assignments. */
    _move(x, y) {
        const s = this.session;
        if (!s)
            return;
        s.x = x;
        s.y = y;
        s.moves++;
        if (s.isFile)
            this._fileDrag.move(x, y);
    }

    _leave() {
        this._stopWaiting();
        const s = this.session;
        this.session = null;
        if (this._debug && s)
            console.log(`DropTray: leave ${JSON.stringify(s)}`);
        if (s?.isFile)
            this._fileDrag.end();
    }

    _readTypes() {
        const types = this._selection.get_mimetypes(Meta.SelectionType.SELECTION_DND);
        this.session.isFile = isFileDrag(types);
        if (this._debug)
            console.log(`DropTray: enter isFile=${this.session.isFile} ${JSON.stringify(types)}`);
        if (this.session.isFile)
            this._fileDrag.start();
        return types.length > 0;
    }

    _stopWaiting() {
        if (this._ownerId)
            this._selection.disconnect(this._ownerId);
        this._ownerId = 0;
    }
}
