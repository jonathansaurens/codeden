/**
 * CodeDen desktop app, main process entry (§17).
 *
 *   CodeDen [--home <dir>] [--port <n>] [--hidden] [--fake] [codeden://...]
 *
 * One instance per CodeDen home: a second launch focuses the first (and hands it a
 * `codeden://` link). The Chromium profile lives in `<home>/desktop`, so an isolated
 * `--home` is a fully separate app (tests rely on this).
 */
import { join, resolve } from "node:path";
import { DEEP_LINK_SCHEME } from "@codeden/contracts";
import { app } from "electron";
import { parseLaunchArgs } from "./args";
import { DesktopApp } from "./desktop-app";
import { redactToken } from "./security";
import { homeFiles } from "./server-plan";
import { INSECURE_ORIGIN_SWITCH, insecureOriginSwitch } from "./servers/insecure-origins";
import { readServerFile } from "./servers/store";

const args = parseLaunchArgs(process.argv.slice(1));
// A fork build isn't signed, so it can't install updates itself: no background checks. Update
// it with the fork's installer (scripts/fork/install-macos.sh), which fetches the latest release.
process.env.CODEDEN_UPDATE_CHECK ??= "0";
app.setName("CodeDen");
app.setPath("userData", homeFiles(args.home).desktop);
if (process.platform === "win32") app.setAppUserModelId("dev.codeden.fork");
// Saved servers on plain http over a private network or VPN get secure-context features
// (notifications, the microphone) in their windows. Chromium reads this before ready only.
const insecureOrigins = insecureOriginSwitch(
  readServerFile(join(homeFiles(args.home).desktop, "servers.json")).map((s) => s.url),
);
if (insecureOrigins) app.commandLine.appendSwitch(INSECURE_ORIGIN_SWITCH, insecureOrigins);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Register `codeden://` only for installed builds; a development run must not take it over.
  if (app.isPackaged) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
  else if (process.env.CODEDEN_REGISTER_PROTOCOL === "1" && process.argv[1]) {
    app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [resolve(process.argv[1])]);
  }

  const desktop = new DesktopApp(args);
  app.on("second-instance", (_event, argv) =>
    desktop.secondInstance(parseLaunchArgs(argv.slice(1))),
  );
  // macOS delivers links (also the one that launched the app) through `open-url`.
  app.on("open-url", (event, url) => {
    event.preventDefault();
    desktop.openLink(url);
  });
  // The window used last comes back, whichever server it shows.
  app.on("activate", () => desktop.showCurrent());
  app.on("before-quit", (event) => desktop.beforeQuit(event));
  // Closing the last window keeps CodeDen in the tray; Quit is explicit.
  app.on("window-all-closed", () => {});
  app
    .whenReady()
    .then(() => desktop.start())
    .catch((error: unknown) => {
      console.error(redactToken(String(error)));
      // Quitting during startup (the server stops while the window loads) is not a crash:
      // the quit already under way finishes the job.
      if (!desktop.isQuitting) desktop.startupFailed();
    });
}
