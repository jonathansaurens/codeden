import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { _electron, type ElectronApplication, expect, test } from "@playwright/test";
import { sweepProcesses } from "../../web/e2e/support/process-sweep";
import { appLaunch } from "./support";

/**
 * Which server's window the app brings up (§17.1): the window used last comes back when the app
 * is activated (Dock icon), and "Open at Start" picks the window at launch. A stand-in "remote
 * server" answers on this machine's private-network address, which is what the app accepts over
 * plain http.
 */
type Windows = Array<{ id: string; visible: boolean }>;
type Hooks = {
  serverWindows(): Windows;
  serverChoice(): { startWith: string; lastUsed: string };
  focusServer(id: string): void;
};
const hook = <K extends "serverWindows" | "serverChoice">(app: ElectronApplication, name: K) =>
  app.evaluate(
    (_e, n) => (globalThis as unknown as { __codedenDesktopTest: Hooks }).__codedenDesktopTest[n](),
    name,
  ) as Promise<ReturnType<Hooks[K]>>;

const REMOTE = "a1b2c3d4e5f6";
const privateIp = Object.values(networkInterfaces())
  .flat()
  .find((a) => a && a.family === "IPv4" && /^(10|192\.168)\./.test(a.address))?.address;

let base: string;
let home: string;
let remote: Server;
let app: ElectronApplication | undefined;

test.skip(!privateIp, "needs a private-network IPv4 address for the stand-in server");

test.beforeAll(async () => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "codeden-e2e-choice-")));
  home = join(base, "home");
  remote = createServer((req, res) => {
    if (req.url === "/api/health") {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ ok: true, version: "0.0.0" }));
      return;
    }
    res.setHeader("content-type", "text/html");
    res.end("<!doctype html><title>Remote</title><h1>Remote CodeDen</h1>");
  });
  await new Promise<void>((r) => remote.listen(0, privateIp, r));
  const port = (remote.address() as AddressInfo).port;
  mkdirSync(join(home, "desktop"), { recursive: true });
  writeFileSync(
    join(home, "desktop", "servers.json"),
    JSON.stringify({
      servers: [{ id: REMOTE, name: "Remote", url: `http://${privateIp}:${port}` }],
    }),
  );
  writeFileSync(
    join(home, "desktop", "server-choice.json"),
    JSON.stringify({ startWith: "last", lastUsed: REMOTE }),
  );
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  remote?.close();
  await sweepProcesses(home, 15_000);
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
});

const env = {
  ...process.env,
  CODEDEN_HOME: "",
  CODEDEN_DESKTOP_TEST: "1",
  CODEDEN_UPDATE_CHECK: "0",
  CODEDEN_GITHUB_SYNC: "0",
  CODEDEN_BUILTIN_PROVIDERS: "0",
};
const launch = () =>
  _electron.launch({ ...appLaunch(["--home", home, "--port", "0", "--fake"]), env });
/** The servers whose window shows; none until the app has set up its test hooks. */
const visible = async (a: ElectronApplication) =>
  (await hook(a, "serverWindows").catch((): Windows => []))
    .filter((w) => w.visible)
    .map((w) => w.id);

/** Click a Servers menu item, as the user would. */
const clickServers = (a: ElectronApplication, path: string[]) =>
  a.evaluate(({ Menu }, labels) => {
    let items = Menu.getApplicationMenu()?.items ?? [];
    let item: Electron.MenuItem | undefined;
    for (const label of ["Servers", ...labels]) {
      item = items.find((i) => i.label === label);
      items = item?.submenu?.items ?? [];
    }
    if (!item) throw new Error(`no menu item ${labels.join(" > ")}`);
    item.click();
  }, path);

/** The system brings a server's window to the front. */
const focus = (a: ElectronApplication, id: string) =>
  a.evaluate(
    (_e, server) =>
      (globalThis as unknown as { __codedenDesktopTest: Hooks }).__codedenDesktopTest.focusServer(
        server,
      ),
    id,
  );

/** Hide every window (Cmd+W on each), then activate the app as a Dock click does. */
const hideAllAndActivate = async (a: ElectronApplication) => {
  await a.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) w.hide();
  });
  await expect.poll(() => visible(a)).toEqual([]);
  await a.evaluate(({ app: electronApp }) => electronApp.emit("activate"));
};

test("the window used last comes back, and Open at Start picks the first one", async () => {
  app = await launch();

  await test.step("opens the last used server at start, not This Mac", async () => {
    await expect
      .poll(() => visible(app as ElectronApplication), { timeout: 60_000 })
      .toEqual([REMOTE]);
  });

  await test.step("brings back This Mac after it was used", async () => {
    const a = app as ElectronApplication;
    await clickServers(a, ["This Mac"]);
    await focus(a, "local");
    await expect.poll(() => hook(a, "serverChoice")).toMatchObject({ lastUsed: "local" });
    await hideAllAndActivate(a);
    await expect.poll(() => visible(a)).toEqual(["local"]);
  });

  await test.step("brings back the remote server after it was used", async () => {
    const a = app as ElectronApplication;
    await clickServers(a, ["Remote"]);
    await focus(a, REMOTE);
    await expect.poll(() => hook(a, "serverChoice")).toMatchObject({ lastUsed: REMOTE });
    await hideAllAndActivate(a);
    await expect.poll(() => visible(a)).toEqual([REMOTE]);
  });

  await test.step("saves Open at Start from the Servers menu", async () => {
    const a = app as ElectronApplication;
    await clickServers(a, ["Open at Start", "This Mac"]);
    const saved = JSON.parse(readFileSync(join(home, "desktop", "server-choice.json"), "utf8"));
    expect(saved).toEqual({ startWith: "local", lastUsed: REMOTE });
    await a.close();
    app = undefined;
  });

  await test.step("opens This Mac at the next start, as chosen", async () => {
    app = await launch();
    await expect
      .poll(() => visible(app as ElectronApplication), { timeout: 60_000 })
      .toEqual(["local"]);
  });
});
