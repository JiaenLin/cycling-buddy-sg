import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'release/data-sources.json'), 'utf8'));
const sha256 = file => createHash('sha256').update(fs.readFileSync(path.join(ROOT, file))).digest('hex');
const problems = [];

for (const name of ['pcn', 'cpn', 'rail']) {
  const source = lock.sources[name];
  const output = `data/${name}.lines.geojson`;
  const actual = sha256(output);
  if (actual !== source.productionSha256) problems.push(`${output}: ${actual} != locked ${source.productionSha256}`);
  if (!/^https:\/\//.test(source.page)) problems.push(`${name}: HTTPS source page missing`);
  if (!source.delta) problems.push(`${name}: source delta explanation missing`);
}

// Derived OSM layers built outside the normaliser (Overpass snapshots) are hash-locked too, so a
// changed file cannot ship without a reviewed lock update and its freshness/review record.
for (const name of ['mtb']) {
  const entry = lock[name];
  const output = `data/${name}.lines.geojson`;
  if (!entry?.productionSha256) { problems.push(`${name}: productionSha256 lock missing`); continue; }
  const actual = sha256(output);
  if (actual !== entry.productionSha256) problems.push(`${output}: ${actual} != locked ${entry.productionSha256}`);
  if (!/ODbL/.test(entry.licence || '')) problems.push(`${name}: ODbL licence missing`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.reviewedOn || '') || !entry.review) problems.push(`${name}: review record missing`);
  if (!lock.freshness?.sources?.[name]?.capturedOn) problems.push(`${name}: freshness entry missing`);
}

if (lock.transform.implementation !== 'build/network-normalizer.mjs'
    || !fs.existsSync(path.join(ROOT, lock.transform.implementation))) {
  problems.push('network transform implementation is missing');
}
if (!/Never copy/.test(lock.adoptionRule)) problems.push('manual source-adoption safety rule is missing');

if (problems.length) {
  problems.forEach(problem => console.error(`FAIL  ${problem}`));
  console.error(`\nDATA REPRODUCIBILITY FAILED: ${problems.length} issue(s)`);
  process.exitCode = 1;
} else {
  console.log('DATA REPRODUCIBILITY PASSED: production hashes (PCN, CPN, Rail, MTB), source identities, licences, transforms and deltas are locked');
}
