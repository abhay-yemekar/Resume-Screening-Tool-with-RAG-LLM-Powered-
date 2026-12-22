/**
 * Commits and pull requests credit people, not the tools they used: no
 * tool as co-author, no "made with <tool>" footer, no session link.
 *
 * The commit-msg hook applies this through commitlint.config.mjs, and the
 * PR workflow through the command line, with the text on stdin:
 *
 *   git log --format='Author: %an <%ae>%n%B' main..HEAD |
 *     node scripts/check-credits.mjs "the commits"
 *
 * The patterns match whole credit lines, so writing about a tool or a
 * model in a sentence is fine, and people are matched by address, never
 * by name.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const TOOLS =
  "claude|codex|copilot|cursor\\]|codebuff|freebuff|aider|devin|windsurf|chatgpt|gemini cli|gemini code assist";
const TOOL_ADDRESS =
  "noreply@(?:anthropic\\.com|openai\\.com|codebuff\\.com|aider\\.chat)|codex@openai\\.com|cursoragent@cursor\\.com|\\+copilot@users\\.noreply\\.github\\.com|\\[bot\\]@";

const CREDITS = [
  new RegExp(`^\\s*(?:author|co-authored-by|signed-off-by):.*(?:${TOOL_ADDRESS})`, "i"),
  new RegExp(
    `^\\W*(?:generated|created|written|authored|made|built) (?:with|by|using) \\W*(?:${TOOLS})`,
    "i",
  ),
  /^\s*(?:generated-by|assisted-by|ai-assisted|claude-session):/i,
  /https:\/\/claude\.ai\/code\//i,
];

/** The lines of `text` that credit a tool. */
export function findToolCredits(text) {
  return text.split(/\r?\n/).filter((line) => CREDITS.some((pattern) => pattern.test(line)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const where = process.argv[2] ?? "the text";
  const credits = findToolCredits(readFileSync(0, "utf8"));
  if (credits.length > 0) {
    console.error(`These lines in ${where} credit a tool; please remove them (CONTRIBUTING.md):`);
    for (const line of credits) console.error(`  ${line.trim()}`);
    process.exit(1);
  }
  console.log(`No tool is credited in ${where}.`);
}
