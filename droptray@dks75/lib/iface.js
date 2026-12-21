// The D-Bus contract between the extension and the tray app. Both import this
// file, so it must not import anything from the shell or GTK.

export const APP_ID = 'io.github.dhruvkshah75.DropTray';
export const PATH = '/io/github/dhruvkshah75/DropTray';
export const IFACE = `
<node>
  <interface name="${APP_ID}">
    <!-- id, x, y; -1,-1 means "the extension decides where" -->
    <method name="ShowTray"><arg type="s" direction="in"/><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <method name="HideTray"><arg type="s" direction="in"/></method>
    <!-- id, name, colour, item count -->
    <method name="ListTrays"><arg type="a(sssu)" direction="out"/></method>
  </interface>
</node>`;
