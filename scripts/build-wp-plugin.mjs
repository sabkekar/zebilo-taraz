import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const pluginDir = path.join(rootDir, 'wordpress-plugin', 'taraz-wc-manager');
const assetsDir = path.join(pluginDir, 'assets');
const outZipDir = path.join(rootDir, 'dist-wp');
const zipPath = path.join(outZipDir, 'taraz-wc-manager.zip');

if (!fs.existsSync(path.join(pluginDir, 'taraz-wc-manager.php'))) {
  console.error('Missing wordpress-plugin/taraz-wc-manager/taraz-wc-manager.php');
  process.exit(1);
}

console.log('1) Building Taraz React bundle for WordPress plugin...');
execSync('npx vite build --outDir wordpress-plugin/taraz-wc-manager/assets --emptyOutDir', {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_WP_PLUGIN: 'true',
  },
});

if (!fs.existsSync(path.join(assetsDir, 'index.html'))) {
  console.error('Build finished but assets/index.html was not generated.');
  process.exit(1);
}

const attachmentDir = path.join(assetsDir, 'assets', 'aistudio');
if (fs.existsSync(attachmentDir)) {
  fs.rmSync(attachmentDir, { recursive: true, force: true });
}

console.log('2) Packaging taraz-wc-manager.zip...');
fs.mkdirSync(outZipDir, { recursive: true });
if (fs.existsSync(zipPath)) {
  fs.rmSync(zipPath, { force: true });
}

execSync(
  `python3 -c "import os, zipfile; src='${pluginDir.replace(/\\/g, '/')}'; dst='${zipPath.replace(/\\/g, '/')}'; z=zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED); [z.write(os.path.join(r,f), os.path.join('taraz-wc-manager', os.path.relpath(os.path.join(r,f), src))) for r,_,fs in os.walk(src) for f in fs]; z.close()"`,
  { stdio: 'inherit' },
);

const stats = fs.statSync(zipPath);
console.log(`Done! Created ${zipPath} (${(stats.size / 1024).toFixed(1)} KB)`);
