import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FactoryLimits, type Project } from "@codeden/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { protectedHits, withVisionFile } from "../src/services/factory/policy";
import { readVision, visionPathOf, writeVision } from "../src/services/factory/vision";

/**
 * The vision may live at the project root (`VISION.md`, any case) instead of `.codeden/VISION.md`.
 * The `.codeden` file wins when both exist, saving writes the file in use, and the merge checks
 * protect both locations whichever is in use.
 */

let dir: string;
const project = () => ({ path: dir, visionPath: ".codeden/VISION.md" }) as Project;
const put = (rel: string, text: string) => {
  mkdirSync(join(dir, rel, ".."), { recursive: true });
  writeFileSync(join(dir, rel), text);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "codeden-vision-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("where the vision lives", () => {
  it("is missing when neither file exists, and a save creates .codeden/VISION.md", () => {
    expect(readVision(project())).toMatchObject({ exists: false, path: ".codeden/VISION.md" });
    const saved = writeVision(project(), "# Vision\n");
    expect(saved).toMatchObject({ exists: true, path: ".codeden/VISION.md" });
    expect(readFileSync(join(dir, ".codeden/VISION.md"), "utf8")).toBe("# Vision\n");
  });

  it("uses a VISION.md at the root, in any case, and saves back to it", () => {
    put("vision.md", "# Root vision\n\n## Goals\n- Ship it\n");
    const read = readVision(project());
    expect(read).toMatchObject({ exists: true, path: "vision.md" });
    expect(read.parsed.goals).toEqual(["Ship it"]);
    writeVision(project(), "# Edited\n");
    expect(readFileSync(join(dir, "vision.md"), "utf8")).toBe("# Edited\n");
    expect(visionPathOf(project())).toBe("vision.md");
  });

  it("prefers .codeden/VISION.md when both exist", () => {
    put("VISION.md", "# Root\n");
    put(".codeden/VISION.md", "# CodeDen\n");
    expect(readVision(project())).toMatchObject({
      path: ".codeden/VISION.md",
      contents: "# CodeDen\n",
    });
  });

  it("ignores a folder named VISION.md and a vision file in a subfolder", () => {
    mkdirSync(join(dir, "VISION.md"));
    put("docs/VISION.md", "# Docs\n");
    expect(readVision(project())).toMatchObject({ exists: false, path: ".codeden/VISION.md" });
  });
});

describe("protecting the vision files", () => {
  it("protects the configured path and a root VISION.md, in any case and folder", () => {
    const areas = withVisionFile({ globs: [], topics: [] }, ".codeden/VISION.md");
    const hits = protectedHits({
      files: ["VISION.md", "vision.md", "packages/app/Vision.md", "src/vision.ts"],
      text: "",
      limits: FactoryLimits.parse({}),
      areas,
    });
    expect(hits.paths.map((h) => h.path)).toEqual([
      "VISION.md",
      "vision.md",
      "packages/app/Vision.md",
    ]);
  });
});
