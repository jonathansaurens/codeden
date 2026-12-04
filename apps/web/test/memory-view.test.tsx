import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { buildMemoryTree, type MemoryNode, memoryKey } from "@/components/memory/memory-tree";
import { MemoryView } from "@/components/memory/memory-view";
import { createMockClient } from "@/lib/api/mock";
import { configFiles } from "@/lib/api/mock/fixtures/config";
import { renderWithClient } from "./utils";

const names = (nodes: MemoryNode[]) => nodes.map((n) => n.file.path);

describe("buildMemoryTree", () => {
  it("places files by where they live and nests what each one references", () => {
    const [global, project] = buildMemoryTree(configFiles);
    expect(global?.id).toBe("global");
    expect(names(global?.nodes ?? [])).toEqual([".claude/CLAUDE.md", ".codex/AGENTS.md"]);

    expect(project?.id).toBe("project");
    // AGENTS.md first (every agent reads it), then Claude's files; skills stay off this page.
    expect(names(project?.nodes ?? [])).toEqual(["AGENTS.md", "CLAUDE.md", "CLAUDE.local.md"]);
    const claude = project?.nodes.find((n) => n.file.path === "CLAUDE.md");
    expect(claude?.children.map((c) => [c.file.path, c.via, c.alias ?? false])).toEqual([
      // AGENTS.md has its own place at the top, so here it only points there.
      ["AGENTS.md", "import", true],
      ["docs/architecture.md", "link", false],
    ]);
    expect(project?.folders.map((g) => [g.path, names(g.nodes)])).toEqual([
      [".claude/rules", [".claude/rules/testing.md", ".claude/rules/ui.md"]],
      ["src/checkout", ["src/checkout/AGENTS.md"]],
    ]);
  });

  it("keeps files that only reference each other, and shows each subtree once", () => {
    const base = configFiles[0];
    if (!base) throw new Error("fixture");
    const topic = (path: string, to: string) => ({
      ...base,
      root: "auto_memory" as const,
      projectId: "p",
      kind: "auto_memory" as const,
      path,
      name: path,
      references: [
        { root: "auto_memory" as const, projectId: "p", path: to, via: "link" as const },
      ],
    });
    const [auto] = buildMemoryTree([topic("a.md", "b.md"), topic("b.md", "a.md")]);
    expect(auto?.id).toBe("auto");
    // Nothing outside the cycle points in: the first shows at the top, the second under it.
    expect(names(auto?.nodes ?? [])).toEqual(["a.md"]);
    const a = auto?.nodes[0];
    expect(a?.children.map((c) => c.file.path)).toEqual(["b.md"]);
    expect(a?.children[0]?.children.map((c) => [c.file.path, c.alias])).toEqual([["a.md", true]]);
  });
});

function Harness({ projectId }: { projectId: string | null }) {
  const [selected, setSelected] = useState<string | undefined>();
  return <MemoryView projectId={projectId} selected={selected} onSelect={setSelected} />;
}

describe("MemoryView", () => {
  it("shows global and project files, who reads them, and opens a linked file", async () => {
    renderWithClient(<Harness projectId="p-storefront" />, createMockClient());
    const tree = await screen.findByTestId("memory-tree");
    await waitFor(() => expect(tree.querySelector('[data-memory-section="project"]')).toBeTruthy());
    const project = tree.querySelector('[data-memory-section="project"]') as HTMLElement;
    const global = tree.querySelector('[data-memory-section="global"]') as HTMLElement;
    expect(within(global).getByText("Global")).toBeTruthy();

    const agents = project.querySelector(
      '[data-config-root="project"][data-config-path="AGENTS.md"]',
    ) as HTMLElement;
    expect(within(agents).getByText("All agents")).toBeTruthy();
    expect(within(project).getByText("imported")).toBeTruthy();
    const linked = project.querySelector(
      '[data-config-path="docs/architecture.md"]',
    ) as HTMLElement;
    expect(within(linked).getByText("linked")).toBeTruthy();

    // The project's first file opens by default; a linked file opens on click.
    const editor = screen.getByTestId("config-file-editor");
    expect(editor.textContent).toContain("C:\\Code\\storefront\\AGENTS.md");
    fireEvent.click(linked);
    await waitFor(() =>
      expect(screen.getByTestId("config-file-editor").textContent).toContain(
        "C:\\Code\\storefront\\docs\\architecture.md",
      ),
    );
    expect(linked.getAttribute("aria-current")).toBe("true");

    // Collapsing CLAUDE.md hides what it references.
    fireEvent.click(screen.getByRole("button", { name: "Hide what CLAUDE.md references" }));
    expect(project.querySelector('[data-config-path="docs/architecture.md"]')).toBeNull();
  });

  it("shows only the global files without a project", async () => {
    renderWithClient(<Harness projectId={null} />, createMockClient());
    const tree = await screen.findByTestId("memory-tree");
    await waitFor(() => expect(tree.querySelector('[data-memory-section="global"]')).toBeTruthy());
    expect(tree.querySelector('[data-memory-section="project"]')).toBeNull();
    expect(memoryKey({ root: "home", path: ".claude/CLAUDE.md" })).toBe("home::.claude/CLAUDE.md");
  });
});
