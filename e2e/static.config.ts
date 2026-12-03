import { defineConfig } from "@playwright/test";
import config from "./playwright.config.js";

export default defineConfig({ ...config, webServer: undefined, metadata: { staticAssets: true }, use: { ...config.use, baseURL: "https://disnote.local.test", channel: "chrome" }, projects: config.projects?.map(project => ({ ...project, use: { ...project.use, channel: "chrome" } })) });
