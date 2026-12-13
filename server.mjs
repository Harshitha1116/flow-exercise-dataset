import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const NATURAL_FRAME_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/**
 * Safely read and parse a JSON file if it exists.
 * @param {string} filePath
 * @returns {any | null}
 */
function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Derive difficulty tier deterministically when omitted in catalog metadata.
 * @param {Record<string, any>} exercise
 * @returns {string}
 */
function deriveDifficulty(exercise) {
  if (exercise.difficulty) {
    const raw = String(exercise.difficulty);
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  }
  const equipment = String(exercise.equipment || '').toLowerCase();
  const pattern = String(exercise.movementPattern || '').toLowerCase();
  const name = String(exercise.name || '').toLowerCase();

  if (/(one arm|single leg|pistol|muscle up|handstand|planche|plyo|olympic|snatch|clean)/.test(name)) {
    return 'Advanced';
  }
  if (['barbell', 'olympic barbell', 'kettlebell', 'weighted', 'ez barbell', 'tire', 'rope', 'sled machine'].includes(equipment)) {
    return 'Intermediate';
  }
  if (['body weight', 'band', 'resistance band', 'assisted', 'stability ball', 'roller'].includes(equipment) && !['plyometric', 'power'].includes(pattern)) {
    return 'Beginner';
  }
  if (['leverage machine', 'cable', 'smith machine', 'dumbbell'].includes(equipment)) {
    return 'Intermediate';
  }
  return 'Beginner';
}

/**
 * Scan exercise subfolders under a root folder (e.g. `assets/` or `generated/`).
 * Returns a Map<id, { svgs: string[], gifs: string[], pngs: string[], mp4s: string[] }>.
 * @param {string} baseDir
 * @param {string} urlPrefix
 */
function scanExerciseMediaDir(baseDir, urlPrefix) {
  const byId = new Map();
  if (!fs.existsSync(baseDir)) return byId;

  const entries = fs.readdirSync(baseDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .sort((a, b) => NATURAL_FRAME_COLLATOR.compare(a.name, b.name));

  for (const dir of entries) {
    const id = dir.name;
    const folderPath = path.join(baseDir, id);
    const files = fs.readdirSync(folderPath, { withFileTypes: true })
      .filter((f) => f.isFile() && !f.name.startsWith('.'))
      .map((f) => f.name)
      .sort(NATURAL_FRAME_COLLATOR.compare);

    const media = { svgs: [], gifs: [], pngs: [], mp4s: [] };
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      const url = `${urlPrefix}/${encodeURIComponent(id)}/${encodeURIComponent(file)}`;
      if (ext === '.svg') media.svgs.push(url);
      else if (ext === '.gif') media.gifs.push(url);
      else if (ext === '.png') media.pngs.push(url);
      else if (ext === '.mp4') media.mp4s.push(url);
    }
    byId.set(id, media);
  }
  return byId;
}

/**
 * Scan `previews/` for both exercise-specific previews (`<id>.gif|png|mp4`)
 * and dataset-wide showcase previews (`flow-exercises.*`, etc.).
 * @param {string} previewsDir
 */
function scanPreviewsDir(previewsDir) {
  const perExercise = new Map();
  const datasetPreviews = { gifs: [], pngs: [], mp4s: [] };
  if (!fs.existsSync(previewsDir)) return { perExercise, datasetPreviews };

  const files = fs.readdirSync(previewsDir, { withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.startsWith('.'))
    .map((f) => f.name)
    .sort(NATURAL_FRAME_COLLATOR.compare);

  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    if (!['.gif', '.png', '.mp4'].includes(ext)) continue;

    const url = `/previews/${encodeURIComponent(file)}`;
    const stem = path.basename(file, ext);
    const idMatch = /^(\d{4})$/.exec(stem);

    if (idMatch) {
      const id = idMatch[1];
      if (!perExercise.has(id)) perExercise.set(id, { gifs: [], pngs: [], mp4s: [] });
      const bucket = perExercise.get(id);
      if (ext === '.gif') bucket.gifs.push(url);
      else if (ext === '.png') bucket.pngs.push(url);
      else if (ext === '.mp4') bucket.mp4s.push(url);
    } else {
      const item = { name: file, url };
      if (ext === '.gif') datasetPreviews.gifs.push(item);
      else if (ext === '.png') datasetPreviews.pngs.push(item);
      else if (ext === '.mp4') datasetPreviews.mp4s.push(item);
    }
  }
  return { perExercise, datasetPreviews };
}

/**
 * Dynamically discover all exercises, SVGs, generated GIFs, preview media,
 * and muscle mappings directly from the repository filesystem.
 * @param {string} rootDir
 */
export function discoverCatalog(rootDir = DEFAULT_ROOT) {
  const rawCatalog = readJsonIfExists(path.join(rootDir, 'data', 'exercises.json')) || [];
  const datasetMeta = readJsonIfExists(path.join(rootDir, 'data', 'dataset.json')) || {};
  const muscleMapping = readJsonIfExists(path.join(rootDir, 'generated', 'exercise_muscle_mapping.json'));
  const previewSources = readJsonIfExists(path.join(rootDir, 'previews', 'sources.json'));

  const assetMedia = scanExerciseMediaDir(path.join(rootDir, 'assets'), '/assets');
  const generatedMedia = scanExerciseMediaDir(path.join(rootDir, 'generated'), '/generated');
  const { perExercise: previewById, datasetPreviews } = scanPreviewsDir(path.join(rootDir, 'previews'));

  const seenIds = new Set();
  const exercises = [];

  for (const raw of rawCatalog) {
    const id = String(raw.id);
    seenIds.add(id);

    const assets = assetMedia.get(id) || { svgs: [], gifs: [], pngs: [], mp4s: [] };
    const generated = generatedMedia.get(id) || { svgs: [], gifs: [], pngs: [], mp4s: [] };
    const exPreviews = previewById.get(id) || { gifs: [], pngs: [], mp4s: [] };

    const svgFrames = assets.svgs.length
      ? assets.svgs
      : (raw.animation?.frames || []).map((rel) => `/${String(rel).replace(/^\.?\//, '')}`);
    const gifUrl = generated.gifs[0] || assets.gifs[0] || null;
    const allPngs = [...assets.pngs, ...generated.pngs, ...exPreviews.pngs];
    const allMp4s = [...assets.mp4s, ...generated.mp4s, ...exPreviews.mp4s];
    const allPreviewGifs = [...exPreviews.gifs];

    exercises.push({
      id,
      name: raw.name || id,
      bodyPart: raw.bodyPart || 'general',
      equipment: raw.equipment || 'body weight',
      target: raw.target || 'general',
      secondaryMuscles: Array.isArray(raw.secondaryMuscles) ? raw.secondaryMuscles : [],
      movementPattern: raw.movementPattern || 'general',
      difficulty: deriveDifficulty(raw),
      instructions: Array.isArray(raw.instructions) ? raw.instructions : [],
      dataLicense: raw.dataLicense || 'MIT',
      mediaStatus: raw.mediaStatus || (svgFrames.length ? 'custom-svg' : 'instructions-only'),
      provenance: raw.animation?.provenance ? `/${raw.animation.provenance}` : null,
      animationLicense: raw.animation?.license || null,
      frameDurationMs: raw.animation?.frameDurationMs || 450,
      sequence: Array.isArray(raw.animation?.sequence) ? raw.animation.sequence : [0, 1, 2, 1],
      svgFrames,
      gifUrl,
      previews: {
        gifs: allPreviewGifs,
        pngs: allPngs,
        mp4s: allMp4s,
      },
      hasSvg: svgFrames.length > 0,
      hasGif: Boolean(gifUrl),
      hasPreviewMedia: allPreviewGifs.length > 0 || allPngs.length > 0 || allMp4s.length > 0,
    });
  }

  // Also include any asset or generated folders not listed in exercises.json
  const extraIds = new Set([...assetMedia.keys(), ...generatedMedia.keys(), ...previewById.keys()]);
  for (const id of Array.from(extraIds).sort(NATURAL_FRAME_COLLATOR.compare)) {
    if (seenIds.has(id)) continue;
    const assets = assetMedia.get(id) || { svgs: [], gifs: [], pngs: [], mp4s: [] };
    const generated = generatedMedia.get(id) || { svgs: [], gifs: [], pngs: [], mp4s: [] };
    const exPreviews = previewById.get(id) || { gifs: [], pngs: [], mp4s: [] };

    exercises.push({
      id,
      name: id.replace(/[_-]+/g, ' '),
      bodyPart: 'general',
      equipment: 'body weight',
      target: 'general',
      secondaryMuscles: [],
      movementPattern: 'general',
      difficulty: 'Beginner',
      instructions: [],
      dataLicense: 'MIT',
      mediaStatus: assets.svgs.length ? 'custom-svg' : (generated.gifs.length ? 'animated-gif' : 'instructions-only'),
      provenance: null,
      animationLicense: null,
      frameDurationMs: 450,
      sequence: [0, 1, 2, 1],
      svgFrames: assets.svgs,
      gifUrl: generated.gifs[0] || assets.gifs[0] || null,
      previews: {
        gifs: [...exPreviews.gifs],
        pngs: [...assets.pngs, ...generated.pngs, ...exPreviews.pngs],
        mp4s: [...assets.mp4s, ...generated.mp4s, ...exPreviews.mp4s],
      },
      hasSvg: assets.svgs.length > 0,
      hasGif: Boolean(generated.gifs[0] || assets.gifs[0]),
      hasPreviewMedia: exPreviews.gifs.length > 0 || assets.pngs.length > 0 || generated.pngs.length > 0 || exPreviews.pngs.length > 0 || assets.mp4s.length > 0 || generated.mp4s.length > 0 || exPreviews.mp4s.length > 0,
    });
  }

  const stats = {
    totalExercises: exercises.length,
    svgAnimatedCount: exercises.filter((e) => e.hasSvg).length,
    svgFrameCount: exercises.reduce((sum, e) => sum + e.svgFrames.length, 0),
    generatedGifCount: exercises.filter((e) => e.hasGif).length,
    perExercisePreviewCount: exercises.filter((e) => e.hasPreviewMedia).length,
    instructionsOnlyCount: exercises.filter((e) => !e.hasSvg && !e.hasGif && !e.hasPreviewMedia).length,
    datasetPreviewCount: datasetPreviews.gifs.length + datasetPreviews.pngs.length + datasetPreviews.mp4s.length,
  };

  return {
    generatedAt: new Date().toISOString(),
    dataset: datasetMeta,
    stats,
    datasetPreviews,
    previewSources,
    muscleMapping,
    exercises,
  };
}

/**
 * Resolve a URL pathname safely under an allowed workspace directory.
 * @param {string} rootDir
 * @param {string} reqPathname
 * @returns {string | null}
 */
function resolveStaticFile(rootDir, reqPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(reqPathname);
  } catch {
    return null;
  }

  const normalized = decoded === '/' ? '/frontend/index.html' : (decoded === '/frontend' || decoded === '/frontend/' ? '/frontend/index.html' : decoded);
  const allowedRoots = ['/frontend/', '/assets/', '/generated/', '/previews/', '/data/', '/provenance/'];
  if (!allowedRoots.some((prefix) => normalized.startsWith(prefix))) {
    return null;
  }

  const resolvedRoot = path.resolve(rootDir);
  const relative = normalized.slice(1).split('/').join(path.sep);
  const fullPath = path.resolve(resolvedRoot, relative);
  const rootWithSep = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
  if (!fullPath.startsWith(rootWithSep)) {
    return null;
  }
  return fullPath;
}

/**
 * Stream a static file with HTTP Range support (for MP4 video scrubbing).
 */
function serveFile(req, res, filePath) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const stat = fs.statSync(filePath);
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
}

/**
 * Create the local HTTP server for the exercise dataset viewer.
 * @param {string} rootDir
 */
export function createViewerServer(rootDir = DEFAULT_ROOT) {
  let cachedCatalogJson = null;

  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');

    if (reqUrl.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (reqUrl.pathname === '/api/catalog') {
      if (!cachedCatalogJson || reqUrl.searchParams.get('refresh') === '1') {
        cachedCatalogJson = JSON.stringify(discoverCatalog(rootDir));
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache',
      });
      res.end(cachedCatalogJson);
      return;
    }

    const filePath = resolveStaticFile(rootDir, reqUrl.pathname);
    if (!filePath) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }
    serveFile(req, res, filePath);
  });
}

function parsePort() {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.PORT);
  return Number.isInteger(envPort) && envPort > 0 ? envPort : 8000;
}

const isMainModule = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMainModule) {
  const port = parsePort();
  const host = process.env.HOST || '127.0.0.1';
  const server = createViewerServer(DEFAULT_ROOT);
  server.listen(port, host, () => {
    console.log(`Flow Exercise Dataset Viewer running at http://${host}:${port}/`);
  });
}
