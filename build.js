const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const partsDir = path.join(root, "assets", "video-parts");
const parts = fs.readdirSync(partsDir)
  .filter((name) => /^part-\d{3}\.txt$/.test(name))
  .sort();

if (parts.length === 0) throw new Error("No video parts found.");
const encoded = parts.map((name) => fs.readFileSync(path.join(partsDir, name), "utf8").trim()).join("");
const video = Buffer.from(encoded, "base64");
if (video.length < 12 || video.toString("ascii", 4, 8) !== "ftyp") {
  throw new Error("The assembled video is not a valid MP4 file.");
}

const output = path.join(root, "dist");
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const name of ["index.html", "usability-review.html"]) {
  fs.copyFileSync(path.join(root, name), path.join(output, name));
}
fs.writeFileSync(path.join(output, "video.mp4"), video);
console.log(`Built UX.Report static site with ${parts.length} video fragments (${video.length} bytes).`);
