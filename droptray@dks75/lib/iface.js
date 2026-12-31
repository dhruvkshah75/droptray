// The D-Bus contract between the extension and the tray app. Both import this
// file, so it must not import anything from the shell or GTK.

export const APP_ID = 'io.github.dhruvkshah75.DropTray';
export const PATH = '/io/github/dhruvkshah75/DropTray';
export const IFACE = `
<node>
  <interface name="${APP_ID}">
    <!-- id, x, y; -1,-1 means "the extension decides where"; an empty id means the first tray, made if there is none -->
    <method name="ShowTray"><arg type="s" direction="in"/><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <!-- shows a tray folded up for the drag in progress; EndDrag hides it again if nothing was dropped into it -->
    <method name="OfferTray"><arg type="s" direction="in"/></method>
    <!-- the user takes hold of the window to move or resize it (true), or lets go (false) -->
    <method name="GrabTray"><arg type="s" direction="in"/><arg type="b" direction="in"/></method>
    <method name="HideTray"><arg type="s" direction="in"/></method>
    <!-- id, name, colour, item count -->
    <method name="ListTrays"><arg type="a(sssu)" direction="out"/></method>
    <!-- name (empty: "Tray N") -> id; its name is ready to be edited when it is first shown -->
    <method name="NewTray"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
    <!-- drop targets for every tray, shown during a drag -->
    <method name="ShowPicker"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
    <method name="EndDrag"/>
    <signal name="TraysChanged"><arg type="a(sssu)"/></signal>
    <!-- id, on show and on drop -->
    <signal name="TrayUsed"><arg type="s"/></signal>
  </interface>
</node>`;
