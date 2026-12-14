/**
 * Session replay must stay off in code, whatever the PostHog project
 * setting says: the app's screens show candidates' resumes.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

const { init } = vi.hoisted(() => ({ init: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { __loaded: false, init, capture: vi.fn() } }));

describe("initPostHog", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    init.mockClear();
  });

  it("never records sessions and never autocaptures", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    const { initPostHog } = await import("./analytics");
    initPostHog();
    expect(init).toHaveBeenCalledWith(
      "phc_test",
      expect.objectContaining({ disable_session_recording: true, autocapture: false }),
    );
  });

  it("does nothing without a key", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    const { initPostHog } = await import("./analytics");
    initPostHog();
    expect(init).not.toHaveBeenCalled();
  });
});
