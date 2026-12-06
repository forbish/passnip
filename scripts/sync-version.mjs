import { readFile, writeFile } from "node:fs/promises";

const metadata = new URL("../package.json", import.meta.url);
const { version } = JSON.parse(await readFile(metadata, "utf8"));
const index = new URL("../dist/index.html", import.meta.url);
const versionFile = new URL("../dist/version.txt", import.meta.url);
const packageLock = new URL("../package-lock.json", import.meta.url);
const footerVersion = /(<span id="app-version">)v[^<]+(<\/span>)/;

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
  throw new Error("package.json must declare a stable semantic version.");
}

const before = await readFile(index, "utf8");
if (!footerVersion.test(before))
  throw new Error("The footer is missing its app-version span.");
const after = before.replace(
  footerVersion,
  (_, open, close) => open + "v" + version + close,
);
const versionText = version + "\n";

if (process.argv.includes("--check")) {
  const lock = JSON.parse(await readFile(packageLock, "utf8"));
  const actualVersion = await readFile(versionFile, "utf8");
  if (
    after !== before ||
    actualVersion !== versionText ||
    lock.version !== version ||
    lock.packages[""].version !== version
  ) {
    throw new Error(
      "Version mismatch. Update package-lock.json and run npm run version:sync.",
    );
  }
} else {
  await writeFile(index, after);
  await writeFile(versionFile, versionText);
}
