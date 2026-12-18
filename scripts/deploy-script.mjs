// Builds the scheduled script and uploads it to your Apps Script project with clasp, then points
// the web app at the new code (same address every time). Run with `npm run deploy:script`.
// One-time setup is in the README under "Rules on a schedule".
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const CONFIG = '.clasp.json';
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const capture = (cmd) => execSync(cmd, { stdio: ['inherit', 'pipe', 'inherit'] }).toString();

if (!existsSync(CONFIG)) {
  console.error(
    `No ${CONFIG} yet. Create it with your script's ID (Apps Script → Project Settings → IDs):\n` +
      `  { "scriptId": "<script ID>", "rootDir": "dist-script" }\n` +
      'and run `npx clasp login` once. See the README, "Rules on a schedule".',
  );
  process.exit(1);
}
const config = JSON.parse(readFileSync(CONFIG, 'utf8'));
if (config.rootDir !== 'dist-script') {
  console.error(`${CONFIG} must have "rootDir": "dist-script", or clasp would upload the wrong files.`);
  process.exit(1);
}

run('npm run build:script');
// --force: the manifest (permissions, web app settings) comes from this repo too.
run('npx clasp push --force');

let commit = 'local build';
try {
  commit = capture('git rev-parse --short HEAD').trim();
} catch {}
const description = `YTailor ${commit}`;

let id = config.deploymentId;
if (id) {
  process.stdout.write(capture(`npx clasp update-deployment ${id} --description "${description}"`));
} else {
  const out = capture(`npx clasp create-deployment --description "${description}"`);
  process.stdout.write(out);
  id = out.match(/AKfyc[\w-]+/)?.[0];
  if (!id) {
    console.error('Could not find the new deployment ID above. Add it to .clasp.json as "deploymentId".');
    process.exit(1);
  }
  // Remembered so later deploys update this deployment and the address stays the same.
  writeFileSync(CONFIG, JSON.stringify({ ...config, deploymentId: id }, null, 2) + '\n');
}

console.log(`\nWeb app address: https://script.google.com/macros/s/${id}/exec`);
