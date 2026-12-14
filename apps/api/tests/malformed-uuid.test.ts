/**
 * A malformed UUID that reaches Postgres is the caller's mistake and gets
 * a 404, but other invalid-input errors are server bugs and stay 500s.
 */
import { describe, expect, it } from "vitest";
import { isMalformedUuidError } from "../src/llm-error.js";

const pgError = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("isMalformedUuidError", () => {
  it("finds the Postgres error inside the query wrapper", () => {
    const wrapped = new Error("Failed query: select ...", {
      cause: pgError("22P02", 'invalid input syntax for type uuid: "not-a-uuid"'),
    });
    expect(isMalformedUuidError(wrapped)).toBe(true);
  });

  it("leaves other errors alone", () => {
    expect(
      isMalformedUuidError(pgError("22P02", 'invalid input syntax for type integer: "x"')),
    ).toBe(false);
    expect(isMalformedUuidError(pgError("42P01", 'relation "jobs" does not exist'))).toBe(false);
    expect(isMalformedUuidError("invalid input syntax for type uuid")).toBe(false);
    expect(isMalformedUuidError(null)).toBe(false);
  });
});
