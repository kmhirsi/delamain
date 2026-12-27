import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const PKG_ROOT = path.resolve(import.meta.dirname, '..');
const NAME = '@kmhirsi/delamain';
const HOME = 'https://github.com/kmhirsi/delamain';
const REGISTRY = 'https://registry.npmjs.org';
const DESC = 'Web UI that plans, builds and reviews features with agents';
const TRIES = 120;
const WAIT_MS = 10_000;

export const FORMULA = 'Formula/delamain.rb';
export const MANIFEST = 'bucket/delamain.json';

export const tarballOf = (version) => `${REGISTRY}/${NAME}/-/delamain-${version}.tgz`;

export const formulaOf = ({ version, sha256 }) => `class Delamain < Formula
  desc "${DESC}"
  homepage "${HOME}"
  url "${tarballOf(version)}"
  sha256 "${sha256}"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/delamain --version")
  end
end
`;

const NEEDS_NODE =
  "if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw 'Delamain needs Node.js 22 or later: scoop install nodejs-lts' }";

export function manifestOf({ version, sha256 }) {
  const manifest = {
    version,
    description: DESC,
    homepage: HOME,
    license: 'MIT',
    suggest: { 'Node.js': 'nodejs-lts' },
    url: tarballOf(version),
    hash: sha256,
    extract_dir: 'package',
    installer: {
      script: [
        NEEDS_NODE,
        'npm install --prefix "$dir" --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund | Out-Host',
        "if ($LASTEXITCODE -ne 0) { throw 'npm could not install what Delamain needs' }",
        String.raw`Set-Content -Path "$dir\delamain.cmd" -Encoding ascii -Value '@node "%~dp0bin\cli.mjs" %*'`,
      ],
    },
    bin: 'delamain.cmd',
    checkver: { url: `${REGISTRY}/${NAME}/latest`, jsonpath: '$.version' },
    autoupdate: { url: tarballOf('$version') },
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

async function download(url, { fetch: get, wait, tries }) {
  const answer = await get(url).catch((error) => ({ ok: false, status: error.message }));
  if (answer.ok) {
    return Buffer.from(await answer.arrayBuffer());
  }
  if (tries <= 1) {
    throw new Error(`${url}: ${answer.status}`);
  }
  await wait(WAIT_MS);
  return download(url, { fetch: get, wait, tries: tries - 1 });
}

export async function writePackages({
  version,
  root = PKG_ROOT,
  fetch: get = globalThis.fetch,
  wait = sleep,
  tries = TRIES,
}) {
  const bytes = await download(tarballOf(version), { fetch: get, wait, tries });
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  for (const [file, text] of [
    [FORMULA, formulaOf({ version, sha256 })],
    [MANIFEST, manifestOf({ version, sha256 })],
  ]) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  return sha256;
}

if (process.argv[1] === import.meta.filename) {
  const { version } = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
  console.log(`${version} ${await writePackages({ version: process.argv[2] ?? version })}`);
}
