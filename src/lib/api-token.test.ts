import { webcrypto } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { generateApiToken, sha256Hex, tokenPrefix } from "./api-token";

// jsdom has no `crypto.subtle`; a browser on https does. Use Node's Web Crypto for the test.
beforeAll(() => {
  vi.stubGlobal("crypto", webcrypto);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("api tokens for /mcp", () => {
  it("makes ssp_ + 40 URL-safe characters, different every time", () => {
    const tokens = new Set(Array.from({ length: 50 }, () => generateApiToken()));
    expect(tokens.size).toBe(50);
    for (const token of tokens) {
      expect(token).toMatch(/^ssp_[A-Za-z0-9_-]{40}$/);
    }
  });

  it("hashes to lower-case hex SHA-256", async () => {
    expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(await sha256Hex(generateApiToken())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps the first 10 characters as the prefix", () => {
    expect(tokenPrefix("ssp_ABCDEFGHIJ")).toBe("ssp_ABCDEF");
  });
});
