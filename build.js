const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const partsDir = path.join(root, "assets", "video-parts");
const uploadedVideoPath = path.join(root, "uxreport-demo-under25mb.mp4");
const parts = fs.readdirSync(partsDir)
  .filter((name) => /^part-\d{3}\.txt$/.test(name))
  .sort();

// Prefer the exact MP4 uploaded for the prototype. The text fragments are only a legacy fallback.
const usingUploadedVideo = fs.existsSync(uploadedVideoPath);
const video = usingUploadedVideo
  ? fs.readFileSync(uploadedVideoPath)
  : Buffer.from(
      parts.map((name) => fs.readFileSync(path.join(partsDir, name), "utf8").trim()).join(""),
      "base64"
    );
if (!usingUploadedVideo && parts.length === 0) throw new Error("No video source found.");
if (video.length < 12 || video.toString("ascii", 4, 8) !== "ftyp") {
  throw new Error("The assembled video is not a valid MP4 file.");
}

function readBox(buffer, offset) {
  if (offset + 8 > buffer.length) throw new Error("Invalid MP4 box header.");
  let size = buffer.readUInt32BE(offset);
  const type = buffer.toString("ascii", offset + 4, offset + 8);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > buffer.length) throw new Error("Invalid extended MP4 box.");
    const largeSize = buffer.readBigUInt64BE(offset + 8);
    if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("MP4 box is too large.");
    size = Number(largeSize);
    headerSize = 16;
  } else if (size === 0) {
    size = buffer.length - offset;
  }
  if (size < headerSize || offset + size > buffer.length) {
    throw new Error("MP4 box exceeds its parent boundary: " + type);
  }
  return { type, size, headerSize, start: offset, end: offset + size };
}

const containerTypes = new Set([
  "moov", "trak", "mdia", "minf", "stbl", "edts", "dinf",
  "udta", "mvex", "moof", "traf", "mfra", "ilst"
]);

function adjustChunkOffsets(buffer, start, end, delta) {
  let offset = start;
  while (offset < end) {
    const box = readBox(buffer, offset);
    const payload = offset + box.headerSize;
    if (box.type === "stco" || box.type === "co64") {
      const count = buffer.readUInt32BE(payload + 4);
      const width = box.type === "stco" ? 4 : 8;
      if (payload + 8 + count * width > box.end) throw new Error("Invalid MP4 chunk offset table.");
      for (let i = 0; i < count; i++) {
        const pos = payload + 8 + i * width;
        if (width === 4) {
          const value = buffer.readUInt32BE(pos);
          if (value + delta > 0xffffffff) throw new Error("MP4 chunk offset exceeds 32-bit range.");
          buffer.writeUInt32BE(value + delta, pos);
        } else {
          const value = buffer.readBigUInt64BE(pos);
          buffer.writeBigUInt64BE(value + BigInt(delta), pos);
        }
      }
    } else if (containerTypes.has(box.type)) {
      const childStart = payload + (box.type === "meta" ? 4 : 0);
      adjustChunkOffsets(buffer, childStart, box.end, delta);
    }
    offset = box.end;
  }
}

const topLevel = [];
for (let offset = 0; offset < video.length;) {
  const box = readBox(video, offset);
  topLevel.push(box);
  offset = box.end;
}
const moov = topLevel.find((box) => box.type === "moov");
const mdat = topLevel.find((box) => box.type === "mdat");
if (!moov || !mdat) throw new Error("MP4 must contain moov and mdat boxes.");

let fastStartVideo = video;
if (moov.start > mdat.start) {
  const moovBuffer = Buffer.from(video.subarray(moov.start, moov.end));
  adjustChunkOffsets(moovBuffer, moov.headerSize, moovBuffer.length, moov.size);
  fastStartVideo = Buffer.concat([
    video.subarray(0, mdat.start),
    moovBuffer,
    video.subarray(mdat.start, moov.start),
    video.subarray(moov.end)
  ]);
}

const output = path.join(root, "dist");
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const name of ["index.html", "usability-review.html"]) {
  fs.copyFileSync(path.join(root, name), path.join(output, name));
}
fs.writeFileSync(path.join(output, "video.mp4"), fastStartVideo);

// Keep the original hero clip separate from the newly uploaded product walkthrough.
if (parts.length === 0) throw new Error("Original hero video fragments are missing.");
const heroVideo = Buffer.from(
  parts.map((name) => fs.readFileSync(path.join(partsDir, name), "utf8").trim()).join(""),
  "base64"
);
if (heroVideo.length < 12 || heroVideo.toString("ascii", 4, 8) !== "ftyp") {
  throw new Error("The original hero video is not a valid MP4 file.");
}
fs.writeFileSync(path.join(output, "hero-video.mp4"), heroVideo);
console.log(`Built UX.Report static site with separate hero video (${heroVideo.length} bytes) and walkthrough video (${fastStartVideo.length} bytes).`);
