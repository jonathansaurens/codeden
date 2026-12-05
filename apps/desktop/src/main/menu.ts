import type { DesktopServer } from "@codeden/contracts";
import type { MenuItemConstructorOptions } from "electron";
import type { ZoomCommand } from "./zoom";

export interface MenuActions {
  openSettings: () => void;
  openInbox: () => void;
  checkForUpdates: () => void;
  openDocs: () => void;
  openLogs: () => void;
  exportDiagnostics: () => void;
  retryLoading: () => void;
  quit: () => void;
  zoom: (command: ZoomCommand) => void;
  /** Other CodeDen servers (§17.1). */
  servers: {
    list: DesktopServer[];
    open: (id: string) => void;
    add: () => void;
    manage: () => void;
    /** "Open at Start": `last`, This Mac or a server's id (`./servers/choice`). */
    startWith: string;
    setStartWith: (id: string) => void;
  };
}

/**
 * The Servers menu: each server with Cmd/Ctrl+1 to 9, then Open at Start, Add server and Manage
 * servers.
 */
export function serversMenu(servers: MenuActions["servers"]): MenuItemConstructorOptions {
  return {
    label: "Servers",
    submenu: [
      ...servers.list.map((server, index) => ({
        label: server.name,
        ...(index < 9 ? { accelerator: `CommandOrControl+${index + 1}` } : {}),
        click: () => servers.open(server.id),
      })),
      { type: "separator" },
      {
        label: "Open at Start",
        submenu: [
          { id: "last", label: "Last Used" },
          ...servers.list.map((server) => ({ id: server.id, label: server.name })),
        ].map((item) => ({
          label: item.label,
          type: "radio" as const,
          checked: servers.startWith === item.id,
          click: () => servers.setStartWith(item.id),
        })),
      },
      { label: "Add server...", click: servers.add },
      { label: "Manage servers...", click: servers.manage },
    ],
  };
}

/**
 * The zoom items. The visible ones carry the unshifted keys (Ctrl+= on Windows and Linux,
 * Cmd+= on macOS, where "+" usually needs Shift); hidden twins add Ctrl+Shift+= ("Plus"),
 * Ctrl+Shift+- and the numpad keys. Accelerators fire for hidden items on every OS, and
 * whether or not the menu bar is showing.
 */
function zoomItems(zoom: MenuActions["zoom"]): MenuItemConstructorOptions[] {
  const item = (label: string, command: ZoomCommand, accelerator: string, visible = true) => ({
    label,
    accelerator,
    click: () => zoom(command),
    ...(visible ? {} : { visible: false, acceleratorWorksWhenHidden: true }),
  });
  return [
    item("Actual Size", "reset", "CommandOrControl+0"),
    item("Zoom In", "in", "CommandOrControl+="),
    item("Zoom Out", "out", "CommandOrControl+-"),
    item("Actual Size", "reset", "CommandOrControl+num0", false),
    item("Zoom In", "in", "CommandOrControl+Plus", false),
    item("Zoom In", "in", "CommandOrControl+numadd", false),
    item("Zoom Out", "out", "CommandOrControl+_", false),
    item("Zoom Out", "out", "CommandOrControl+numsub", false),
  ];
}

/**
 * The application menu with the standard roles (so Cut/Copy/Paste, Undo, full screen and
 * window shortcuts work as users expect on each OS) plus CodeDen's own entries, including
 * zoom (remembered with the window, see `WindowZoom`).
 */
export function appMenuTemplate(
  platform: NodeJS.Platform,
  actions: MenuActions,
): MenuItemConstructorOptions[] {
  const mac = platform === "darwin";
  // No accelerators where the UI already binds the key (Mod+, and Alt+I): the UI handles them.
  const settings: MenuItemConstructorOptions = {
    label: mac ? "Settings..." : "Settings",
    click: actions.openSettings,
  };
  const updates: MenuItemConstructorOptions = {
    label: "Check for Updates...",
    click: actions.checkForUpdates,
  };
  const quit: MenuItemConstructorOptions = {
    label: mac ? "Quit CodeDen" : "Quit",
    accelerator: mac ? "Cmd+Q" : "Ctrl+Q",
    click: actions.quit,
  };
  const template: MenuItemConstructorOptions[] = [];
  if (mac) {
    template.push({
      label: "CodeDen",
      submenu: [
        { role: "about" },
        updates,
        { type: "separator" },
        settings,
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        quit,
      ],
    });
  }
  template.push({
    label: "File",
    submenu: [
      { label: "Inbox", click: actions.openInbox },
      ...(mac ? [] : [{ type: "separator" } as const, settings]),
      { type: "separator" },
      mac ? { role: "close" } : quit,
    ],
  });
  template.push({ role: "editMenu" });
  template.push({
    label: "View",
    submenu: [
      { role: "reload" },
      { role: "forceReload" },
      { type: "separator" },
      ...zoomItems(actions.zoom),
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  });
  template.push(serversMenu(actions.servers));
  template.push({ role: "windowMenu" });
  template.push({
    role: "help",
    submenu: [
      { label: "CodeDen Documentation", click: actions.openDocs },
      { label: "Show Logs", click: actions.openLogs },
      { label: "Export Diagnostics", click: actions.exportDiagnostics },
      { label: "Retry Loading CodeDen", click: actions.retryLoading },
      ...(mac ? [] : [{ type: "separator" } as const, updates]),
    ],
  });
  return template;
}
