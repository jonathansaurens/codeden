import { describe, expect, it } from "vitest";
import { ClaudePolicy, permissionModeFor } from "../src/claude/permissions";
import { levelAllows } from "../src/codex/policy";
import { asksAtFull } from "../src/policy/assessment";
import { classifyCommand, type RiskContext } from "../src/policy/risk";

/** A session at Full whose setting lets the agent decide (`fullLetsAgentDecide`). */
const ctx: RiskContext = {
  cwd: "/home/me/.codeden/wt/app/abcd1234",
  platform: "linux",
  home: "/home/me",
  tempRoots: ["/var/tmp/session"],
  codedenHome: "/home/me/.codeden",
  fullLetsAgentDecide: true,
};
const off: RiskContext = { ...ctx, fullLetsAgentDecide: false };

/** Commands agents ran that asked at Full before, and that the agent may decide on now. */
const AGENT_DECIDES = [
  // A write outside the worktree, and one to a path only known when it runs.
  "rm -rf /tmp/scratch && mkdir -p /tmp/scratch",
  'mkdir -p "$OUT" && cp shots/*.png "$OUT"/',
  // Another worktree of the same project, in CodeDen's home.
  "ls -d ../../*/backend/.venv",
  "cd /home/me/.codeden/wt/app/eeee5555/backend && ls",
  // A heredoc whose text names paths.
  "python3 - <<'EOF'\np='/api/v1/widget/offline'\nprint(p)\nEOF",
  // The agent's own notes and tool output in its CLI's transcripts folder.
  "cat /home/me/.claude/projects/-home-me-app/memory/MEMORY.md",
];

/** What Full asks about even so: a credential handed over. */
const STILL_ASKS = [
  "cat /home/me/.codeden/install-token",
  "cat /home/me/.codeden/runner/runner.json",
  "cat ~/.codex/auth.json",
  "echo '{}' > .gemini/settings.json",
];

describe("Full lets the agent decide", () => {
  it("asks only before a credential is handed over", () => {
    for (const command of AGENT_DECIDES) {
      const risk = classifyCommand(command, ctx);
      expect(asksAtFull(risk, true), command).toBe(false);
      expect(new ClaudePolicy("full", ctx).gate("Bash", { command }).ask, command).toBe(false);
      expect(levelAllows("full", risk, true), command).toBe(true);
    }
    for (const command of STILL_ASKS) {
      const risk = classifyCommand(command, ctx);
      expect(asksAtFull(risk, true), command).toBe(true);
      expect(new ClaudePolicy("full", ctx).gate("Bash", { command }).ask, command).toBe(true);
      expect(levelAllows("full", risk, true), command).toBe(false);
    }
  });

  it("keeps a credential from hiding behind another risk in the same command", () => {
    const command = "rm -rf /tmp/x; cat ~/.codeden/install-token";
    expect(new ClaudePolicy("full", ctx).gate("Bash", { command }).ask).toBe(true);
  });

  it("changes nothing when the setting is off", () => {
    expect(new ClaudePolicy("full", off).gate("Bash", { command: "rm -rf /tmp/x" })).toMatchObject({
      ask: true,
      action: "outside_worktree",
    });
    expect(levelAllows("full", classifyCommand("rm -rf /tmp/x", off), false)).toBe(false);
    // Auto still asks for what it did.
    expect(new ClaudePolicy("auto", ctx).gate("Bash", { command: "rm -rf /tmp/x" }).ask).toBe(true);
  });

  it("runs Claude Code in its own auto mode, and passes on what it asks", () => {
    expect(permissionModeFor("full", false, true)).toBe("auto");
    expect(permissionModeFor("full", true, true)).toBe("plan");
    expect(permissionModeFor("full", false, false)).toBe("bypassPermissions");
    expect(permissionModeFor("auto", false, true)).toBe("acceptEdits");
    // Claude Code's auto mode asked: the user decides, not CodeDen's policy.
    expect(
      new ClaudePolicy("full", ctx).needsUser("Bash", { command: "make deploy" }),
    ).toMatchObject({
      ask: true,
    });
    expect(new ClaudePolicy("full", off).needsUser("Bash", { command: "make deploy" }).ask).toBe(
      false,
    );
  });
});
