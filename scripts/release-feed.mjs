// Writes release/latest.json, the updater feed, for the packages that are in ./release/.
// Usage: node scripts/release-feed.mjs <version> [owner/repo]
import fs from "node:fs";

const [ver, repo = "notflask/nib"] = process.argv.slice(2);
if (!ver) { console.error("usage: node scripts/release-feed.mjs <version> [owner/repo]"); process.exit(1); }
const dir = "release";
const url = (f) => `https://github.com/${repo}/releases/download/v${ver}/${f}`;
const packages = {
  "darwin-aarch64": `Nib_${ver}_aarch64.app.tar.gz`,
  "windows-x86_64": `Nib_${ver}_x64-setup.exe`,
};
const platforms = {};
for (const [platform, file] of Object.entries(packages)) {
  const sig = `${dir}/${file}.sig`;
  if (!fs.existsSync(`${dir}/${file}`) || !fs.existsSync(sig)) { console.warn(`no ${file} in ${dir}/: ${platform} gets no update`); continue; }
  platforms[platform] = { signature: fs.readFileSync(sig, "utf8").trim(), url: url(file) };
}
if (!Object.keys(platforms).length) { console.error(`no signed packages in ${dir}/`); process.exit(1); }
fs.writeFileSync(`${dir}/latest.json`, JSON.stringify({
  version: ver, notes: process.env.NOTES || `Nib ${ver}`, pub_date: new Date().toISOString(), platforms,
}, null, 2));
console.log(`${dir}/latest.json: ${Object.keys(platforms).join(", ")}`);
