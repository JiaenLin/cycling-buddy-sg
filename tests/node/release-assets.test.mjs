import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { releaseAssetsAtCommit } from '../../scripts/release-manifest.mjs';
import { ROOT, readShellContract } from '../../scripts/verify.mjs';

const readJson = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const gitShow = spec => execFileSync('git', ['-C', ROOT, 'show', spec], { encoding: 'utf8' });
const hasCommit = commit => {
  try {
    execFileSync('git', ['-C', ROOT, 'cat-file', '-e', `${commit}^{commit}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

test('production health derives expectations from the release commit, not a pinned baseline', () => {
  const reliability = readJson('release/reliability-objectives.json');
  assert.equal(reliability.expectedAssets.source, 'production-branch');
  assert.equal('referenceRelease' in reliability, false);
  const head = releaseAssetsAtCommit('HEAD');
  assert.equal(head.id, readShellContract(gitShow('HEAD:sw.js')).version);
  assert.match(head.commit, /^[0-9a-f]{40}$/);
  for (const file of ['sw.js', 'index.html', 'app.js', 'data/graph.json', 'data/closures.meta.json']) {
    assert.match(head.assets[file]?.sha256 || '', /^[0-9a-f]{64}$/, `${file} must be in the derived manifest`);
  }
  assert.ok(Object.keys(head.assets).length >= reliability.objectives.requiredAssets.minimumAvailable,
    'derived manifest must meet the required-asset floor');
});

const v21 = readJson('release/baselines/cbsg-v21.json');
test('commit-derived assets reproduce the approved cbsg-v21 manifest exactly', {
  skip: hasCommit(v21.release.candidateCommit) ? false : 'v21 commit is not in this shallow checkout'
}, () => {
  const derived = releaseAssetsAtCommit(v21.release.candidateCommit);
  assert.equal(derived.id, v21.release.id);
  assert.deepEqual(derived.assets, v21.assets);
});
