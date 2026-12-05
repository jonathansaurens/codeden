import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { LOCAL_SERVER_ID } from "@codeden/contracts";
import { z } from "zod";

/** "Open at Start" value that opens the server whose window was used last. */
export const LAST_USED = "last";

const Stored = z.object({
  startWith: z.string().min(1).max(64).catch(LAST_USED),
  lastUsed: z.string().min(1).max(64).catch(LOCAL_SERVER_ID),
});
type Stored = z.infer<typeof Stored>;

/**
 * Which server's window the app brings up (§17.1). The window you used last stays the one the
 * app comes back to (Dock icon, a second launch, the tray's Open), and "Open at Start" picks the
 * window at launch: the last used (the default), This Mac, or one server. Kept by the app in
 * `<home>/desktop/server-choice.json`, next to the server list; a server that is gone falls back
 * to This Mac.
 */
export class ServerChoice {
  private state: Stored;

  constructor(private readonly file: string) {
    this.state = read(file);
  }

  get startWith(): string {
    return this.state.startWith;
  }

  get lastUsed(): string {
    return this.state.lastUsed;
  }

  /** Set "Open at Start": `LAST_USED`, `LOCAL_SERVER_ID` or a server's id. */
  setStartWith(id: string): void {
    if (this.state.startWith === id) return;
    this.state = { ...this.state, startWith: id };
    this.write();
  }

  /** A server's window came to the front. */
  used(id: string): void {
    if (this.state.lastUsed === id) return;
    this.state = { ...this.state, lastUsed: id };
    this.write();
  }

  /** A server was removed: forget it in both choices. */
  forget(id: string): void {
    const next = {
      startWith: this.state.startWith === id ? LAST_USED : this.state.startWith,
      lastUsed: this.state.lastUsed === id ? LOCAL_SERVER_ID : this.state.lastUsed,
    };
    if (next.startWith === this.state.startWith && next.lastUsed === this.state.lastUsed) return;
    this.state = next;
    this.write();
  }

  /** The window to bring back: the last used, if that server still exists. */
  current(known: (id: string) => boolean): string {
    return existing(this.state.lastUsed, known);
  }

  /** The window to open at launch. */
  atStart(known: (id: string) => boolean): string {
    const id = this.state.startWith === LAST_USED ? this.state.lastUsed : this.state.startWith;
    return existing(id, known);
  }

  private write(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, `${JSON.stringify(this.state, null, 2)}\n`);
    } catch {
      // Only a preference: the app keeps working with it in memory.
    }
  }
}

function existing(id: string, known: (id: string) => boolean): string {
  return id === LOCAL_SERVER_ID || known(id) ? id : LOCAL_SERVER_ID;
}

function read(file: string): Stored {
  try {
    return Stored.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return { startWith: LAST_USED, lastUsed: LOCAL_SERVER_ID };
  }
}
