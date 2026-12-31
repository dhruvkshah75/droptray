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

import {FileCell, Thumb, button, dragSource, label} from './fileCell.js';
import {accepts} from './importer.js';
import {TrayFile, summarise} from './thumbs.js';

const ICON = Gio.File.new_for_uri(import.meta.url).get_parent().get_parent().get_child('icons/droptray-symbolic.svg');
const WELL_WIDTH = 288;
const FOLDED_THUMBS = 4;
const ANIMATION_MS = 150;

export const TrayWindow = GObject.registerClass(class TrayWindow extends Adw.Window {
    /**
     * @param app the TrayApp
     * @param tray the tray's entry in the store
     */
    _init(app, tray) {
        // Not resizable means: always as large as its content asks for.
        super._init({resizable: false, css_classes: ['tray']});
        this._app = app;
        this._id = tray.id;
        this.dragging = false; // one of our own files
        this._folded = false; // folded up for now, whatever the store says
        this._confirming = false; // asking whether to delete the tray
        this._target = null; // the file whose menu is open
        this._files = new Gio.ListStore({item_type: TrayFile.$gtype});
        this._addActions();

        this._pages = new Gtk.Stack({
            hhomogeneous: false, vhomogeneous: false, interpolate_size: true, vexpand: true,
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
        }));
        this.refresh();
    }

    get _tray() {
        return this._app.store.find(this._id);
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
        const expanded = this._tray.expanded && !this._folded;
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

        this._fold.child.icon_name = expanded ? 'pan-up-symbolic' : 'pan-down-symbolic';
        this._new.visible = expanded; // else there is no room for it
        label(this._fold, expanded ? 'Fold up' : 'Unfold');
        this._thumbs.forEach((thumb, i) => {
            thumb.visible = i < items.length;
            thumb.tooltip_text = this._files.get_item(i)?.name ?? null;
            thumb.show(this._files.get_item(i));
        });
        this._more.label = items.length > FOLDED_THUMBS ? `+${items.length - FOLDED_THUMBS}` : '';
        this._foldedEmpty.visible = items.length === 0;
        this._questionBox.width_request = expanded ? WELL_WIDTH : -1;
        this._question.label = `Delete “${name}”?`;
        this._pages.visible_child_name = this._confirming ? 'question'
            : !expanded ? 'folded' : items.length > 0 ? 'grid' : 'empty';
        this._summarise();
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
        for (const name of ['open', 'reveal'])
            this._actions.lookup_action(name).enabled = !file.missing; // it can only be removed
        const [, at] = cell.compute_point(this._grid, new Graphene.Point({x, y}));
        this._menu.pointing_to = new Gdk.Rectangle({x: at.x, y: at.y, width: 1, height: 1});
        this._menu.popup();
    }

    _makeLip() {
        this._name = new Gtk.EditableLabel({css_classes: ['title']});
        // A long name must not widen the tray. The label inside has no property for that.
        const text = this._name.get_first_child().get_first_child();
        text.ellipsize = Pango.EllipsizeMode.END;
        text.max_width_chars = 1;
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

        const controls = new Gtk.Box({
            css_classes: ['controls'], halign: Gtk.Align.END,
        });
        this._new = button('list-add-symbolic', 'New tray', 'tray.new');
        controls.append(this._new);
        this._fold = button('pan-up-symbolic', 'Fold up', 'tray.fold');
        controls.append(this._fold);
        controls.append(button('user-trash-symbolic', 'Delete tray', 'tray.delete'));
        controls.append(button('window-close-symbolic', 'Hide', 'window.close'));

        this._name.connect('notify::editing', () => {
            const {editing, text} = this._name;
            controls.visible = !editing;
            if (editing)
                return;
            if (text !== this._tray.name)
                this._app.store.rename(this._id, text);
            this._focusFiles();
        });
        // On top of the handle: inside it, a drag of the count would move the tray.
        const lip = new Gtk.Overlay({child: new Gtk.WindowHandle({child: this._name}), css_classes: ['lip']});
        lip.add_overlay(this._count);
        lip.add_overlay(controls);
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
        menu.append('Remove from tray', 'tray.remove');
        this._menu = new Gtk.PopoverMenu({menu_model: menu, has_arrow: false, halign: Gtk.Align.START});
        this._menu.set_parent(this._grid);
        return new Gtk.ScrolledWindow({
            child: this._grid, css_classes: ['files'], hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true, min_content_height: 146, max_content_height: 410,
        });
    }

    _makeEmpty() {
        const box = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL, spacing: 8, valign: Gtk.Align.CENTER, css_classes: ['empty', 'dim-label'],
        });
        box.append(new Gtk.Image({gicon: Gio.FileIcon.new(ICON), pixel_size: 32}));
        box.append(new Gtk.Label({label: 'Drop files here'}));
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
        this._questionBox = box;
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
        add('fold', () => {
            const expanded = this._tray.expanded && !this._folded;
            this._folded = false;
            store.expand(this._id, !expanded);
        });
        add('delete', () => this._tray.items.length > 0 ? this._ask(true) : store.delete(this._id));
        add('open', () => this.openItem(this._target));
        add('reveal', () => this.reveal(this._target));
        add('remove', () => this.remove(this.group(this._target)));
        this.insert_action_group('tray', this._actions);
    }

    _ask(confirming) {
        this._confirming = confirming;
        this.refresh();
        if (confirming)
            this._cancel.grab_focus();
        else
            this._focusFiles();
    }

    /** Not possible while the grid is not on show; then nothing has the focus. */
    _focusFiles() {
        if (!this._grid.grab_focus())
            this.set_focus(null);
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
