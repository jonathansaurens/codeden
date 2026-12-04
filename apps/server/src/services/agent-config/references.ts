import { closeSync, openSync, readSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { AgentConfigFile, AgentConfigReference, AgentConfigScope } from "@codeden/contracts";
import { isInside } from "../files/path-guard";
import { type ConfigRoot, fileEntry } from "./discovery";

/**
 * Markdown files that memory files point at (§12.4): `@path` imports, which Claude Code loads
 * with the file, and Markdown links to local files, which an agent reads when it follows them.
 * The Memory page shows them under the file that references them.
 */

/** How many hops references are followed from a memory file: Claude Code's import limit. */
export const MAX_REFERENCE_DEPTH = 4;
/** At most this many referenced files are listed per request, however many there are. */
const MAX_REFERENCED_FILES = 200;
/** Only the start of a file is scanned for references. */
const MAX_SCAN_BYTES = 256 * 1024;

/** Kinds whose files are scanned for references. */
const SCANNED = new Set<AgentConfigFile["kind"]>(["memory", "rule", "auto_memory", "reference"]);

export interface ParsedReference {
  via: AgentConfigReference["via"];
  /** The path as written. */
  target: string;
}

export interface ReferenceRoots {
  home: string;
  project: { id: string; path: string; autoMemoryDir: string } | null;
}

const MARKDOWN = /\.(md|markdown)$/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const fold = process.platform === "linux" ? (s: string) => s : (s: string) => s.toLowerCase();

/** Leave out fenced code blocks and code spans: a path in backticks is not a reference. */
function proseLines(text: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) fence = null;
      continue;
    }
    if (marker) {
      fence = marker;
      continue;
    }
    out.push(line.replace(/(`+)[^`]*?\1/g, " "));
  }
  return out;
}

/** A link destination without its anchor or query, decoded; null for URLs and anchors. */
function linkPath(raw: string): string | null {
  if (!raw || raw.startsWith("#") || raw.startsWith("//") || URL_SCHEME.test(raw)) return null;
  const path = raw.replace(/[#?].*$/, "");
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * The Markdown files a memory file references, in order: `@path` imports (Claude Code's
 * syntax, outside code) and inline or reference-style Markdown links to local `.md` files.
 */
export function parseReferences(text: string): ParsedReference[] {
  const out: ParsedReference[] = [];
  for (const line of proseLines(text)) {
    const definition = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line);
    const links = definition
      ? [definition[1] ?? ""]
      : [...line.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+[^)]*)?\)/g)].map((m) => m[1] ?? "");
    for (const raw of links) {
      const target = linkPath(raw);
      if (target && MARKDOWN.test(target)) out.push({ via: "link", target });
    }
    const prose = definition ? "" : line.replace(/\[[^\]]*\]\([^)]*\)/g, " ");
    for (const m of prose.matchAll(/(?:^|\s)@(\S+)/g)) {
      const target = (m[1] ?? "").replace(/[.,;:!?)\]}'"*_]+$/, "");
      if (MARKDOWN.test(target)) out.push({ via: "import", target });
    }
  }
  return out;
}

/**
 * Where a reference points: `~/` (imports) against home, absolute imports as they are, a link
 * starting with `/` against the project root, anything else against the referencing file's
 * folder. Null when it can't be placed.
 */
export function resolveReference(
  from: string,
  ref: ParsedReference,
  roots: ReferenceRoots,
): string | null {
  const t = ref.target;
  if (t.startsWith("~/") || t.startsWith("~\\")) {
    return ref.via === "import" ? join(roots.home, t.slice(2)) : null;
  }
  if (ref.via === "link" && (t.startsWith("/") || t.startsWith("\\"))) {
    const project = roots.project?.path;
    return project && isInside(project, from) ? join(project, t.slice(1)) : null;
  }
  if (isAbsolute(t)) return ref.via === "import" ? resolve(t) : null;
  return resolve(dirname(from), t);
}

function readStart(path: string): string {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(MAX_SCAN_BYTES);
    const read = readSync(fd, buffer, 0, MAX_SCAN_BYTES, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * The root a referenced file is addressed from: the auto-memory folder, the project checkout or
 * the home folder (with the referencing file's project, so the file API can find it again).
 */
function rootOf(abs: string, roots: ReferenceRoots, from: AgentConfigFile): ConfigRoot | null {
  const p = roots.project;
  if (p && isInside(p.autoMemoryDir, abs)) {
    return { root: "auto_memory", dir: p.autoMemoryDir, projectId: p.id };
  }
  if (p && isInside(p.path, abs)) return { root: "project", dir: p.path, projectId: p.id };
  if (isInside(roots.home, abs)) {
    return {
      root: "home",
      dir: roots.home,
      ...(from.projectId ? { projectId: from.projectId } : {}),
    };
  }
  return null;
}

const scopeOf: Record<AgentConfigFile["root"], AgentConfigScope> = {
  home: "user",
  project: "project",
  auto_memory: "local",
};

/**
 * Follow the references of the memory files in `files` (breadth first, up to
 * `MAX_REFERENCE_DEPTH` hops): each scanned file gets its `references`, and referenced files
 * that weren't listed yet are added as `reference` entries (missing ones too, so a broken
 * import shows). Only Markdown files under the home folder, the project or its auto-memory
 * folder are followed, never into `.git`. `via: "import"` follows imports only, as Claude
 * Code loads them. Returns new objects; `files` is left as it is.
 */
export function withReferences(
  files: AgentConfigFile[],
  roots: ReferenceRoots,
  opts: { via?: AgentConfigReference["via"] } = {},
): AgentConfigFile[] {
  const out = files.map((f) => ({ ...f }));
  const byPath = new Map<string, AgentConfigFile>();
  for (const f of out) if (!byPath.has(fold(f.absolutePath))) byPath.set(fold(f.absolutePath), f);
  const extra: AgentConfigFile[] = [];
  const queue = out
    .filter((f) => SCANNED.has(f.kind) && f.exists)
    .map((file) => ({ file, depth: 0 }));
  const scanned = new Set<string>();
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { file, depth } = next;
    const key = fold(file.absolutePath);
    if (scanned.has(key)) continue;
    scanned.add(key);
    const refs: AgentConfigReference[] = [];
    const seen = new Set<string>([key]);
    for (const ref of parseReferences(readStart(file.absolutePath))) {
      if (opts.via && ref.via !== opts.via) continue;
      const abs = resolveReference(file.absolutePath, ref, roots);
      if (!abs || !MARKDOWN.test(abs)) continue;
      const k = fold(abs);
      if (seen.has(k)) continue;
      let target = byPath.get(k);
      if (!target) {
        const root = extra.length < MAX_REFERENCED_FILES ? rootOf(abs, roots, file) : null;
        if (!root) continue;
        target = fileEntry(root, abs, {
          provider: file.provider,
          kind: "reference",
          scope: scopeOf[root.root],
        });
        if (target.path.split("/").includes(".git")) continue;
        byPath.set(k, target);
        extra.push(target);
      }
      seen.add(k);
      refs.push({
        root: target.root,
        ...(target.projectId ? { projectId: target.projectId } : {}),
        path: target.path,
        via: ref.via,
      });
      if (target.exists && SCANNED.has(target.kind) && depth + 1 < MAX_REFERENCE_DEPTH) {
        queue.push({ file: target, depth: depth + 1 });
      }
    }
    if (refs.length > 0) file.references = refs;
  }
  return [...out, ...extra];
}
