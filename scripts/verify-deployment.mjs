import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const manifestArg = args.find(value => !value.startsWith('--'));
const urlIndex = args.indexOf('--url');
const urlOverride = urlIndex >= 0 ? args[urlIndex + 1] : null;
const manifestPath = path.resolve(root, manifestArg || '');
if (!manifestArg || !manifestPath.startsWith(`${root}${path.sep}`)) {
  console.error('Usage: npm run release:verify-deployment -- release/baselines/<version>.json [--url https://preview.example/]');
  console.error('Without --url, verifies the manifest deploymentUrl and, when recorded, its legacyDeploymentUrl.');
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
// Production and the legacy address (same commit) are both production surfaces after the domain move.
const bases = (urlOverride ? [urlOverride]
  : [manifest.release.deploymentUrl, manifest.release.legacyDeploymentUrl].filter(Boolean)).map(url => new URL(url));
if (bases.some(base => base.protocol !== 'https:')) throw new Error('Deployment verification requires HTTPS');
const failures = [];
let verified = 0;

async function verify(base, file, expected) {
  const url = new URL(file, base);
  url.searchParams.set('release-verify', manifest.release.candidateCommit);
  const response = await fetch(url, { cache: 'no-store', headers: { 'cache-control': 'no-cache' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== expected.bytes) throw new Error(`size ${bytes.length}, expected ${expected.bytes}`);
  if (hash !== expected.sha256) throw new Error(`sha256 ${hash}, expected ${expected.sha256}`);
}

for (const base of bases) {
  for (const [file, expected] of Object.entries(manifest.assets)) {
    try {
      await verify(base, file, expected);
      verified += 1;
      console.log(`PASS  ${new URL(file, base).href}`);
    } catch (error) {
      failures.push({ file, base: base.href, error: error.message });
      console.error(`FAIL  ${new URL(file, base).href} — ${error.message}`);
    }
  }
}

if (failures.length) {
  console.error(`\nDEPLOYMENT VERIFICATION FAILED: ${failures.length} of ${Object.keys(manifest.assets).length * bases.length} asset checks`);
  process.exitCode = 1;
} else {
  console.log(`\nDEPLOYMENT VERIFIED: ${verified} assets match ${manifest.release.candidateCommit}`);
}
