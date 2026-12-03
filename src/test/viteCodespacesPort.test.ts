// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfig, type ViteDevServer } from "vite";
import { EventEmitter } from "node:events";
import type { ApiRequest } from "../../api/_lib/vercel";
import { hasSameOrigin } from "../../api/_lib/session";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Codespaces Vite port configuration", () => {
  it("uses the actual listening port when Vite falls back from its configured port", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "9999");

    const config = await resolveConfig({}, "serve", "development");
    expect(config.server.port).toBe(8080);

    const apiPlugin = config.plugins.find(({ name }) => name === "local-api-functions");
    const hook = apiPlugin?.configureServer;
    const configureServer = typeof hook === "function" ? hook : hook?.handler;
    expect(configureServer).toBeTypeOf("function");

    const httpServer = new EventEmitter() as ViteDevServer["httpServer"];
    httpServer.address = () => ({ address: "::", family: "IPv6", port: 8081 });
    const middlewareUse = vi.fn();
    await configureServer?.({
      config,
      httpServer,
      middlewares: { use: middlewareUse },
    } as unknown as ViteDevServer);

    expect(process.env.CODESPACE_PORT).toBeUndefined();
    httpServer.emit("listening");
    expect(process.env.CODESPACE_PORT).toBe("8081");
    expect(middlewareUse).toHaveBeenCalledOnce();
    expect(hasSameOrigin({
      headers: {
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        host: "localhost:8081",
        "x-forwarded-host": "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "same-origin",
      },
    } as unknown as ApiRequest)).toBe(true);

    expect(hasSameOrigin({
      headers: {
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8080.app.github.dev",
        host: "localhost:8080",
        "x-forwarded-host": "cuddly-adventure-5gggj576v4xgf4gj7-8080.app.github.dev",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "same-origin",
      },
    } as unknown as ApiRequest)).toBe(false);
  });

  it.each([
    ["unavailable", null],
    ["non-TCP", "pipe"],
    ["invalid zero port", { address: "::", family: "IPv6", port: 0 }],
    ["invalid oversized port", { address: "::", family: "IPv6", port: 65536 }],
  ])("clears a stale Codespaces port when the listening address is %s", async (_label, address) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "9999");

    const config = await resolveConfig({}, "serve", "development");
    const apiPlugin = config.plugins.find(({ name }) => name === "local-api-functions");
    const hook = apiPlugin?.configureServer;
    const configureServer = typeof hook === "function" ? hook : hook?.handler;
    expect(configureServer).toBeTypeOf("function");

    const httpServer = new EventEmitter() as ViteDevServer["httpServer"];
    httpServer.address = () => address as ReturnType<typeof httpServer.address>;
    await configureServer?.({
      config,
      httpServer,
      middlewares: { use: vi.fn() },
    } as unknown as ViteDevServer);
    httpServer.emit("listening");

    expect(process.env.CODESPACE_PORT).toBeUndefined();
  });

  it("does not enable Codespaces port configuration for production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("CODESPACES", "true");
    vi.stubEnv("CODESPACE_NAME", "cuddly-adventure-5gggj576v4xgf4gj7");
    vi.stubEnv("CODESPACE_PORT", "9999");

    const config = await resolveConfig({}, "serve", "development");
    const apiPlugin = config.plugins.find(({ name }) => name === "local-api-functions");
    const hook = apiPlugin?.configureServer;
    const configureServer = typeof hook === "function" ? hook : hook?.handler;
    const httpServer = new EventEmitter() as ViteDevServer["httpServer"];
    httpServer.address = () => ({ address: "::", family: "IPv6", port: 8081 });

    await configureServer?.({
      config,
      httpServer,
      middlewares: { use: vi.fn() },
    } as unknown as ViteDevServer);
    httpServer.emit("listening");

    expect(process.env.CODESPACE_PORT).toBe("9999");
    expect(hasSameOrigin({
      headers: {
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
        host: "cuddly-adventure-5gggj576v4xgf4gj7-8081.app.github.dev",
      },
    } as unknown as ApiRequest)).toBe(false);
  });
});
