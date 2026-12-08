import type { AgentConfigFile } from "@codeden/contracts";
import {
  Brain,
  ChevronRight,
  CornerDownRight,
  FilePlus2,
  FileText,
  Folder,
  FolderGit2,
  Globe,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { ConfigFileEditor } from "@/components/agents/config-file-editor";
import { useAgentConfigFiles } from "@/components/agents/config-files-view";
import { EmptyState } from "@/components/common/bits";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useViewport } from "@/lib/viewport";
import {
  buildMemoryTree,
  type MemoryNode,
  type MemorySection,
  memoryKey,
  treeFiles,
} from "./memory-tree";

const PROVIDER_LABEL: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const SHARED_HINT =
  "AGENTS.md is the instructions file coding agents share. Claude Code reads it where no CLAUDE.md applies, or through an @AGENTS.md import.";
const VIA_HINT = {
  import: "Imported with @: loaded together with the file that imports it",
  link: "Linked: agents read it when they follow the link",
};

/** A file's path as people know it: `~/…` under the home folder. */
const displayPath = (f: AgentConfigFile) => (f.root === "home" ? `~/${f.path}` : f.path);

/**
 * The Memory page's body (§12.4): every memory file that applies to the project, from the
 * global files in the home folder down to the project's subfolders and Claude's auto memory,
 * with the files each one imports or links to nested under it. Picking a file opens it in the
 * editor; on phones (§13) the tree and the open file take turns at full width.
 */
export function MemoryView({
  projectId,
  projectName,
  selected,
  onSelect,
}: {
  projectId: string | null;
  projectName?: string;
  /** `memoryKey` of the open file (from the URL), or none for the default. */
  selected?: string;
  onSelect: (key: string) => void;
}) {
  const files = useAgentConfigFiles(projectId);
  const sections = useMemo(() => buildMemoryTree(files.data?.files ?? []), [files.data]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const { phone } = useViewport();
  const [fileOpen, setFileOpen] = useState(false);
  const all = treeFiles(sections);
  const project = sections.find((s) => s.id === "project");
  const current =
    all.find((f) => memoryKey(f) === selected) ??
    (project ? treeFiles([project]).find((f) => f.exists) : undefined) ??
    all.find((f) => f.exists) ??
    all[0] ??
    null;
  const open = (f: AgentConfigFile) => {
    onSelect(memoryKey(f));
    setFileOpen(true);
  };
  const showList = !phone || !fileOpen || !current;
  const showFile = !phone || !showList;
  const ctx: TreeContext = {
    activeKey: current ? memoryKey(current) : null,
    collapsed,
    toggle,
    open,
  };

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden rounded-xl border border-border bg-card">
      <aside
        hidden={!showList}
        aria-label="Memory files"
        className={cn(
          "flex min-h-0 flex-col",
          phone ? "min-w-0 flex-1" : "w-80 shrink-0 border-r border-border",
        )}
      >
        <div className="min-h-0 flex-1 overflow-y-auto p-2 scroll-thin" data-testid="memory-tree">
          {files.isLoading && (
            <div className="space-y-2 p-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-8" />
              ))}
            </div>
          )}
          {files.error && (
            <p className="p-2 text-xs text-status-failed">{(files.error as Error).message}</p>
          )}
          {sections.map((s) => (
            <SectionBlock
              key={s.id}
              section={s}
              ctx={ctx}
              projectName={projectName}
              autoMemoryDir={files.data?.autoMemoryDir ?? null}
            />
          ))}
          {files.data && sections.length === 0 && (
            <p className="p-3 text-xs text-muted-foreground">No memory files found.</p>
          )}
        </div>
      </aside>
      {current ? (
        <ConfigFileEditor
          key={memoryKey(current)}
          file={current}
          onChanged={() => void files.refetch()}
          hidden={!showFile}
          onBack={phone ? () => setFileOpen(false) : undefined}
        />
      ) : (
        <div hidden={!showFile} className="flex flex-1 items-center justify-center">
          <EmptyState icon={<FileText />} title="Nothing selected">
            No memory files found.
          </EmptyState>
        </div>
      )}
    </div>
  );
}

interface TreeContext {
  activeKey: string | null;
  collapsed: ReadonlySet<string>;
  toggle: (id: string) => void;
  open: (file: AgentConfigFile) => void;
}

const SECTION_META: Record<
  MemorySection["id"],
  { icon: ReactNode; title: (project?: string) => string; hint: string }
> = {
  global: {
    icon: <Globe />,
    title: () => "Global",
    hint: "Your home folder: every project",
  },
  project: {
    icon: <FolderGit2 />,
    title: (project) => project ?? "Project",
    hint: "This project's checkout",
  },
  auto: {
    icon: <Brain />,
    title: () => "Auto memory",
    hint: "Notes Claude Code keeps for this repository",
  },
};

function SectionBlock({
  section,
  ctx,
  projectName,
  autoMemoryDir,
}: {
  section: MemorySection;
  ctx: TreeContext;
  projectName?: string;
  autoMemoryDir: string | null;
}) {
  const meta = SECTION_META[section.id];
  const id = `section:${section.id}`;
  const open = !ctx.collapsed.has(id);
  return (
    <section className="mb-3" data-memory-section={section.id}>
      <button
        type="button"
        onClick={() => ctx.toggle(id)}
        aria-expanded={open}
        title={section.id === "auto" && autoMemoryDir ? autoMemoryDir : undefined}
        className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent/60"
      >
        <ChevronRight
          className={cn(
            "mt-0.5 size-3 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <span className="mt-px shrink-0 text-muted-foreground [&_svg]:size-3.5">{meta.icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium">{meta.title(projectName)}</span>
          <span className="block truncate text-3xs text-muted-foreground">{meta.hint}</span>
        </span>
      </button>
      {open && (
        <div className="mt-0.5 ml-3.5 border-l border-border/70 pl-1">
          {section.nodes.map((n) => (
            <TreeNode key={n.id} node={n} ctx={ctx} />
          ))}
          {section.folders.map((g) => (
            <div key={g.path} className="mt-1">
              <div
                className="flex items-center gap-1.5 px-2 py-1 text-3xs text-muted-foreground"
                title={section.id === "global" ? `~/${g.path}/` : `${g.path}/`}
              >
                <Folder className="size-3 shrink-0" />
                <span className="truncate font-mono">
                  {section.id === "global" ? "~/" : ""}
                  {g.path}/
                </span>
              </div>
              <div className="ml-2.5 border-l border-border/70 pl-1">
                {g.nodes.map((n) => (
                  <TreeNode key={n.id} node={n} ctx={ctx} inFolder />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TreeNode({
  node,
  ctx,
  inFolder,
}: {
  node: MemoryNode;
  ctx: TreeContext;
  /** Under a folder heading, which already says where the file lives. */
  inFolder?: boolean;
}) {
  const hasChildren = node.children.length > 0;
  const open = hasChildren && !ctx.collapsed.has(node.id);
  return (
    <div>
      <MemoryRow
        node={node}
        ctx={ctx}
        expanded={hasChildren ? open : undefined}
        inFolder={inFolder}
      />
      {open && (
        <div className="ml-3 border-l border-border/70 pl-1">
          {node.children.map((c) => (
            <TreeNode key={c.id} node={c} ctx={ctx} />
          ))}
        </div>
      )}
    </div>
  );
}

function MemoryRow({
  node,
  ctx,
  expanded,
  inFolder,
}: {
  node: MemoryNode;
  ctx: TreeContext;
  /** Undefined when the row has no children to show or hide. */
  expanded?: boolean;
  inFolder?: boolean;
}) {
  const f = node.file;
  const path = displayPath(f);
  const folder = path.slice(0, Math.max(0, path.lastIndexOf("/") + 1));
  // Where the file lives, unless the project root or a folder heading already says so.
  const hint = node.via || (!inFolder && (f.root === "home" || f.path.includes("/"))) ? folder : "";
  const active = ctx.activeKey === memoryKey(f);
  return (
    <div
      className={cn(
        "group/row flex items-start rounded-md hover:bg-accent/60",
        active && "bg-accent",
      )}
    >
      {expanded === undefined ? (
        <span className="w-5 shrink-0" />
      ) : (
        <button
          type="button"
          onClick={() => ctx.toggle(node.id)}
          aria-label={`${expanded ? "Hide" : "Show"} what ${f.name} references`}
          aria-expanded={expanded}
          className="flex h-7 w-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
        >
          <ChevronRight className={cn("size-3 transition-transform", expanded && "rotate-90")} />
        </button>
      )}
      <button
        type="button"
        onClick={() => ctx.open(f)}
        data-config-root={f.root}
        data-config-path={f.path}
        aria-current={active ? "true" : undefined}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-md py-1.5 pr-2 text-left"
      >
        <RowIcon node={node} />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-[13px]", !f.exists && "text-muted-foreground")}>
            {f.name}
          </span>
          {(hint || !f.exists || node.alias) && (
            <span className="block truncate text-3xs text-muted-foreground">
              {node.alias ? `${path} · listed above` : hint || "not created yet"}
              {hint && !f.exists && !node.alias ? " · not created yet" : ""}
            </span>
          )}
        </span>
        <RowChips node={node} />
      </button>
    </div>
  );
}

function RowIcon({ node }: { node: MemoryNode }) {
  const cls = "mt-0.5 size-3.5 shrink-0";
  if (node.alias) return <CornerDownRight className={cn(cls, "text-muted-foreground/70")} />;
  if (!node.file.exists) return <FilePlus2 className={cn(cls, "text-muted-foreground/60")} />;
  return <FileText className={cn(cls, "text-muted-foreground")} />;
}

/** Who reads the file (top-level files) or how its parent points at it (references). */
function RowChips({ node }: { node: MemoryNode }) {
  const f = node.file;
  const chips: { label: string; title?: string; tone?: string }[] = [];
  if (node.via) {
    chips.push({ label: node.via === "import" ? "imported" : "linked", title: VIA_HINT[node.via] });
  } else if (f.shared) {
    chips.push({ label: "All agents", title: SHARED_HINT, tone: "text-primary" });
  } else if (f.kind !== "auto_memory" && PROVIDER_LABEL[f.provider]) {
    chips.push({ label: PROVIDER_LABEL[f.provider] ?? f.provider });
  }
  if (f.scope === "local" && f.kind !== "auto_memory" && !node.via) {
    chips.push({ label: "personal", title: "Personal: not shared through the repository" });
  }
  if (f.onDemand) {
    chips.push({
      label: "on demand",
      title: "Read when the agent works with files in this folder",
    });
  }
  if (chips.length === 0) return null;
  return (
    <span className="mt-0.5 flex shrink-0 flex-col items-end gap-0.5 text-3xs">
      {chips.map((c) => (
        <span key={c.label} title={c.title} className={c.tone ?? "text-muted-foreground"}>
          {c.label}
        </span>
      ))}
    </span>
  );
}
