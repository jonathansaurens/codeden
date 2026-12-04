import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LAST_USED, ServerChoice } from "../src/main/servers/choice";

const REMOTE = "a1b2c3d4e5f6";
const file = () => join(mkdtempSync(join(tmpdir(), "cd-choice-")), "desktop", "server-choice.json");
const known = (id: string) => id === REMOTE;

describe("ServerChoice", () => {
  it("starts on This Mac and opens the last used window at start", () => {
    const choice = new ServerChoice(file());
    expect(choice.startWith).toBe(LAST_USED);
    expect(choice.atStart(known)).toBe("local");
    expect(choice.current(known)).toBe("local");
    choice.used(REMOTE);
    expect(choice.current(known)).toBe(REMOTE);
    expect(choice.atStart(known)).toBe(REMOTE);
  });

  it("keeps both choices across restarts", () => {
    const f = file();
    const first = new ServerChoice(f);
    first.used(REMOTE);
    first.setStartWith("local");
    const again = new ServerChoice(f);
    expect(again.current(known)).toBe(REMOTE);
    expect(again.atStart(known)).toBe("local");
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ startWith: "local", lastUsed: REMOTE });
  });

  it("opens a chosen server at start, whatever was used last", () => {
    const choice = new ServerChoice(file());
    choice.setStartWith(REMOTE);
    choice.used("local");
    expect(choice.atStart(known)).toBe(REMOTE);
    expect(choice.current(known)).toBe("local");
  });

  it("falls back to This Mac for a server that is gone, and forgets a removed one", () => {
    const choice = new ServerChoice(file());
    choice.used(REMOTE);
    choice.setStartWith(REMOTE);
    expect(choice.atStart(() => false)).toBe("local");
    expect(choice.current(() => false)).toBe("local");
    choice.forget(REMOTE);
    expect(choice.startWith).toBe(LAST_USED);
    expect(choice.lastUsed).toBe("local");
  });

  it("reads a damaged file as the defaults", () => {
    const f = file();
    new ServerChoice(f).used(REMOTE);
    writeFileSync(f, "{not json");
    const choice = new ServerChoice(f);
    expect(choice.startWith).toBe(LAST_USED);
    expect(choice.lastUsed).toBe("local");
  });
});
