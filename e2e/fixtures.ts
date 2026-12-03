import { test as base, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png" };
export const test = base.extend({
  context: async ({ context, baseURL }, use, testInfo) => {
    const pageErrors: string[] = [];
    context.on("page", page => page.on("pageerror", error => pageErrors.push(error.message)));
    if (testInfo.config.metadata["staticAssets"]) {
      const directory = resolve("examples/react-demo/dist");
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(baseURL!).origin) return route.abort();
        let path = resolve(directory, `.${decodeURIComponent(url.pathname)}`);
        if (!path.startsWith(directory + sep)) path = resolve(directory, "index.html");
        if (!extname(path)) path = resolve(directory, "index.html");
        try { await route.fulfill({ status: 200, contentType: MIME[extname(path)] ?? "application/octet-stream", body: await readFile(path) }); }
        catch { await route.fulfill({ status: 404, body: "missing-test-asset" }); }
      });
    }
    await use(context);
    expect(pageErrors, "Uncaught browser errors").toEqual([]);
  },
});
export { expect } from "@playwright/test";
