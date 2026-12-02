const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), "utf8"));
}

function fail(message) {
  console.error(`release metadata validation failed: ${message}`);
  process.exit(1);
}

const manifest = readJson("package.json");
const lockfile = readJson("package-lock.json");
const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");
const version = manifest.version;

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  fail(`package.json version must be stable semver, received ${version}`);
}

if (lockfile.version !== version) {
  fail(`package-lock.json version ${lockfile.version} does not match ${version}`);
}

const rootPackageVersion = lockfile.packages?.[""]?.version;
if (rootPackageVersion !== version) {
  fail(`package-lock.json root version ${rootPackageVersion} does not match ${version}`);
}

const changelogVersion = changelog.match(/^## \[(\d+\.\d+\.\d+)\]/m)?.[1];
if (changelogVersion !== version) {
  fail(`CHANGELOG.md version ${changelogVersion ?? "missing"} does not match ${version}`);
}

const releaseTag = process.env.RELEASE_TAG;
if (releaseTag && releaseTag !== `v${version}`) {
  fail(`release tag ${releaseTag} does not match v${version}`);
}

console.log(
  `release metadata validation passed for ${version}${releaseTag ? ` (${releaseTag})` : ""}`,
);
