// One tray: files lie in its well, and its front, the lip below, is where to
// take hold of it.

import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {FileCell, Thumb, button, dragSource, fileContent, label} from './fileCell.js';
import {accepts} from './importer.js';
import {TrayFile, summarise} from './thumbs.js';

const ICON = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons/droptray-symbolic.svg');
const WIDTH = 300; // until the user resizes it
const CELL_WIDTH = 90; // these two follow from style.css
const MARGIN = 15; // from the edge of the tray to its files
const SETTLED_MS = 100; // for a new size to get through
const MAX_TRIES = 5;
const FOLDED_THUMBS = 4;
const ANIMATION_MS = 150;

export const TrayWindow = GObject.registerClass(class TrayWindow extends Adw.Window {
    /**
     * @param app the TrayApp
     * @param tray the tray's entry in the store
     */
    _init(app, tray) {
        super._init({css_classes: ['tray']});
        this._app = app;
        this._id = tray.id;
        this.dragging = false; // one of our own files
        this._folded = false; // folded up for now, whatever the store says
        this._confirming = false; // asking whether to delete the tray
        this._sizing = null; // its size when the user took hold of it, while they do
        this._tries = 0;
        this._held = false; // the pointer is where the tray is moved by
        this._fitId = 0;
        this._target = null; // the file whose menu is open
        this._files = new Gio.ListStore({item_type: TrayFile.$gtype});
        this._addActions();

        this._pages = new Gtk.Stack({
            hhomogeneous: false, vhomogeneous: false, vexpand: true,
            transition_type: Gtk.StackTransitionType.CROSSFADE, transition_duration: ANIMATION_MS,
        });
        this._pages.add_named(this._makeGrid(), 'grid');
        this._pages.add_named(this._makeEmpty(), 'empty');
        this._pages.add_named(this._makeFolded(), 'folded');
        this._pages.add_named(this._makeQuestion(), 'question');

        this._toasts = new Adw.ToastOverlay({child: this._pages, css_classes: ['well'], overflow: Gtk.Overflow.HIDDEN});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, css_classes: ['body']});
        box.append(this._toasts);
        box.append(this._makeLip());
        this.content = box;

        const target = new Gtk.DropTargetAsync({actions: Gdk.DragAction.COPY});
        target.connect('accept', (_target, drop) => !this.dragging && accepts(drop));
        target.connect('drop', (_target, drop) => {
            app.receive(this._id, drop).catch(e => logError(e, 'drop on a tray'));
            return true;
        });
        box.add_controller(target);
        this.add_controller(shortcuts({
            Escape: () => this._confirming ? this._ask(false) : this.close(),
            '<Control>v': () => this._paste(),
            '<Control>c': () => this._copy(this._selected()),
        }));
        const motion = new Gtk.EventControllerMotion();
        motion.connect('enter', () => this._hold(false)); // back from being moved; the lip says so itself if it is there
        this.add_controller(motion);
        for (const side of ['width', 'height'])
            this.connect(`notify::default-${side}`, () => this._resized());
        this.refresh();
    }

    get _tray() {
        return this._app.store.find(this._id);
    }

    get _foldedUp() {
        return this._folded || !this._tray.expanded;
    }

    /** Shown for a drag in progress, and nothing dropped into it yet. */
    get offered() {
        return this.title.endsWith(':drag');
    }

    /** From now on it stays open after the drag. */
    keep() {
        if (this.offered)
            this.title = `droptray:tray:${this._id}:kept`;
    }

    /** Ends the folding up for a drag, so that every file can be seen and taken. */
    unfold() {
        if (!this._folded)
            return;
        this._folded = false;
        this.refresh();
    }

    /**
     * Shows it unless it is already open. The extension reads the position from the title.
     * @param {string} at "x,y", or "drag" to show it folded up for a drag
     */
    showAt(at) {
        if (this.visible)
            return;
        this._folded = at === 'drag';
        this._held = false; // it may have been hidden with the pointer on it
        this._confirming = false;
        this._selection.unselect_all();
        this.refresh();
        this._check([...this._files]);
        this.title = `droptray:tray:${this._id}:${at}`;
        this.visible = true;
        this._focusFiles();
    }

    hide() {
        this.visible = false;
        this._name.stop_editing(true); // else it would still be open for editing when shown again
        this.application?.remove_window(this);
    }

    /** Draws the tray as it is in the store now. */
    refresh() {
        const {name, items} = this._tray;
        const expanded = !this._foldedUp;
        this.update_property([Gtk.AccessibleProperty.LABEL], [`DropTray: ${name}`]);
        if (!this._name.editing)
            this._name.text = name;

        const wanted = new Set(items.map(i => i.uri));
        for (let i = this._files.n_items - 1; i >= 0; i--) {
            if (!wanted.delete(this._files.get_item(i).uri))
                this._files.remove(i);
        }
        const added = [...wanted].map(uri => new TrayFile(uri, this.visible));
        this._files.splice(this._files.n_items, 0, added);
        this._check(added);

        this._thumbs.forEach((thumb, i) => {
            thumb.visible = i < items.length;
            thumb.tooltip_text = this._files.get_item(i)?.name ?? null;
            thumb.show(this._files.get_item(i));
        });
        this._more.label = items.length > FOLDED_THUMBS ? `+${items.length - FOLDED_THUMBS}` : '';
        this._foldedEmpty.visible = items.length === 0;
        this._question.label = `Delete “${name}”?`;
        this._actions.lookup_action('folded').state = new GLib.Variant('b', !expanded);
        const page = this._confirming ? 'question' : !expanded ? 'folded' : items.length > 0 ? 'grid' : 'empty';
        if (page !== 'grid' && page !== this._pages.visible_child_name)
            this.set_focus(null); // left on a hidden file, no key would reach the tray
        this._pages.visible_child_name = page;
        this._tries = 0;
        this._fit();
        this._summarise();
        if (added.length > 0 && this.visible)
            this._grid.scroll_to(this._files.n_items - 1, Gtk.ListScrollFlags.NONE, null);
    }

    /** As large as its files need, or as the user made it. Folded up it has one size only. */
    _fit() {
        const [width, height] = this._wantedSize();
        if (width > 0)
            this._setColumns(width); // first, for the height depends on it
        this._scroller.propagate_natural_height = height < 0;
        this._alignName();
        this._updateResizable();
        this.set_default_size(width, height);
    }

    /**
     * As many columns as fit. GTK's own choice is no use here: it makes cells for 30 rows of the
     * most columns allowed, and works out the height with the fewest.
     */
    _setColumns(width) {
        this._grid.min_columns = this._grid.max_columns = Math.max(2, Math.floor((width - 2 * MARGIN) / CELL_WIDTH));
    }

    /** -1 is what its content asks for. */
    _wantedSize() {
        return this._foldedUp ? [-1, -1] : this._tray.size ?? [WIDTH, -1];
    }

    /**
     * GTK keeps the default size in step with the real one. A size that the desktop had already
     * sent, along with the focus for example, may undo ours: then ask again.
     */
    _resized() {
        this._setColumns(this.default_width);
        if (this._sizing || this._fitId)
            return;
        this._fitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLED_MS, () => {
            this._fitId = 0;
            if (!this._tray || !this.visible || this._sizing) // no tray: deleted meanwhile
                return GLib.SOURCE_REMOVE;
            let [width, height] = this._wantedSize();
            if (width < 0)
                [, width] = this.content.measure(Gtk.Orientation.HORIZONTAL, -1);
            if (height < 0)
                [, height] = this.content.measure(Gtk.Orientation.VERTICAL, width);
            if ((this.default_width !== width || this.default_height !== height) && this._tries++ < MAX_TRIES)
                this._fit();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** The user takes hold of the window, or lets go of it. If that changed its size, it keeps it. */
    grabbed(held) {
        const size = () => [this.default_width, this.default_height];
        if (held) {
            this._sizing = size();
            return;
        }
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLED_MS, () => {
            const before = this._sizing;
            this._sizing = null;
            if (this._tray && !this._foldedUp && before && `${size()}` !== `${before}`)
                this._app.store.resize(this._id, ...size());
            return GLib.SOURCE_REMOVE;
        });
    }

    /** As wide as the text, but folded up the text must not decide how wide the tray is. */
    _alignName() {
        const fill = this._name.editing || this._foldedUp;
        this._nameText.max_width_chars = fill ? 1 : -1;
        this._name.halign = fill ? Gtk.Align.FILL : Gtk.Align.START;
    }

    /** A window that can be resized fills half the screen when it is moved to an edge. So where the tray is moved by, it cannot be. */
    _updateResizable() {
        this.resizable = !this._foldedUp && !this._held;
    }

    _hold(held) {
        this._held = held;
        this._updateResizable();
    }

    editName() {
        this._name.start_editing();
    }

    /** A short message that goes away by itself. */
    say(message) {
        this._toasts.add_toast(new Adw.Toast({custom_title: new Gtk.Label({label: message, wrap: true, xalign: 0})}));
    }

    /** Closing only hides it, and lets the app exit once nothing else is open. */
    vfunc_close_request() {
        this.hide();
        return true;
    }

    /** The files that an action on this one is about: the whole selection if it is part of it. */
    group(file) {
        const selected = this._selected();
        return selected.includes(file) ? selected : [file];
    }

    /** The pointer is on this file, so it may be used next. */
    hover(file) {
        this._check(this.group(file));
    }

    openItem(file) {
        this._launch(file, 'launch');
    }

    reveal(file) {
        this._launch(file, 'open_containing_folder');
    }

    /** Fades files out, then takes them off the tray. */
    remove(files) {
        const uris = files.map(f => f.uri);
        for (const cell of this._cells) {
            if (files.includes(cell.file))
                cell.add_css_class('leaving');
        }
        const remove = () => {
            if (this._tray) // not deleted meanwhile
                this._app.store.removeItems(this._id, uris);
            return GLib.SOURCE_REMOVE;
        };
        if (this.get_settings().gtk_enable_animations)
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, ANIMATION_MS, remove);
        else
            remove();
    }

    openMenu(cell, x, y) {
        const {file} = cell;
        const files = this.group(file);
        if (files.length === 1)
            this._selection.select_item([...this._files].indexOf(file), true);
        this._target = file;
        for (const name of ['open', 'reveal', 'copy'])
            this._actions.lookup_action(name).enabled = !file.missing; // it can only be removed
        const [, at] = cell.compute_point(this._grid, new Graphene.Point({x, y}));
        this._menu.pointing_to = new Gdk.Rectangle({x: at.x, y: at.y, width: 1, height: 1});
        this._menu.popup();
    }

    _makeLip() {
        // Only as wide as the name: a click next to it is for the tray, to paste into for example.
        this._name = new Gtk.EditableLabel({css_classes: ['title'], width_chars: 1, max_width_chars: 1});
        // A long name must not widen the tray. The label inside has no property for that.
        const text = this._name.get_first_child().get_first_child();
        text.ellipsize = Pango.EllipsizeMode.END;
        this._nameText = text;
        // Its own drag and drop, of text, would take drags meant to move the tray and files dropped on the name.
        for (const widget of [this._name, text]) {
            const controllers = widget.observe_controllers();
            for (let i = controllers.get_n_items() - 1; i >= 0; i--) {
                const controller = controllers.get_item(i);
                if (controller instanceof Gtk.DragSource || controller instanceof Gtk.DropTarget)
                    widget.remove_controller(controller);
            }
        }
        this._count = new Gtk.Label({
            css_classes: ['count'], halign: Gtk.Align.START, valign: Gtk.Align.END, tooltip_text: 'Drag to take everything',
            cursor: Gdk.Cursor.new_from_name('grab', null),
        });
        this._count.add_controller(dragSource(this, () => [...this._files], () => this._thumbs[0].dragIcon));
        const everything = new Gtk.EventControllerMotion();
        everything.connect('enter', () => this._check([...this._files]));
        this._count.add_controller(everything);

        const controls = new Gtk.Box({css_classes: ['controls'], halign: Gtk.Align.END, valign: Gtk.Align.CENTER});
        controls.append(button('list-add-symbolic', 'Add files', 'tray.add'));
        const menu = new Gio.Menu();
        const paste = Gio.MenuItem.new('Paste', 'tray.paste');
        paste.set_attribute_value('accel', new GLib.Variant('s', '<Control>v'));
        menu.append_item(paste);
        menu.append('Folded up', 'tray.folded');
        menu.append('New tray', 'tray.new');
        menu.append('Delete tray', 'tray.delete');
        const more = new Gtk.MenuButton({icon_name: 'view-more-symbolic', menu_model: menu, css_classes: ['flat'], focus_on_click: false});
        label(more, 'More');
        controls.append(more);
        controls.append(button('window-close-symbolic', 'Hide', 'window.close'));

        this._name.connect('notify::editing', () => {
            const {editing, text} = this._name;
            controls.visible = !editing;
            this._alignName();
            if (editing)
                return;
            if (text !== this._tray.name)
                this._app.store.rename(this._id, text);
            this._focusFiles();
        });
        // On top of the handle: inside it, a drag of the count would move the tray.
        const handle = new Gtk.WindowHandle({child: this._name});
        const lip = new Gtk.Overlay({child: handle, css_classes: ['lip']});
        // Brightens under the pointer. That also makes GTK draw, without which the desktop would not hear of _hold().
        lip.add_overlay(new Gtk.Box({css_classes: ['grip'], halign: Gtk.Align.CENTER, valign: Gtk.Align.END, can_target: false}));
        lip.add_overlay(this._count);
        lip.add_overlay(controls);
        // Moving the tray takes the pointer away from us too, so with the button down leaving means nothing.
        let pressed = false;
        const press = new Gtk.GestureClick({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        press.connect('pressed', () => (pressed = true));
        press.connect('released', () => (pressed = false));
        handle.add_controller(press);
        const motion = new Gtk.EventControllerMotion();
        motion.connect('enter', () => {
            pressed = false;
            this._hold(true);
        });
        motion.connect('leave', () => pressed || this._hold(false));
        lip.add_controller(motion);
        return lip;
    }

    _makeGrid() {
        // Ours to look through: a JS reference to the grid's own children would let
        // the garbage collector destroy them, which GTK does not survive well.
        this._cells = new Set();
        const factory = new Gtk.SignalListItemFactory();
        factory.connect('setup', (_factory, item) => {
            item.child = new FileCell(this);
            this._cells.add(item.child);
        });
        factory.connect('teardown', (_factory, item) => this._cells.delete(item.child));
        factory.connect('bind', (_factory, item) => {
            item.accessible_label = item.item.name;
            item.child.show(item.item);
        });
        factory.connect('unbind', (_factory, item) => item.child.show(null));
        this._selection = new Gtk.MultiSelection({model: this._files});
        this._grid = new Gtk.GridView({model: this._selection, factory, min_columns: 3, max_columns: 3});
        this._grid.update_property([Gtk.AccessibleProperty.LABEL], ['Files']);
        this._grid.connect('activate', (_grid, position) => this.openItem(this._files.get_item(position)));
        this._grid.add_controller(shortcuts({
            Delete: () => this.remove(this._selected()),
            'Menu|<Shift>F10': () => {
                const [file] = this._selected();
                const cell = [...this._cells].find(c => c.file && c.file === file);
                if (cell)
                    this.openMenu(cell, cell.get_width() / 2, cell.get_height() / 2);
            },
        }));

        const menu = new Gio.Menu();
        menu.append('Open', 'tray.open');
        menu.append('Show in Files', 'tray.reveal');
        menu.append('Copy', 'tray.copy');
        menu.append('Remove from tray', 'tray.remove');
        this._menu = new Gtk.PopoverMenu({menu_model: menu, has_arrow: false, halign: Gtk.Align.START});
        this._menu.set_parent(this._grid);
        this._scroller = new Gtk.ScrolledWindow({
            // Not NEVER: then the tray could be made wider, but not narrower again.
            child: this._grid, css_classes: ['files'], hscrollbar_policy: Gtk.PolicyType.EXTERNAL,
            min_content_width: 196, min_content_height: 132, max_content_height: 410,
        });
        return this._scroller;
    }

    _makeEmpty() {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8, valign: Gtk.Align.CENTER, css_classes: ['empty', 'dim-label'],
        });
        box.append(new Gtk.Image({gicon: Gio.FileIcon.new(ICON), pixel_size: 32}));
        box.append(new Gtk.Label({label: 'Drop files here', css_classes: ['heading']}));
        box.append(new Gtk.Label({label: 'or paste with Ctrl+V'}));
        return box;
    }

    /** What a tray that is folded up shows: its first few files. */
    _makeFolded() {
        const box = new Gtk.Box({css_classes: ['folded'], spacing: 8});
        this._thumbs = Array.from({length: FOLDED_THUMBS}, (_, i) => {
            const thumb = new Thumb(32);
            thumb.cursor = Gdk.Cursor.new_from_name('grab', null);
            // Just this one: a selection made before folding up cannot be seen now.
            const file = () => [this._files.get_item(i)];
            thumb.add_controller(dragSource(this, file, () => thumb.dragIcon));
            const motion = new Gtk.EventControllerMotion();
            motion.connect('enter', () => this._check(file()));
            thumb.add_controller(motion);
            return thumb;
        });
        this._thumbs.forEach(t => box.append(t));
        this._more = new Gtk.Label({css_classes: ['count']});
        this._foldedEmpty = new Gtk.Label({label: 'Drop files here', height_request: 32, css_classes: ['dim-label']});
        box.append(this._more);
        box.append(this._foldedEmpty);
        return box;
    }

    _makeQuestion() {
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, css_classes: ['question'], spacing: 6});
        const text = {wrap: true, xalign: 0, max_width_chars: 1, hexpand: true, halign: Gtk.Align.FILL};
        this._question = new Gtk.Label({...text, css_classes: ['heading']});
        box.append(this._question);
        box.append(new Gtk.Label({...text, label: 'The files themselves are not deleted.'}));
        const answers = new Gtk.Box({spacing: 8, homogeneous: true, margin_top: 8});
        this._cancel = new Gtk.Button({label: 'Cancel'});
        this._cancel.connect('clicked', () => this._ask(false));
        const yes = new Gtk.Button({label: 'Delete', css_classes: ['destructive-action']});
        yes.connect('clicked', () => this._app.store.delete(this._id));
        answers.append(this._cancel);
        answers.append(yes);
        box.append(answers);
        return box;
    }

    _addActions() {
        const {store} = this._app;
        this._actions = new Gio.SimpleActionGroup();
        const add = (name, fn) => {
            const action = new Gio.SimpleAction({name});
            action.connect('activate', fn);
            this._actions.add_action(action);
        };
        add('new', () => this._app.ShowTray(this._app.NewTray(''), -1, -1));
        const folded = new Gio.SimpleAction({name: 'folded', state: new GLib.Variant('b', false)});
        folded.connect('activate', () => {
            const unfold = this._foldedUp;
            this._folded = false;
            store.expand(this._id, unfold);
        });
        this._actions.add_action(folded);
        add('add', () => this._addFiles());
        add('paste', () => this._paste());
        add('delete', () => this._tray.items.length > 0 ? this._ask(true) : store.delete(this._id));
        add('open', () => this.openItem(this._target));
        add('reveal', () => this.reveal(this._target));
        add('copy', () => this._copy(this.group(this._target)));
        add('remove', () => this.remove(this.group(this._target)));
        this.insert_action_group('tray', this._actions);
    }

    /** Lets the user pick files in a file window. */
    _addFiles() {
        const dialog = new Gtk.FileDialog({title: `Add files to “${this._tray.name}”`, accept_label: 'Add'});
        dialog.open_multiple(this, null, (_dialog, res) => {
            let files;
            try {
                files = [...dialog.open_multiple_finish(res)];
            } catch (e) {
                if (!e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    this.say(`Could not open the file window: ${e.message}`);
                return;
            }
            if (this._tray) // not deleted meanwhile
                this._app.store.addItems(this._id, files.map(f => f.get_uri()));
        });
    }

    /** Files copied in another app, or an image such as a screenshot. */
    _paste() {
        const clipboard = this.get_clipboard();
        if (accepts(clipboard))
            this._app.receive(this._id, clipboard).catch(e => logError(e, 'paste'));
        else
            this.say('Copy a file or an image first');
    }

    _copy(files) {
        const content = fileContent(files);
        if (content)
            this.get_clipboard().set_content(content);
        else
            this.say('Select a file first');
    }

    _ask(confirming) {
        this._confirming = confirming;
        this.refresh();
        if (confirming)
            this._cancel.grab_focus();
        else
            this._focusFiles();
    }

    _focusFiles() {
        if (this._pages.visible_child_name === 'grid')
            this._grid.grab_focus();
        else
            this.set_focus(null); // on something hidden, no key would reach the tray
    }

    _selected() {
        return [...this._files].filter((_f, i) => this._selection.is_selected(i));
    }

    /** Looks whether files are still there, then adds up their sizes. */
    async _check(files) {
        await Promise.all(files.map(f => f.check()));
        this._summarise();
    }

    _summarise() {
        this._count.label = summarise([...this._files]);
    }

    async _launch(file, how) {
        await this._check([file]);
        if (file.missing)
            return;
        const launcher = new Gtk.FileLauncher({file: file.file});
        launcher[how](this, null, (_launcher, res) => {
            try {
                launcher[`${how}_finish`](res);
            } catch (e) {
                if (!e.matches(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    this.say(`Could not open ${file.name}: ${e.message}`);
            }
        });
    }
});

/** @param {Object<string, () => void>} keys what to do for each trigger */
function shortcuts(keys) {
    const controller = new Gtk.ShortcutController();
    for (const [trigger, fn] of Object.entries(keys)) {
        controller.add_shortcut(Gtk.Shortcut.new(Gtk.ShortcutTrigger.parse_string(trigger),
            Gtk.CallbackAction.new(() => (fn(), true))));
    }
    return controller;
}
