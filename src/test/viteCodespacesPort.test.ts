// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConfig, type ViteDevServer } from "vite";
import type { ApiRequest } from "../../api/_lib/vercel";
import { hasSameOrigin } from "../../api/_lib/session";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Codespaces Vite port configuration", () => {
  it("uses the resolved Vite port for the allowed Codespaces origin and local API authority", async () => {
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

    const middlewareUse = vi.fn();
    await configureServer?.({
      config,
      middlewares: { use: middlewareUse },
    } as unknown as ViteDevServer);

    expect(process.env.CODESPACE_PORT).toBe("8080");
    expect(middlewareUse).toHaveBeenCalledOnce();
    expect(hasSameOrigin({
      headers: {
        origin: "https://cuddly-adventure-5gggj576v4xgf4gj7-8080.app.github.dev",
        host: "localhost:8080",
        "x-forwarded-host": "cuddly-adventure-5gggj576v4xgf4gj7-8080.app.github.dev",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "same-origin",
      },
    } as unknown as ApiRequest)).toBe(true);
  });
});
