# DropTray release checklist

Only publish after checking the exact packaged ZIP on GNOME 46 / Wayland (Ubuntu 24.04). A GitHub Actions artifact or a local `make pack` produces the ZIP; the source-code archive is not installable.

## Before publishing

- [ ] `make test` passes; `make drive-zip` passes in an isolated shell.
- [ ] Install the ZIP, log out/in, enable it, and confirm the top-bar icon appears. Update from an earlier ZIP if available.
- [ ] Drag files from Files, Chrome and Firefox; drag one, several and all back into another app. Verify text/link/tab drags do not trigger it.
- [ ] Paste a real screenshot, copy files out, resize, rename, fold and reopen a tray. Check the shake gesture, shortcut and settings.
- [ ] Try full-screen apps, a second monitor, and typing while the tray appears; check for focus theft/flicker.
- [ ] Lock/unlock and log out/in; confirm files, positions and dimensions persist. Uninstalling must not delete actual files.
- [ ] Run `make cpu` and `make drive-cpu`; compare to the existing measurements. No idle regression.

Use a nested or headless shell for automated testing. The real-session checks above are manual; see [PLAN.md](PLAN.md).

## Prepare and publish a release

1. Confirm the intended version in `droptray@dks75/metadata.json`. Run the package workflow or build/test locally, then complete the checklist.
2. Tag the tested commit (for the first release, `v1.0` matches the current version):

   ```bash
   git tag v1.0
   git push origin v1.0
   ```

3. The tag workflow runs the unit tests, uses the existing `make pack`, verifies the archive and checksum, and creates a **draft** release with both files attached.
4. Review the draft and verify its ZIP before publishing. After publishing, the README's latest-release link points to it. Do not publish if the manual checks fail.
