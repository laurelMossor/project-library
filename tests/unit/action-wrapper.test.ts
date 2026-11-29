import { describe, test, expect, vi, beforeEach } from "vitest";

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers({ "x-forwarded-for": "1.2.3.4" })) }));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("@/lib/utils/server/session", () => ({ getSessionContext: vi.fn() }));
vi.mock("@/lib/utils/server/rate-limit", () => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/utils/server/visibility", () => ({
	viewerFor: vi.fn(async (userId: string, pageId: string | null) => ({
		userId,
		actingPageId: pageId,
		memberPageIds: [],
	})),
	actingViewer: vi.fn(async (userId: string, pageId: string) => ({
		userId,
		actingPageId: pageId,
		memberPageIds: [pageId],
	})),
}));

import { refresh } from "next/cache";
import { authedAction, publicAction, speakingAction } from "@/lib/utils/server/action";
import { DomainError } from "@/lib/utils/server/domain-error";
import { getSessionContext } from "@/lib/utils/server/session";
import { isRateLimited } from "@/lib/utils/server/rate-limit";
import { actingViewer } from "@/lib/utils/server/visibility";

const ctx = { userId: "u1", activePageId: null };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSessionContext).mockResolvedValue(ctx);
  vi.mocked(isRateLimited).mockResolvedValue(false);
});

describe("authedAction", () => {
  test("signed out → unauthorized, handler never runs", async () => {
    vi.mocked(getSessionContext).mockResolvedValue(null);
    const handler = vi.fn();
    expect(await authedAction(handler)({})).toMatchObject({ ok: false, error: "unauthorized" });
    expect(handler).not.toHaveBeenCalled();
  });

  test("success → data, and the page refreshes", async () => {
    const result = await authedAction(async (c, n: number) => `${c.userId}:${n}`)(2);
    expect(result).toEqual({ ok: true, data: "u1:2" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("refresh: false skips the refresh", async () => {
    await authedAction(async () => 1, { refresh: false })(undefined);
    expect(refresh).not.toHaveBeenCalled();
  });

  test("DomainError → its code and user-safe message, no refresh", async () => {
    const action = authedAction(async () => {
      throw new DomainError("Nope", "forbidden");
    });
    expect(await action(undefined)).toEqual({ ok: false, error: "forbidden", message: "Nope" });
    expect(refresh).not.toHaveBeenCalled();
  });

  test("DomainError with refresh still refuses, and re-renders the page", async () => {
    const action = authedAction(async () => {
      throw new DomainError("Gone", "conflict", { refresh: true });
    });
    expect(await action(undefined)).toEqual({ ok: false, error: "conflict", message: "Gone" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("unexpected error → generic server error, internals not leaked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const action = authedAction(async () => {
      throw new Error("db password is hunter2");
    });
    const result = await action(undefined);
    expect(result).toMatchObject({ ok: false, error: "server" });
    expect(JSON.stringify(result)).not.toContain("hunter2");
  });

  test("rate limited → rate_limited, handler never runs", async () => {
    vi.mocked(isRateLimited).mockResolvedValue(true);
    const handler = vi.fn();
    const action = authedAction(handler, { rateLimit: { key: "k", maxRequests: 1, windowMs: 1000 } });
    expect(await action(undefined)).toMatchObject({ ok: false, error: "rate_limited" });
    expect(handler).not.toHaveBeenCalled();
    expect(isRateLimited).toHaveBeenCalledWith(expect.any(Headers), "k", { maxRequests: 1, windowMs: 1000 });
  });

  test("a rate limit can carry its own message (and it isn't passed to the limiter)", async () => {
    vi.mocked(isRateLimited).mockResolvedValue(true);
    const action = authedAction(vi.fn(), { rateLimit: { key: "k", maxRequests: 1, windowMs: 1000, message: "Slow down" } });
    expect(await action(undefined)).toEqual({ ok: false, error: "rate_limited", message: "Slow down" });
    expect(isRateLimited).toHaveBeenCalledWith(expect.any(Headers), "k", { maxRequests: 1, windowMs: 1000 });
  });
});

describe("publicAction", () => {
  test("runs signed out with a null context", async () => {
    vi.mocked(getSessionContext).mockResolvedValue(null);
    const result = await publicAction(async (c) => c?.userId ?? "anon")(undefined);
    expect(result).toEqual({ ok: true, data: "anon" });
  });
});

describe("speakingAction", () => {
  const speak = speakingAction(async (viewer, input: { as: string | null; n: number }) => `${viewer.actingPageId}:${input.n}`);

  test("a permitted page that isn't the cookie speaks as that page", async () => {
    vi.mocked(getSessionContext).mockResolvedValue({ userId: "u1", activePageId: null });
    expect(await speak({ as: "page-a", n: 1 })).toEqual({ ok: true, data: "page-a:1" });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("as null speaks as the person", async () => {
    expect(await speak({ as: null, n: 1 })).toEqual({ ok: true, data: "null:1" });
  });

  test("a page this person can't act as is forbidden, refreshes, and the handler does not run", async () => {
    vi.mocked(actingViewer).mockResolvedValueOnce(null);
    const handler = vi.fn();
    const action = speakingAction(handler);
    expect(await action({ as: "page-a" })).toMatchObject({
      ok: false,
      error: "forbidden",
      message: "You don't have permission to post as this profile.",
    });
    expect(handler).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("a missing as writes nothing and refreshes", async () => {
    const handler = vi.fn();
    const action = speakingAction(handler);
    expect(await action({} as { as: string | null })).toMatchObject({ ok: false, error: "invalid" });
    expect(handler).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("rate limiting still runs before the handler", async () => {
    vi.mocked(isRateLimited).mockResolvedValue(true);
    const handler = vi.fn();
    const action = speakingAction(handler, { rateLimit: { key: "speak", maxRequests: 1, windowMs: 1000 } });
    expect(await action({ as: null })).toMatchObject({ ok: false, error: "rate_limited" });
    expect(handler).not.toHaveBeenCalled();
    expect(actingViewer).not.toHaveBeenCalled();
  });
});
