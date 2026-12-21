UUID     := droptray@dks75
SRC      := $(CURDIR)/$(UUID)
DEST     := $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: all schemas install uninstall pack test nested drags headless drive cpu logs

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
	gnome-extensions pack $(BUILD)/$(UUID) --force --extra-source=lib --out-dir=$(CURDIR)
	rm -rf $(BUILD)

test:
	gjs -m tests/triggers.test.js

# Test shells, isolated in .nested/ (see tests/shell.sh). nested is a window for
# trying things by hand; headless has no screen and takes scripted drags.
nested headless: schemas
	tests/shell.sh $@

# A nested shell with Files, Chrome and Firefox open, for real drags by hand.
drags: schemas
	tests/shell.sh nested tests/realdrags.sh

# Scripted drags in the headless shell.
drive: schemas
	tests/shell.sh headless gjs -m tests/drive.js

# Idle CPU with the extension off and on. Takes about 75 seconds.
cpu: schemas
	tests/cpu.sh

logs:
	journalctl --user -f -o cat /usr/bin/gnome-shell
