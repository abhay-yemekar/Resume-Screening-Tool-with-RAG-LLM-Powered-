import { findToolCredits } from "./scripts/check-credits.mjs";

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "no-tool-credit": ({ raw }) => {
          const credits = findToolCredits(raw ?? "");
          return [
            credits.length === 0,
            `credit people, not tools; remove: ${credits.map((line) => line.trim()).join(" | ")}`,
          ];
        },
      },
    },
  ],
  rules: { "no-tool-credit": [2, "always"] },
};
