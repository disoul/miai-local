#!/usr/bin/env node
// Packages the built app (dist/) as desktop applications that need no server, no port and no network:
//
//   node desktop/package.mjs                       every target below
//   node desktop/package.mjs linux-x64 win32-x64   only these
//
// Output: release/Miai-Local-Web-<platform>-<arch>/ and an archive of each beside it (.tar.gz, .zip for Windows).
// Each is Electron (its prebuilt runtime, fetched once and cached by @electron/get) with desktop/main.cjs and the
// whole dist/ inside. All targets are built from this machine; nothing is compiled.
import { packager } from '@electron/packager';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const dist = path.join(root, 'dist');
const release = path.join(root, 'release');
const stage = path.join(here, '.stage');
const manifest = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
const electronVersion = createRequire(import.meta.url)('electron/package.json').version;

const ALL = ['linux-x64', 'win32-x64', 'darwin-arm64', 'darwin-x64'];
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
for (const target of targets) {
  if (!/^(linux|win32|darwin)-(x64|arm64)$/.test(target)) {
    console.error(`Unknown target ${target}. Targets look like: ${ALL.join(', ')}, linux-arm64, win32-arm64.`);
    process.exit(1);
  }
}
if (!fs.existsSync(path.join(dist, 'index.html')) || !fs.existsSync(path.join(dist, 'models'))) {
  console.error('No built app at dist/. Run "npm run build" first.');
  process.exit(1);
}

// What goes into the application: the shell's two scripts, its manifest without the build tools, and the build.
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const file of ['main.cjs', 'preload.cjs']) fs.copyFileSync(path.join(here, file), path.join(stage, file));
const { devDependencies: _tools, scripts: _scripts, ...shipped } = manifest;
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(shipped, null, 2));
fs.symlinkSync(dist, path.join(stage, 'dist'), 'dir'); // followed when the application is assembled

/** A macOS icon file holding the app's 512-pixel icon (one `ic09` entry: a PNG as it is). */
function icns(png) {
  const data = fs.readFileSync(png);
  const out = Buffer.alloc(16 + data.length);
  out.write('icns', 0, 'ascii');
  out.writeUInt32BE(out.length, 4);
  out.write('ic09', 8, 'ascii');
  out.writeUInt32BE(8 + data.length, 12);
  data.copy(out, 16);
  const file = path.join(stage, '..', '.icon.icns');
  fs.writeFileSync(file, out);
  return file;
}

const icons = {
  win32: path.join(dist, 'media/riichi/favicon.ico'),
  darwin: icns(path.join(dist, 'media/riichi/icon-512.png')),
};

/** Where the open-source `rcodesign` is, if it is installed (scripts/toolchain.sh fetches it): it signs macOS
 *  bundles from any system. */
function rcodesign() {
  const local = path.join(root, '.toolchain/rcodesign/rcodesign');
  if (fs.existsSync(local)) return local;
  try {
    return execFileSync('which', ['rcodesign'], { encoding: 'utf8' }).trim() || null;
  } catch {
    return null;
  }
}

const KEPT_LOCALES = new Set(['en-US', 'zh-CN', 'zh-TW', 'ja']);

function megabytes(file) {
  return `${(fs.statSync(file).size / 2 ** 20).toFixed(0)} MB`;
}

for (const target of targets) {
  const [platform, arch] = target.split('-');
  const [made] = await packager({
    dir: stage, out: release, overwrite: true, platform, arch, electronVersion,
    name: manifest.productName, executableName: manifest.name,
    asar: false, prune: false, quiet: true,
    icon: icons[platform],
    appBundleId: 'local.miai.localweb', appCategoryType: 'public.app-category.board-games',
    appCopyright: 'Interface, engine and models © 2026 nanomena (Miai Mahjong). See NOTICE.txt.',
    win32metadata: { CompanyName: 'Miai Local Web', FileDescription: manifest.productName, ProductName: manifest.productName },
  });
  const folder = path.join(release, `Miai-Local-Web-${platform}-${arch}`);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.renameSync(made, folder);
  fs.copyFileSync(path.join(dist, 'NOTICE.txt'), path.join(folder, 'NOTICE.txt'));

  if (platform !== 'darwin') {
    // The interface languages the app has, and English: the runtime's other translations stay out.
    const locales = path.join(folder, 'locales');
    for (const file of fs.readdirSync(locales)) {
      if (!KEPT_LOCALES.has(path.basename(file, '.pak'))) fs.rmSync(path.join(locales, file));
    }
  }
  if (platform === 'linux') {
    // Chromium's sandbox needs unprivileged user namespaces (or its helper installed setuid root). Where the system
    // forbids them (Ubuntu 23.10 and later do by default), the launcher starts the app without that sandbox: the
    // app shows only its own packaged pages and refuses every network request.
    fs.writeFileSync(path.join(folder, 'run.sh'), `#!/bin/sh
# Starts Miai Local Web. Use this rather than the binary itself on systems that restrict user namespaces.
here=$(dirname "$(readlink -f "$0")")
restricted=$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)
allowed=$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)
if [ "$restricted" = "1" ] || [ "$allowed" = "0" ]; then
  exec "$here/${manifest.name}" --no-sandbox "$@"
fi
exec "$here/${manifest.name}" "$@"
`, { mode: 0o755 });
  }
  let signed = '';
  if (platform === 'darwin') {
    // A macOS application must carry a signature that matches its contents (on Apple silicon it does not start
    // otherwise). An ad-hoc one, which names nobody, is enough to run it.
    const tool = rcodesign();
    const bundle = path.join(folder, `${manifest.productName}.app`);
    if (tool !== null) {
      execFileSync(tool, ['sign', bundle], { stdio: ['ignore', 'ignore', 'inherit'] });
      signed = ', ad-hoc signed';
    } else {
      signed = ', NOT signed (install rcodesign with scripts/toolchain.sh, or sign on a Mac: codesign --force --deep -s - "Miai Local Web.app")';
    }
  }

  const base = path.basename(folder);
  const archive = path.join(release, platform === 'win32' ? `${base}.zip` : `${base}.tar.gz`);
  fs.rmSync(archive, { force: true });
  if (platform === 'win32') execFileSync('zip', ['-qr', archive, base], { cwd: release });
  else execFileSync('tar', ['-czf', archive, base], { cwd: release });
  console.log(`${target}: ${path.relative(root, archive)} (${megabytes(archive)})${signed}`);
}
fs.rmSync(stage, { recursive: true, force: true });
fs.rmSync(path.join(here, '.icon.icns'), { force: true });
