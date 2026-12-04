import type { AgentConfigFile, AgentConfigReference } from "@codeden/contracts";

/**
 * The Memory page's hierarchy (§12.4): memory files placed by where they live (global, the
 * project, its subfolders, Claude's auto memory) rather than by provider, each with the
 * Markdown files it imports or links to nested under it.
 */

const MEMORY_KINDS = new Set<AgentConfigFile["kind"]>([
  "memory",
  "rule",
  "auto_memory",
  "reference",
]);

/** A file's identity across the list (same as the Agents page's `fileKey`). */
export const memoryKey = (f: Pick<AgentConfigFile, "root" | "projectId" | "path">) =>
  `${f.root}:${f.projectId ?? ""}:${f.path}`;

export interface MemoryNode {
  file: AgentConfigFile;
  /** Unique per position in the tree (a file can show in more than one place). */
  id: string;
  /** How the parent points at it; none for a top-level file. */
  via?: AgentConfigReference["via"];
  children: MemoryNode[];
  /** Listed with its own references elsewhere in the tree; here it only points there. */
  alias?: boolean;
}

/** Files under one folder heading (`.claude/rules/`, a subfolder with its own AGENTS.md). */
export interface MemoryFolder {
  path: string;
  nodes: MemoryNode[];
}

export interface MemorySection {
  id: "global" | "project" | "auto";
  nodes: MemoryNode[];
  folders: MemoryFolder[];
}

const sectionOf = (f: AgentConfigFile): MemorySection["id"] =>
  f.root === "home" ? "global" : f.root === "project" ? "project" : "auto";

/** Root files first: AGENTS.md (every agent's), then Claude's, then the rest by path. */
const ROOT_ORDER = [
  "memory.md",
  "agents.md",
  "agents.override.md",
  "claude.md",
  ".claude/claude.md",
  "claude.local.md",
  ".codex/agents.md",
  ".codex/agents.override.md",
];
const SECTION_ORDER: Record<MemorySection["id"], number> = { global: 0, project: 1, auto: 2 };

function rank(f: AgentConfigFile): number {
  const i = ROOT_ORDER.indexOf(f.path.toLowerCase());
  return i === -1 ? ROOT_ORDER.length : i;
}

/** Display order: section, then root files, then by path (references expand in this order). */
const byRank = (a: AgentConfigFile, b: AgentConfigFile) =>
  SECTION_ORDER[sectionOf(a)] - SECTION_ORDER[sectionOf(b)] ||
  rank(a) - rank(b) ||
  a.path.localeCompare(b.path);

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** The folder heading a top-level file sits under, or "" for the section itself. */
function folderOf(f: AgentConfigFile): string {
  if (f.kind === "rule") return dirOf(f.path);
  if (f.root !== "project") return "";
  if (/^\.claude\/CLAUDE\.md$/i.test(f.path)) return "";
  return dirOf(f.path);
}

/**
 * Build the hierarchy from the agent-config file list. A memory file (CLAUDE.md, AGENTS.md)
 * always shows at the top of its section; rules, auto-memory topics and referenced files show
 * under the file that references them, and at the top only when nothing references them.
 * Each file's references are expanded once: in another place the file is an alias.
 */
export function buildMemoryTree(files: AgentConfigFile[]): MemorySection[] {
  const memory = files.filter((f) => MEMORY_KINDS.has(f.kind));
  const byKey = new Map(files.map((f) => [memoryKey(f), f]));
  const referenced = new Set(
    memory.flatMap((f) => (f.references ?? []).map(memoryKey)).filter((k) => byKey.has(k)),
  );
  const isTop = (f: AgentConfigFile) =>
    f.kind === "memory" || (f.kind !== "reference" && !referenced.has(memoryKey(f)));
  const top = memory.filter(isTop).sort(byRank);
  const topKeys = new Set(top.map(memoryKey));
  const expanded = new Set<string>();

  const node = (file: AgentConfigFile, id: string, via?: MemoryNode["via"]): MemoryNode => {
    const key = memoryKey(file);
    if (via && (topKeys.has(key) || expanded.has(key))) {
      return { file, id, via, children: [], alias: true };
    }
    expanded.add(key);
    const children = (file.references ?? []).flatMap((ref) => {
      const target = byKey.get(memoryKey(ref));
      return target ? [node(target, `${id}>${memoryKey(target)}`, ref.via)] : [];
    });
    return { file, id, ...(via ? { via } : {}), children };
  };

  const sections = new Map<MemorySection["id"], MemorySection>(
    (["global", "project", "auto"] as const).map((id) => [id, { id, nodes: [], folders: [] }]),
  );
  const place = (file: AgentConfigFile) => {
    const section = sections.get(sectionOf(file));
    if (!section) return;
    const n = node(file, memoryKey(file));
    const folder = folderOf(file);
    if (!folder) {
      section.nodes.push(n);
      return;
    }
    let group = section.folders.find((g) => g.path === folder);
    if (!group) {
      group = { path: folder, nodes: [] };
      section.folders.push(group);
    }
    group.nodes.push(n);
  };
  for (const f of top) place(f);
  // Files only reachable from each other (a cycle nothing else points into) still show.
  for (const f of memory.sort(byRank)) {
    if (!expanded.has(memoryKey(f)) && f.kind !== "reference") place(f);
  }
  for (const s of sections.values()) {
    s.folders.sort(
      (a, b) => folderRank(a.path) - folderRank(b.path) || a.path.localeCompare(b.path),
    );
  }
  return [...sections.values()].filter((s) => s.nodes.length > 0 || s.folders.length > 0);
}

/** Rules folders before subfolders. */
const folderRank = (path: string) => (/^\.claude\/rules/i.test(path) ? 0 : 1);

/** Every file key in the tree, in display order (for picking a default). */
export function treeFiles(sections: MemorySection[]): AgentConfigFile[] {
  const out: AgentConfigFile[] = [];
  const walk = (nodes: MemoryNode[]) => {
    for (const n of nodes) {
      out.push(n.file);
      walk(n.children);
    }
  };
  for (const s of sections) {
    walk(s.nodes);
    for (const g of s.folders) walk(g.nodes);
  }
  return out;
}
