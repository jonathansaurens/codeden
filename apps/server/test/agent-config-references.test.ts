import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  hasClaudeMd,
  listClaudeProject,
  listCodexProject,
  loadedClaude,
} from "../src/services/agent-config/catalog";
import { ancestors } from "../src/services/agent-config/paths";
import { parseReferences, withReferences } from "../src/services/agent-config/references";

function put(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe("memory file references", () => {
  it("finds @imports and Markdown links to .md files, outside code", () => {
    const text = [
      "@AGENTS.md",
      "See @docs/guide.md, and the [design](docs/DESIGN.md#locked) doc.",
      "- @~/.claude/my-notes.md",
      "Mail me@example.md is not an import; `@docs/skip.md` neither.",
      "[web](https://example.com/x.md) [anchor](#top) [code](src/index.ts)",
      "[ref]: <docs/ref%20file.md>",
      "```",
      "@docs/in-a-fence.md",
      "```",
      "@package.json is not Markdown.",
    ].join("\n");
    expect(parseReferences(text)).toEqual([
      { via: "import", target: "AGENTS.md" },
      { via: "link", target: "docs/DESIGN.md" },
      { via: "import", target: "docs/guide.md" },
      { via: "import", target: "~/.claude/my-notes.md" },
      { via: "link", target: "docs/ref file.md" },
    ]);
  });

  describe("on disk", () => {
    let base: string;
    let home: string;
    let repo: string;
    let project: { id: string; path: string; autoMemoryDir: string };

    beforeAll(() => {
      base = mkdtempSync(join(tmpdir(), "codeden-refs-"));
      home = join(base, "home");
      repo = join(base, "repo");
      project = {
        id: "p1",
        path: repo,
        autoMemoryDir: join(home, ".claude", "projects", "x", "memory"),
      };
      put(join(repo, "CLAUDE.md"), "@AGENTS.md\n\nClaude notes.\n");
      put(join(repo, "AGENTS.md"), "Read [the design](docs/DESIGN.md).\n@~/.claude/mine.md\n");
      put(join(repo, "docs", "DESIGN.md"), "Back to [agents](../AGENTS.md); [gone](missing.md).\n");
      put(join(home, ".claude", "mine.md"), "@a.md\n");
      put(join(home, ".claude", "a.md"), "@b.md\n");
      put(join(home, ".claude", "b.md"), "@c.md\n");
      put(join(home, ".claude", "c.md"), "@d.md\n");
      put(join(home, ".claude", "d.md"), "end\n");
      put(join(project.autoMemoryDir, "MEMORY.md"), "- [Testing](testing.md)\n");
      put(join(project.autoMemoryDir, "testing.md"), "Run vitest.\n");
      put(join(base, "outside.md"), "not listed\n");
    });

    afterAll(() => rmSync(base, { recursive: true, force: true }));

    const listed = () =>
      withReferences([...listClaudeProject(project), ...listCodexProject(project)], {
        home,
        project,
      });

    it("lists referenced files under the file that points at them", () => {
      const files = listed();
      const byPath = (root: string, path: string) =>
        files.find((f) => f.root === root && f.path === path);
      expect(byPath("project", "CLAUDE.md")?.references).toEqual([
        { root: "project", projectId: "p1", path: "AGENTS.md", via: "import" },
      ]);
      const agents = byPath("project", "AGENTS.md");
      expect(agents?.shared).toBe(true);
      expect(agents?.references).toEqual([
        { root: "project", projectId: "p1", path: "docs/DESIGN.md", via: "link" },
        { root: "home", projectId: "p1", path: ".claude/mine.md", via: "import" },
      ]);
      // A missing target is listed (so a broken link shows); a cycle back is a reference only.
      expect(byPath("project", "docs/missing.md")).toMatchObject({
        kind: "reference",
        exists: false,
      });
      expect(byPath("project", "docs/DESIGN.md")?.references?.map((r) => r.path)).toEqual([
        "AGENTS.md",
        "docs/missing.md",
      ]);
      // Auto memory: the index links its topic file, which is listed already.
      expect(byPath("auto_memory", "MEMORY.md")?.references?.map((r) => r.path)).toEqual([
        "testing.md",
      ]);
      expect(files.filter((f) => f.path === "testing.md")).toHaveLength(1);
      // Four hops from AGENTS.md: mine (1), a (2), b (3), c (4); d is past the limit.
      const home4 = files.filter((f) => f.root === "home").map((f) => f.path);
      expect(home4).toEqual([".claude/mine.md", ".claude/a.md", ".claude/b.md", ".claude/c.md"]);
      expect(files.some((f) => f.absolutePath.endsWith("outside.md"))).toBe(false);
    });

    const ours = (cwd: string, p: typeof project) =>
      loadedClaude(home, cwd, null, p).memory.filter((f) => f.absolutePath.startsWith(base));

    // Real ancestors of the temp folder (the real `~/.claude/CLAUDE.md` when it sits under the
    // real home) would keep Claude from reading AGENTS.md there.
    it.skipIf(hasClaudeMd(ancestors(tmpdir()), "/no-home"))(
      "loads AGENTS.md for Claude where no CLAUDE.md applies, with its imports",
      () => {
        const sub = join(base, "agents-only");
        put(join(sub, "AGENTS.md"), "@notes.md\n[linked](linked.md)\n");
        put(join(sub, "notes.md"), "imported\n");
        put(join(sub, "linked.md"), "only linked\n");
        const subProject = { id: "p2", path: sub, autoMemoryDir: join(home, "none") };
        expect(ours(sub, subProject).map((f) => [f.path, f.kind])).toEqual([
          ["AGENTS.md", "memory"],
          ["notes.md", "reference"],
        ]);
      },
    );

    it("loads CLAUDE.md and what it imports, not AGENTS.md beside it", () => {
      put(join(home, ".claude", "CLAUDE.md"), "user memory\n");
      expect(hasClaudeMd([join(base, "agents-only")], home)).toBe(false);
      expect(hasClaudeMd([home], home)).toBe(false);
      expect(hasClaudeMd([repo], home)).toBe(true);
      // CLAUDE.md imports AGENTS.md, so AGENTS.md (and its imports) load through it.
      // Four hops from CLAUDE.md: AGENTS.md (1), mine (2), a (3), b (4).
      expect(ours(repo, project).map((f) => f.path)).toEqual([
        ".claude/CLAUDE.md",
        "CLAUDE.md",
        "MEMORY.md",
        "AGENTS.md",
        ".claude/mine.md",
        ".claude/a.md",
        ".claude/b.md",
      ]);
    });
  });
});
