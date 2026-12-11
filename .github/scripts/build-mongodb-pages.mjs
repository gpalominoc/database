import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const workshopName = 'search-using-mongodb-api';
const variants = ['tenancy', 'sandbox'];
const publishExtensions = new Set(['.html', '.json', '.md', '.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp', '.css', '.js', '.txt', '.pdf', '.csv']);
const privateFiles = new Set(['validation-result.md', 'traceability.md', 'workshop-details.md']);
const defaultRepository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function inside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function requireLocalFile(workshopRoot, referringFile, reference) {
  const resolved = path.resolve(path.dirname(referringFile), reference);
  if (!inside(workshopRoot, resolved)) throw new Error(`Reference escapes the workshop: ${reference}`);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error(`Missing workshop file: ${reference}`);
  return resolved;
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));

export function buildSite({ repositoryRoot = defaultRepository, outputDir = path.join(repositoryRoot, '_site'), maxSiteBytes = 100 * 1024 * 1024 } = {}) {
  repositoryRoot = path.resolve(repositoryRoot);
  outputDir = path.resolve(outputDir);
  const workshopRoot = path.join(repositoryRoot, workshopName);
  if (inside(outputDir, workshopRoot) || inside(workshopRoot, outputDir)) throw new Error('Output must be separate from the workshop source and repository root');
  if (fs.existsSync(outputDir) && fs.readdirSync(outputDir).length) throw new Error('Output directory must be empty; no existing content will be deleted');

  const files = [];
  function collect(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || privateFiles.has(entry.name.toLowerCase())) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error('Symbolic links are not allowed in the Pages artifact');
      if (entry.isDirectory()) collect(absolute);
      else if (entry.isFile()) {
        if (!publishExtensions.has(path.extname(entry.name).toLowerCase())) throw new Error(`Unsupported preview asset: ${entry.name}`);
        files.push({ absolute, relative: path.relative(repositoryRoot, absolute), bytes: fs.statSync(absolute).size });
      }
    }
  }
  collect(workshopRoot);
  const publishedPaths = new Set(files.map(file => file.absolute));
  const variantManifests = {};
  for (const variant of variants) {
    const variantRoot = path.join(workshopRoot, 'workshops', variant);
    for (const entry of ['index.html', 'manifest.json']) {
      if (!publishedPaths.has(path.join(variantRoot, entry))) throw new Error(`Missing ${variant}/${entry}`);
    }
    const manifestFile = path.join(variantRoot, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    if (!Array.isArray(manifest.tutorials) || !manifest.tutorials.length) throw new Error(`No tutorials in ${variant} manifest`);
    for (const tutorial of manifest.tutorials) {
      if (typeof tutorial.filename !== 'string') throw new Error(`Missing tutorial filename in ${variant}`);
      if (tutorial.filename.startsWith('https://')) continue;
      const local = requireLocalFile(workshopRoot, manifestFile, tutorial.filename);
      if (!publishedPaths.has(local)) throw new Error(`Tutorial is excluded from publication: ${tutorial.filename}`);
    }
    variantManifests[variant] = manifest;
  }
  for (const file of files.filter(file => file.relative.endsWith('.md'))) {
    const markdown = fs.readFileSync(file.absolute, 'utf8');
    for (const match of markdown.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) {
      if (!match[1].trim()) throw new Error(`Missing image alt text in ${file.relative}`);
      if (match[2].startsWith('https://')) continue;
      const local = requireLocalFile(workshopRoot, file.absolute, match[2]);
      if (!publishedPaths.has(local)) throw new Error(`Image is excluded from publication: ${match[2]}`);
    }
  }

  const title = escapeHtml(variantManifests.tenancy.workshoptitle);
  const landing = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body>
  <h1>${title}</h1>
  <p>Choose the environment you will use for the workshop.</p>
  <ul>
    <li><a href="${workshopName}/workshops/tenancy/">Use your OCI tenancy</a></li>
    <li><a href="${workshopName}/workshops/sandbox/">Use a LiveLabs Sandbox</a></li>
  </ul>
  <p>Workshop preview published from <a href="https://github.com/gpalominoc/database">gpalominoc/database</a>.</p>
</body>
</html>
`;
  const totalBytes = files.reduce((sum, file) => sum + file.bytes, 0) + Buffer.byteLength(landing);
  if (totalBytes > maxSiteBytes) throw new Error(`Pages artifact exceeds the ${maxSiteBytes}-byte preview limit; publish only this workshop and its assets`);
  fs.mkdirSync(outputDir, { recursive: true });
  for (const file of files) {
    const destination = path.join(outputDir, file.relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file.absolute, destination);
  }
  fs.writeFileSync(path.join(outputDir, 'index.html'), landing);
  fs.writeFileSync(path.join(outputDir, '.nojekyll'), '');
  return { files: files.length + 2, bytes: totalBytes, variants: variants.map(variant => `${workshopName}/workshops/${variant}/`) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(buildSite({ outputDir: process.argv[2] || path.join(defaultRepository, '_site') }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
