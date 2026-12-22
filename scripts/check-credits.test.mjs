import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findToolCredits } from "./check-credits.mjs";

describe("findToolCredits", () => {
  for (const line of [
    "🤖 Generated with Codebuff",
    "Generated with [Claude Code](https://claude.com/claude-code)",
    "Made with [Cursor](https://cursor.com)",
    "Co-authored-by: Codebuff <noreply@codebuff.com>",
    "Co-Authored-By: Claude <noreply@anthropic.com>",
    "Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>",
    "Author: some-tool[bot] <123+some-tool[bot]@users.noreply.github.com>",
    "Assisted-by: Codex",
    "https://claude.ai/code/session_123",
  ]) {
    it(`finds: ${line}`, () => {
      assert.deepEqual(findToolCredits(`fix: a change\n\nWhat changed.\n\n${line}\n`), [line]);
    });
  }

  for (const line of [
    "Co-authored-by: Claude Dupont <claude.dupont@example.com>",
    "Author: Abhay Yemekar <99665612+abhay-yemekar@users.noreply.github.com>",
    "Signed-off-by: A Person <person@openai.com>",
    "feat(core): add a Claude provider next to Gemini",
    "Built with cursor pagination, so deep pages stay fast.",
    "The report generated with Gemini now shows the model's name.",
    "It works on both databases.",
  ]) {
    it(`leaves alone: ${line}`, () => {
      assert.deepEqual(findToolCredits(line), []);
    });
  }

  it("reads text with Windows line endings", () => {
    assert.equal(findToolCredits("fix: x\r\n\r\nGenerated with Codebuff\r\n").length, 1);
  });
});
