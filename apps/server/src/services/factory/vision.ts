import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  type Project,
  parseVision,
  ROOT_VISION_FILE,
  type VisionResponse,
} from "@codeden/contracts";
import { badRequest } from "../errors";

export { parseProtectedAreas, parseVision } from "@codeden/contracts";

/**
 * The project vision (§10.1), required for the software and dark factory: `.codeden/VISION.md`
 * (`Project.visionPath`), or a `VISION.md` at the project root when that file is missing.
 * Sections are `##` headings; bullets under them are the entries. Protected areas become path
 * globs (anything in backticks, or that looks like a path) and topics (plain words).
 */

export const VISION_TEMPLATE = `# Vision

Describe what this project is for. The factory scores every piece of work against this file.

## Goals
- What should this project achieve in the next months?

## Target users
- Who uses it, and what do they need?

## Principles
- Small, well-tested changes
- Keep the public API stable

## Out of scope
- Things the factory must never propose

## Quality bar
- Every behaviour change comes with tests
- CI is green before merge

## Protected areas
Paths (globs in backticks) and topics that always need a human. The factory never merges
changes that touch them; they go to your inbox.
- \`**/auth/**\`
- \`**/migrations/**\`
- \`.github/workflows/**\`
- \`LICENSE\`
- payments
- licensing
`;

/** Paths that deploy or release, protected unless `allowDeploys` is on. */
export const DEPLOY_GLOBS = [
  ".github/workflows/*deploy*",
  ".github/workflows/*release*",
  ".github/workflows/*publish*",
  "**/Dockerfile",
  "**/fly.toml",
  "**/vercel.json",
  "**/netlify.toml",
];

/** True when `topic` appears as a word or phrase in `text`. */
export function mentionsTopic(text: string, topic: string): boolean {
  const escaped = topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`\\b${escaped}\\b`, "i").test(text);
}

function visionFile(project: Project, path: string): string {
  const file = resolve(project.path, path);
  const rel = relative(project.path, file);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw badRequest("The vision path must stay inside the project", "invalid_vision_path");
  }
  return file;
}

/**
 * The name of the vision file at the project root as it is on disk (`VISION.md`, `vision.md`,
 * ...), or null when there is none. Read from the folder so the case matches on every OS.
 */
function rootVisionName(projectPath: string): string | null {
  let names: string[];
  try {
    names = readdirSync(projectPath).filter((n) => n.toLowerCase() === "vision.md");
  } catch {
    return null;
  }
  const ordered = names.includes(ROOT_VISION_FILE) ? [ROOT_VISION_FILE] : names.sort();
  for (const name of ordered) {
    try {
      if (statSync(join(projectPath, name)).isFile()) return name;
    } catch {
      // Gone since the listing: try the next one.
    }
  }
  return null;
}

/**
 * The vision file in use, relative to the project root: `Project.visionPath` when it exists, else
 * a `VISION.md` at the root (any case), else `Project.visionPath` (where a new vision is written).
 */
export function visionPathOf(project: Project): string {
  if (existsSync(visionFile(project, project.visionPath))) return project.visionPath;
  return rootVisionName(project.path) ?? project.visionPath;
}

/** Read the vision; the template (and `exists: false`) when there is no vision file. */
export function readVision(project: Project): VisionResponse {
  const path = visionPathOf(project);
  const file = visionFile(project, path);
  const exists = existsSync(file);
  const contents = exists ? readFileSync(file, "utf8") : VISION_TEMPLATE;
  return { path, exists, contents, parsed: parseVision(contents) };
}

/**
 * Write the vision atomically to the file in use (`visionPathOf`), in the main checkout; commit it
 * to share it with agents.
 */
export function writeVision(project: Project, contents: string): VisionResponse {
  const file = visionFile(project, visionPathOf(project));
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, contents.endsWith("\n") ? contents : `${contents}\n`);
  renameSync(tmp, file);
  return readVision(project);
}
