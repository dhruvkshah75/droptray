UUID     := droptray@dks75
SRC      := $(CURDIR)/$(UUID)
DEST     := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install uninstall pack test nested drags headless drive $(DRIVES) drive-zip drive-cpu cpu logs

all: schemas

schemas:
	glib-compile-schemas $(SRC)/schemas

# Symlink the source tree so edits are picked up on the next shell (re)start.
install: schemas
	mkdir -p $(dir $(DEST))
	ln -sfn $(SRC) $(DEST)
	@echo "Installed. Log out/in (Wayland), then: gnome-extensions enable $(UUID)"

uninstall:
	-gnome-extensions disable $(UUID)
	rm -f $(DEST)

# The release zip, built from a staged copy so the development-only test hooks
# (lib/debug.js) are never shipped.
BUILD := $(CURDIR)/build
pack:
	rm -rf $(BUILD) && mkdir -p $(BUILD)
	cp -r $(SRC) $(BUILD)/$(UUID)
	rm -f $(BUILD)/$(UUID)/lib/debug.js $(BUILD)/$(UUID)/schemas/gschemas.compiled
	gnome-extensions pack $(BUILD)/$(UUID) --force --extra-source=lib --extra-source=tray --extra-source=icons --out-dir=$(CURDIR)
	rm -rf $(BUILD)

test:
	gjs -m tests/triggers.test.js
	gjs -m tests/store.test.js
	gjs -m tests/importer.test.js

# Test shells, isolated in .nested/ (see tests/shell.sh). nested is a window for
# trying things by hand; headless has no screen and takes scripted drags.
nested headless: schemas
	tests/shell.sh $@

# A nested shell with Files, Chrome and Firefox open, for real drags by hand.
drags: schemas
	tests/shell.sh nested tests/realdrags.sh

# Scripted drags, each part in a headless shell of its own, side by side. Run one
# part alone with e.g. `make drive-tray` (do that to compare its timings).
DRIVES := drive-drags drive-tray drive-triggers drive-prefs drive-idle drive-trays drive-imports drive-looks drive-size drive-clipboard drive-many
drive: schemas
	@$(MAKE) --no-print-directory -k -j4 -Otarget $(DRIVES)
$(DRIVES): drive-%: schemas
	@mkdir -p .nested && rm -rf .nested/$@/data/droptray .nested/$@/DropTray
	@RUN=$@ DROPTRAY_EXIT_MS=8000 tests/shell.sh headless gjs -m tests/drive.js $* 2>.nested/$@.err
	@[ $* != trays ] || RUN=$@ tests/shell.sh headless gjs -m tests/drive.js restored 2>>.nested/$@.err

# The release zip, installed as a user would into an empty test shell.
drive-zip: pack
	@rm -rf .nested/$@
	@RUN=$@ ZIP=$(UUID).shell-extension.zip tests/shell.sh headless gjs -m tests/drive.js triggers 2>/dev/null

# CPU during a drag and with a tray open. About a minute.
drive-cpu: schemas
	@RUN=$@ DROPTRAY_EXIT_MS=60000 tests/shell.sh headless gjs -m tests/drive.js cpu 2>.nested/$@.err

# Idle CPU with the extension off and on. Takes about 75 seconds.
cpu: schemas
	tests/cpu.sh

logs:
	journalctl --user -f -o cat /usr/bin/gnome-shell
