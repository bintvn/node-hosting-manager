import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const packageString = await readFile('package.json', 'utf-8');
const packageObject = JSON.parse(packageString);
const { version } = packageObject;
packageObject.name = 'node-hosting-manager';

delete packageObject.scripts;

const packageReleaseDirPath = resolve(`release/v${version}`);

await rm(packageReleaseDirPath, { force: true, recursive: true });
await mkdir(packageReleaseDirPath, { recursive: true });

await Promise.all([
  writeFile(
    join(packageReleaseDirPath, 'package.json'),
    `${JSON.stringify(packageObject, null, 2)}\n`,
    'utf-8',
  ),
  cp('dist', join(packageReleaseDirPath, 'dist'), { recursive: true }),
  cp('public', join(packageReleaseDirPath, 'public'), { recursive: true }),
  copyFile('LICENSE', join(packageReleaseDirPath, 'LICENSE')),
  copyFile('CHANGELOG.md', join(packageReleaseDirPath, 'CHANGELOG.md')),
  copyFile('README.md', join(packageReleaseDirPath, 'README.md')),
]);

const isWin = process.platform === 'win32';
const cmd = isWin ? 'cmd.exe' : 'npm';
const args = isWin ? ['/d', '/s', '/c', 'npm pack'] : ['pack'];

const { stdout } = await execFileAsync(cmd, args, {
  cwd: packageReleaseDirPath,
});

console.log(`Packed: ${join(packageReleaseDirPath, stdout.trim())}`);
