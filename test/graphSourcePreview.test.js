const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { readGraphSourcePreview } = require('../out/graphSourcePreview');

async function run() {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'codegraph-preview-test-'));
  const root = path.join(fixture, 'workspace');
  try {
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, 'sample.ts'), Array.from({length:20}, (_, i) => `line ${i + 1}`).join('\n'));
    const snippet = await readGraphSourcePreview(root, 'sample.ts', 10);
    assert.match(snippet, /> 10  line 10/);
    assert.equal(snippet.split('\n').length, 8);
    assert.doesNotMatch(snippet, /line 20/);
    await fs.writeFile(path.join(root, 'large.ts'), 'x'.repeat(256 * 1024 + 1));
    await assert.rejects(readGraphSourcePreview(root, 'large.ts'), /256 KiB/);
    await fs.writeFile(path.join(root, 'binary.dat'), Buffer.from([0, 1, 2]));
    await assert.rejects(readGraphSourcePreview(root, 'binary.dat'), /binary/);
    await fs.writeFile(path.join(fixture, 'outside.ts'), 'private');
    await assert.rejects(readGraphSourcePreview(root, '../outside.ts'), /inside this workspace/);
    await assert.rejects(readGraphSourcePreview(root, path.join(fixture, 'outside.ts')), /inside this workspace/);
    await assert.rejects(readGraphSourcePreview(root, 'missing.ts'), /ENOENT/);
  } finally {
    assert.ok(fixture.startsWith(path.join(os.tmpdir(), 'codegraph-preview-test-')));
    await fs.rm(fixture, {recursive:true, force:true});
  }
}
run().then(() => console.log('graphSourcePreview tests passed')).catch(error => { console.error(error); process.exitCode = 1; });
