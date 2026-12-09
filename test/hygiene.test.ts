import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { VERSION } from "obo-travel";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build-test"]);
const EM_DASH = String.fromCodePoint(0x2014);
const EN_DASH = String.fromCodePoint(0x2013);
const ALLOWED_EMAIL = ["support", "onebookingonline.com"].join("@");
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
// Built from pieces so this file does not match itself.
const MACHINE_PATHS = [["/m", "nt/"], ["/ho", "me/"], ["C:", "\\Users"]].map((p) => p.join(""));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) {
      continue;
    }
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(path, out);
    } else {
      out.push(path);
    }
  }
  return out;
}

const FILES = walk(ROOT);
const read = (path: string): string => readFileSync(path, "utf8");
const rel = (path: string): string => relative(ROOT, path);
const srcFiles = FILES.filter((f) => rel(f).startsWith("src" + "/") || rel(f).startsWith("src\\"));

describe("repository hygiene", () => {
  it("has the required files", () => {
    for (const name of [
      "README.md",
      "LICENSE",
      "SECURITY.md",
      "CHANGELOG.md",
      ".gitignore",
      "package.json",
      "package-lock.json",
      "tsconfig.json",
      ".github/workflows/tests.yml",
    ]) {
      assert.ok(FILES.some((f) => rel(f).split("\\").join("/") === name), `missing ${name}`);
    }
    assert.match(read(join(ROOT, "LICENSE")), /^MIT License/);
    assert.match(read(join(ROOT, "LICENSE")), /Copyright \(c\) 2026 OneBookingOnline\.com/);
  });

  it("no em or en dash and no emoji in any file", () => {
    const bad = FILES.filter((f) => {
      const text = read(f);
      return text.includes(EM_DASH) || text.includes(EN_DASH) || EMOJI_RE.test(text);
    }).map(rel);
    assert.deepEqual(bad, []);
  });

  it("only the support e-mail address appears", () => {
    for (const f of FILES) {
      for (const found of read(f).match(EMAIL_RE) ?? []) {
        assert.equal(found, ALLOWED_EMAIL, rel(f));
      }
    }
  });

  it("no file paths of a developer machine", () => {
    for (const f of FILES) {
      const text = read(f);
      for (const path of MACHINE_PATHS) {
        assert.equal(text.includes(path), false, `${rel(f)} contains a machine path`);
      }
    }
  });

  it("src: one abort timer, no sleep, no retry loop", () => {
    assert.ok(srcFiles.length >= 5);
    const all = srcFiles.map(read).join("\n");
    // The runtime shape declares setTimeout once; the client calls it once.
    const calls = all.replace("setTimeout(handler: () => void, ms: number): unknown;", "");
    assert.equal(calls.split("setTimeout(").length - 1, 1, "exactly one setTimeout call (the abort timer)");
    assert.equal(calls.split("runtime.setTimeout(").length - 1, 1);
    for (const pattern of [
      /setInterval/,
      /\bsleep\b/i,
      /\bdelay\s*\(/,
      /while\s*\(\s*true\s*\)/,
      /for\s*\(\s*;\s*;\s*\)/,
      /\b(maxRetries|retryCount|retries|backoff|attempts?)\b/i,
      /redirect:\s*"follow"/,
      /process\.env/,
      /readFile/,
      /console\./,
    ]) {
      assert.equal(pattern.test(all), false, `src matches ${pattern}`);
    }
  });

  it("package.json: no runtime dependencies, only the allowed dev dependencies", () => {
    const pkg = JSON.parse(read(join(ROOT, "package.json")));
    assert.equal(pkg.name, "obo-travel");
    assert.equal(pkg.version, VERSION);
    assert.equal(pkg.type, "module");
    assert.equal(pkg.private, true, "never published to a registry");
    for (const field of ["dependencies", "peerDependencies", "optionalDependencies", "bundleDependencies"]) {
      assert.equal(Object.keys(pkg[field] ?? {}).length, 0, `${field} must be empty`);
    }
    assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ["@types/node", "typescript"]);
    assert.equal(typeof pkg.scripts.prepare, "string");
  });

  it("README: exactly three links to our site", () => {
    const readme = read(join(ROOT, "README.md"));
    assert.equal(readme.split("onebookingonline.com").length - 1, 3);
    assert.match(readme, /npm install github:obo-travel\/obo-travel-typescript/);
    assert.match(readme, /## What this does not do/);
  });

  it("workflow: push and pull_request only, no schedule, read only", () => {
    const wf = read(join(ROOT, ".github", "workflows", "tests.yml"));
    assert.equal(wf.includes("schedule"), false);
    assert.equal(wf.includes("cron"), false);
    assert.match(wf, /permissions:\s*\n\s*contents: read/);
    assert.match(wf, /on:\s*\n\s*push:\s*\n\s*pull_request:/);
    assert.match(wf, /container: node:\$\{\{ matrix\.node \}\}/);
    assert.match(wf, /actions\/checkout@v5/);
    assert.equal(wf.includes("setup-node"), false);
    assert.match(wf, /fail-fast: false/);
    assert.match(wf, /npm ci/);
    assert.match(wf, /npm test/);
  });

  it("CHANGELOG names this version", () => {
    assert.match(read(join(ROOT, "CHANGELOG.md")), new RegExp(`## ${VERSION.split(".").join("\\.")}`));
  });
});
