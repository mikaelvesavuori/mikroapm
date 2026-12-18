import { describe, expect, it } from "vitest";
import {
  createAuthRateLimiter,
  getAdminAuthResult,
  getPublicAuthResult,
  safeEqual,
} from "../../src/core/Auth.js";

describe("Auth", () => {
  it("should disable admin access when no token is configured", () => {
    const request = new Request("https://example.com/api/sites");
    const result = getAdminAuthResult(request);

    expect(result).toMatchObject({ ok: false, status: 503 });
  });

  it("should authorize bearer tokens", () => {
    const request = new Request("https://example.com/api/sites", {
      headers: { Authorization: "Bearer secret" },
    });

    expect(getAdminAuthResult(request, "secret")).toEqual({ ok: true });
  });

  it("should reject invalid tokens", () => {
    const request = new Request("https://example.com/api/sites", {
      headers: { "x-mikroapm-admin-token": "wrong" },
    });

    expect(getAdminAuthResult(request, "secret")).toMatchObject({
      ok: false,
      status: 401,
      error: "Invalid admin password.",
    });
  });

  it("should rate limit repeated invalid admin attempts", () => {
    const request = new Request("https://example.com/api/sites", {
      headers: { Authorization: "Bearer wrong" },
    });
    const rateLimiter = createAuthRateLimiter({
      maxAttempts: 2,
      windowMs: 60000,
      lockoutMs: 300000,
    });
    const options = { rateLimiter, rateLimitKey: "test-client" };

    expect(getAdminAuthResult(request, "secret", options)).toMatchObject({
      ok: false,
      status: 401,
    });
    expect(getAdminAuthResult(request, "secret", options)).toMatchObject({
      ok: false,
      status: 429,
    });
    expect(
      getAdminAuthResult(
        new Request("https://example.com/api/sites", {
          headers: { Authorization: "Bearer secret" },
        }),
        "secret",
        options,
      ),
    ).toMatchObject({ ok: false, status: 429 });
  });

  it("should allow public access by default and require configured public passwords", () => {
    const openRequest = new Request("https://example.com/api/status");
    expect(getPublicAuthResult(openRequest)).toEqual({ ok: true });

    const lockedRequest = new Request("https://example.com/api/status");
    expect(getPublicAuthResult(lockedRequest, "public-secret")).toMatchObject({
      ok: false,
      status: 401,
    });

    const authorizedRequest = new Request("https://example.com/api/status", {
      headers: { "x-mikroapm-public-password": "public-secret" },
    });
    expect(getPublicAuthResult(authorizedRequest, "public-secret")).toEqual({ ok: true });
  });

  it("should compare strings in constant-time semantics", () => {
    expect(safeEqual("secret", "secret")).toBe(true);
    expect(safeEqual("secret", "Secret")).toBe(false);
    expect(safeEqual("secret", "secre")).toBe(false);
    expect(safeEqual("secret", "secret-longer")).toBe(false);
    expect(safeEqual("", "")).toBe(true);
    expect(safeEqual(undefined, "secret")).toBe(false);
  });

  it("should bound the rate limiter map by evicting the oldest entries", () => {
    const rateLimiter = createAuthRateLimiter({
      maxAttempts: 2,
      windowMs: 60_000,
      lockoutMs: 300_000,
      maxEntries: 5,
    });
    const now = 1_000;

    rateLimiter.recordFailure("victim", now);
    expect(rateLimiter.recordFailure("victim", now)).toBeTypeOf("number"); // locked out

    // Push enough other clients through the limiter to evict the locked entry
    for (let index = 0; index < 10; index++) {
      rateLimiter.recordFailure(`client-${index}`, now + index + 1);
    }

    // The victim entry was evicted, so its failure count starts over
    expect(rateLimiter.recordFailure("victim", now + 100)).toBeNull();
  });
});
