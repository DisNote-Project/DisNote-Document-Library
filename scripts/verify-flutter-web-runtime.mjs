import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

import { chromium } from '@playwright/test';

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const buildRoot = path.resolve(
  repositoryRoot,
  'sdks',
  'flutter',
  'example',
  'build',
  'web',
);
const origin = 'https://flutter.disnote.test';
const contentTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.wasm', 'application/wasm'],
  ['.woff2', 'font/woff2'],
]);

await stat(path.join(buildRoot, 'index.html'));
const compiledApplication = await readFile(
  path.join(buildRoot, 'main.dart.js'),
  'utf8',
);
for (const expectedText of ['Document', 'Spreadsheet', 'Business overview']) {
  if (!compiledApplication.includes(expectedText)) {
    throw new Error(`Compiled Flutter application is missing: ${expectedText}`);
  }
}

const browserExecutable = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((candidate) => candidate && existsSync(candidate));
const browser = await chromium.launch({
  headless: true,
  ...(browserExecutable ? { executablePath: browserExecutable } : {}),
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];

page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
page.on('pageerror', (error) => errors.push(`page: ${error.message}`));
page.on('requestfailed', (request) => {
  errors.push(
    `request: ${request.url()} (${request.failure()?.errorText ?? 'failed'})`,
  );
});

await page.route(`${origin}/**`, async (route) => {
  const requestUrl = new URL(route.request().url());
  const requestedPath = decodeURIComponent(requestUrl.pathname).replace(
    /^\/+/,
    '',
  );
  const relativePath = requestedPath.length === 0 ? 'index.html' : requestedPath;
  const resolvedPath = path.resolve(buildRoot, relativePath);
  const relative = path.relative(buildRoot, resolvedPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    await route.abort('accessdenied');
    return;
  }

  try {
    const body = await readFile(resolvedPath);
    await route.fulfill({
      status: 200,
      body,
      contentType:
        contentTypes.get(path.extname(resolvedPath).toLowerCase()) ??
        'application/octet-stream',
    });
  } catch {
    await route.fulfill({ status: 404, body: 'Not found' });
  }
});

try {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('flutter-view', {
    state: 'attached',
    timeout: 30_000,
  });
  await page.waitForTimeout(500);
  const documentFrame = createHash('sha256')
    .update(await page.screenshot())
    .digest('hex');
  const viewport = page.viewportSize();
  if (!viewport) throw new Error('Flutter Web viewport is unavailable');
  await page.mouse.click(viewport.width * 0.75, viewport.height - 36);
  await page.waitForTimeout(500);
  const sheetFrame = createHash('sha256')
    .update(await page.screenshot())
    .digest('hex');
  if (documentFrame === sheetFrame) {
    throw new Error('Document and spreadsheet views rendered identically');
  }

  if (errors.length > 0) {
    throw new Error(`Flutter Web emitted errors:\n${errors.join('\n')}`);
  }

  process.stdout.write(
    `${JSON.stringify({
      ok: true,
      title: await page.title(),
      viewport,
      documentView: true,
      sheetView: true,
      errors: 0,
    })}\n`,
  );
} catch (error) {
  const details = errors.length > 0 ? `\n${errors.join('\n')}` : '';
  throw new Error(`${error instanceof Error ? error.message : error}${details}`, {
    cause: error,
  });
} finally {
  await browser.close();
}
