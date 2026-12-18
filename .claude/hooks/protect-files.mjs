// PreToolUse guard (see docs/AGENTS.md "Change control").
// - Blocks every write to the original handoff, for the main session and subagents.
// - Blocks subagent writes to orchestrator-owned paths when the hook input
//   identifies a subagent (agent_type / agent_id present).
// Exit code 2 blocks the tool call and shows stderr to the model.
import { readFileSync } from "node:fs";
import path from "node:path";

const HANDOFF = "docs/HANDOFF_SPEC.md";
const ORCHESTRATOR_ONLY = [/^docs\//, /^CLAUDE\.md$/, /^src\/contracts\//, /^src\/components\/ui\//, /^\.claude\//, /^\.github\//];
// `>` redirection counts as a write, except stderr/fd redirects such as `2>` and `>&`.
const SHELL_WRITE = /((?<![0-9&])>(?!&)|\bset-content\b|\badd-content\b|\bout-file\b|\bremove-item\b|\bmove-item\b|\brename-item\b|\bcopy-item\b|\brm\b|\bmv\b|\bcp\b|\btee\b|\btruncate\b|sed\s+-i|perl\s+-i|git\s+(checkout|restore|rm|mv)\b)/i;

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0); // never break the session on malformed input
}

const tool = input.tool_name ?? "";
const ti = input.tool_input ?? {};
const projectDir = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
const isSubagent = Boolean(input.agent_type || input.agent_id);

// Paths inside an agent worktree (.claude/worktrees/<name>/...) are judged relative to
// that worktree's root, so `src/**` there is not mistaken for orchestrator-owned `.claude/**`.
const rel = (p) =>
  path
    .relative(projectDir, path.resolve(projectDir, p))
    .split(path.sep)
    .join("/")
    .replace(/^\.claude\/worktrees\/[^/]+\//, "");

function block(reason) {
  process.stderr.write(`Blocked by .claude/hooks/protect-files.mjs: ${reason}\n`);
  process.exit(2);
}

if (["Write", "Edit", "MultiEdit", "NotebookEdit"].includes(tool)) {
  const target = ti.file_path ?? ti.notebook_path;
  if (!target) process.exit(0);
  const r = rel(target);
  if (r.toLowerCase() === HANDOFF.toLowerCase()) block(`${HANDOFF} is the immutable original specification.`);
  if (isSubagent && ORCHESTRATOR_ONLY.some((re) => re.test(r))) {
    block(`${r} is orchestrator-owned. Return a Contract/Decision Request instead (docs/AGENTS.md).`);
  }
} else if (tool === "Bash" || tool === "PowerShell") {
  const cmd = String(ti.command ?? "");
  if (cmd.toLowerCase().includes(HANDOFF.toLowerCase()) && SHELL_WRITE.test(cmd)) {
    block(`shell command appears to modify ${HANDOFF}. Read it with Read/cat/git show instead.`);
  }
}

process.exit(0);
