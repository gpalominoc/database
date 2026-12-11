import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSite } from './build-mongodb-pages.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mongodb-pages-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const workshop = path.join(root, 'search-using-mongodb-api');
  function write(relative, text) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  write('search-using-mongodb-api/introduction/introduction.md', '# Introduction\n\n![Example](images/example.svg)\n');
  write('search-using-mongodb-api/introduction/images/example.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
  for (const variant of ['tenancy', 'sandbox']) {
    write(`search-using-mongodb-api/workshops/${variant}/index.html`, '<html>Workshop loader</html>');
    write(`search-using-mongodb-api/workshops/${variant}/manifest.json`, JSON.stringify({ workshoptitle: 'Movie search', tutorials: [{ filename: '../../introduction/introduction.md' }, { filename: 'https://example.com/help.md' }] }));
  }
  return { root, workshop, write, outputDir: path.join(root, '_site') };
}

test('publishes both variants, raw Markdown, and shared images, but not the rest of the repository', t => {
  const f = fixture(t);
  f.write('another-workshop/large.zip', 'not part of this preview');
  f.write('README.md', 'not the landing page');
  f.write('search-using-mongodb-api/.env', 'private fixture value');
  f.write('search-using-mongodb-api/VALIDATION-RESULT.md', 'private QA report');
  const result = buildSite({ repositoryRoot: f.root, outputDir: f.outputDir });
  assert.equal(result.variants.length, 2);
  assert.deepEqual(fs.readdirSync(f.outputDir).sort(), ['.nojekyll', 'index.html', 'search-using-mongodb-api']);
  for (const variant of ['tenancy', 'sandbox']) {
    assert.ok(fs.existsSync(path.join(f.outputDir, 'search-using-mongodb-api/workshops', variant, 'index.html')));
    assert.match(fs.readFileSync(path.join(f.outputDir, 'index.html'), 'utf8'), new RegExp(`workshops/${variant}/`));
  }
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'search-using-mongodb-api/introduction/introduction.md'), 'utf8'), '# Introduction\n\n![Example](images/example.svg)\n');
  assert.ok(fs.existsSync(path.join(f.outputDir, 'search-using-mongodb-api/introduction/images/example.svg')));
  assert.equal(fs.existsSync(path.join(f.outputDir, 'search-using-mongodb-api/.env')), false);
  assert.equal(fs.existsSync(path.join(f.outputDir, 'search-using-mongodb-api/VALIDATION-RESULT.md')), false);
});

test('fails when either variant is missing', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.workshop, 'workshops/sandbox/manifest.json'));
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Missing sandbox\/manifest.json/);
});

test('fails when a manifest references a missing lab', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.workshop, 'introduction/introduction.md'));
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Missing workshop file/);
});

test('fails when a referenced image is missing', t => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.workshop, 'introduction/images/example.svg'));
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Missing workshop file/);
});

test('rejects manifest references outside the workshop', t => {
  const f = fixture(t);
  f.write('outside.md', 'not a workshop file');
  f.write('search-using-mongodb-api/workshops/tenancy/manifest.json', JSON.stringify({ tutorials: [{ filename: '../../../outside.md' }] }));
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Reference escapes/);
});

test('does not overwrite an existing populated output directory', t => {
  const f = fixture(t);
  f.write('_site/keep.txt', 'existing content');
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /must be empty/);
  assert.equal(fs.readFileSync(path.join(f.outputDir, 'keep.txt'), 'utf8'), 'existing content');
});

test('rejects model downloads and other unsupported build assets', t => {
  const f = fixture(t);
  f.write('search-using-mongodb-api/model.onnx', 'model fixture');
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Unsupported preview asset/);
});

test('rejects an output directory inside the workshop or at the repository root', t => {
  const f = fixture(t);
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: path.join(f.workshop, '_site') }), /Output must be separate/);
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.root }), /Output must be separate/);
});

test('enforces the scoped artifact size limit before writing the site', t => {
  const f = fixture(t);
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir, maxSiteBytes: 1 }), /exceeds/);
  assert.equal(fs.existsSync(f.outputDir), false);
});

test('rejects symbolic links in the published workshop', { skip: process.platform === 'win32' }, t => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.workshop, 'introduction/introduction.md'), path.join(f.workshop, 'linked.md'));
  assert.throws(() => buildSite({ repositoryRoot: f.root, outputDir: f.outputDir }), /Symbolic links/);
});
