import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import https from "node:https";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flutterDir = join(repoRoot, "sdks", "flutter");
const pubspec = readFileSync(join(flutterDir, "pubspec.yaml"), "utf8");
const nameMatch = pubspec.match(/^name:\s*(\S+)\s*$/m);
const versionMatch = pubspec.match(/^version:\s*(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\s*$/m);

if (!nameMatch || !versionMatch) {
  console.error("release:flutter: Could not parse name/version from sdks/flutter/pubspec.yaml");
  process.exit(1);
}

const packageName = nameMatch[1];
const version = versionMatch[1];
const tagName = `${packageName}-v${version}`;

function runStep(command, args, cwd = flutterDir) {
  const result = spawnSync(command, args, {
    cwd,
    shell: process.platform === "win32",
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function ensureGitTagPushed() {
  const localTag = execFileSync("git", ["tag", "--list", tagName], {
    cwd: repoRoot,
    encoding: "utf8",
  }).trim();

  if (!localTag) {
    console.log(`release:flutter: Creating git tag ${tagName}...`);
    runStep("git", ["tag", tagName], repoRoot);
  } else {
    console.log(`release:flutter: Local git tag ${tagName} already exists.`);
  }

  console.log(`release:flutter: Ensuring git tag ${tagName} is pushed to origin...`);
  runStep("git", ["push", "origin", tagName], repoRoot);
}

function getPublishedVersions() {
  const url = `https://pub.dev/api/packages/${encodeURIComponent(packageName)}`;
  return new Promise((resolvePromise, rejectPromise) => {
    const req = https.get(url, { headers: { Accept: "application/vnd.pub.v2+json" } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        if (res.statusCode === 404) {
          resolvePromise([]);
          return;
        }
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          rejectPromise(new Error(`pub.dev API responded with HTTP ${String(res.statusCode)}`));
          return;
        }
        try {
          const payload = JSON.parse(body);
          resolvePromise(
            Array.isArray(payload.versions) ? payload.versions.map((entry) => entry.version) : [],
          );
        } catch (error) {
          rejectPromise(error);
        }
      });
    });
    req.on("error", rejectPromise);
  });
}

const publishedVersions = await getPublishedVersions();
if (publishedVersions.includes(version)) {
  console.log(
    `release:flutter: ${packageName}@${version} is already live on https://pub.dev/packages/${packageName}/versions/${version}`,
  );
  ensureGitTagPushed();
  console.log(
    `release:flutter: Done. (To publish a newer release, bump version in sdks/flutter/pubspec.yaml and sdks/flutter/CHANGELOG.md first.)`,
  );
  process.exit(0);
}

const gitStatus = execFileSync("git", ["status", "--porcelain"], {
  cwd: repoRoot,
  encoding: "utf8",
}).trim();
if (gitStatus.length > 0) {
  console.error("release:flutter: Git working tree is not clean. Commit and push changes before publishing.");
  process.exit(1);
}

console.log(`release:flutter: Validating and publishing ${packageName}@${version} to pub.dev...`);
runStep("flutter", ["pub", "get"]);
runStep("dart", ["format", "--output=none", "--set-exit-if-changed", "lib", "test", "example"]);
runStep("flutter", ["analyze"]);
runStep("flutter", ["test"]);
runStep("dart", ["pub", "publish", "--dry-run"]);
runStep("dart", ["pub", "publish", "--force"]);

ensureGitTagPushed();
console.log(`release:flutter: Successfully published ${packageName}@${version} and pushed tag ${tagName}!`);
