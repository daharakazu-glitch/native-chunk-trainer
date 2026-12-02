// Pack 662 MP3 clips into 3 compact binary packs (us.pack, uk.pack, ja.pack)
// so the entire app has <20 files and can be drag-and-dropped directly into GitHub Web UI!
import fs from 'node:fs';
import path from 'node:path';

const BASE_DIR = '/Users/kazuyukiharada/.gemini/antigravity/scratch/native-chunk-trainer';
const AUDIO_DIR = path.join(BASE_DIR, 'audio');
const MANIFEST_PATH = path.join(AUDIO_DIR, 'manifest.json');

const oldManifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const groups = ['us', 'uk', 'ja'];
const clips = {}; // key -> [group, byteOffset, byteLength]

for (const grp of groups) {
  const grpDir = path.join(AUDIO_DIR, grp);
  if (!fs.existsSync(grpDir)) continue;
  const files = fs.readdirSync(grpDir).filter((f) => f.endsWith('.mp3')).sort();
  const buffers = [];
  let offset = 0;

  for (const file of files) {
    const full = path.join(grpDir, file);
    const buf = fs.readFileSync(full);
    const key = `${grp}/${file.replace(/\.mp3$/, '')}`;
    clips[key] = [grp, offset, buf.length];
    buffers.push(buf);
    offset += buf.length;
  }

  const combined = Buffer.concat(buffers);
  const packPath = path.join(AUDIO_DIR, `${grp}.pack`);
  fs.writeFileSync(packPath, combined);
  console.log(`Packed ${grp}.pack: ${files.length} clips, ${(combined.length / (1024 * 1024)).toFixed(2)} MB`);
}

const newManifest = {
  version: 2,
  engine: oldManifest.engine || 'edge-tts-neural',
  voices: oldManifest.voices || {},
  packed: true,
  clips,
  timings: oldManifest.timings || {},
};

fs.writeFileSync(MANIFEST_PATH, JSON.stringify(newManifest), 'utf8');
console.log(`Updated manifest.json with ${Object.keys(clips).length} packed clips (${(fs.statSync(MANIFEST_PATH).size / 1024).toFixed(1)} KB)`);

// Remove individual mp3 subdirectories so audio/ only holds 4 files
for (const grp of groups) {
  const grpDir = path.join(AUDIO_DIR, grp);
  if (fs.existsSync(grpDir)) {
    fs.rmSync(grpDir, { recursive: true, force: true });
  }
}
console.log('Removed individual MP3 subdirectories cleanly.');
