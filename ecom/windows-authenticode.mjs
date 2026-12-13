import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const publisher = 'Suzhou Guance Consulting Co., Ltd.';
const initialThumbprint = '633B725D850DEE973C9A1BCA8EC805AE2E054DCC';
const timestampServer = 'http://time.certum.pl';

function executable() {
  const root = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const versions = fs.existsSync(root) ? fs.readdirSync(root).filter(name => /^\d+(\.\d+){3}$/.test(name)) : [];
  const sdk = versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map(version => path.join(root, version, 'x64', 'signtool.exe')).find(file => fs.existsSync(file));
  if (!sdk) throw new Error('Install Windows SDK Signing Tools on the signing machine.');
  return sdk;
}

function inspect(file) {
  const command = [
    "$ErrorActionPreference='Stop'",
    "$s=Get-AuthenticodeSignature -LiteralPath $env:LUMYNE_SIGNING_ARTIFACT",
    "if($s.Status -ne 'Valid' -or !$s.TimeStamperCertificate -or !$s.SignerCertificate) { exit 1 }",
    "$c=$s.SignerCertificate",
    "[Console]::WriteLine(($c.GetNameInfo('SimpleName',$false) + '|' + $c.Thumbprint))",
  ].join('; ');
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8', timeout: 120_000, windowsHide: true, env: { ...process.env, LUMYNE_SIGNING_ARTIFACT: file },
  }).trim();
}

export function verifyWindowsRelease(file) {
  if (process.platform !== 'win32') throw new Error('Verify Windows Authenticode on the Windows signing machine.');
  file = path.resolve(file);
  execFileSync(executable(), ['verify', '/pa', '/tw', file], { stdio: 'inherit', timeout: 120_000, windowsHide: true });
  const [name, thumbprint] = inspect(file).split('|');
  if (name !== publisher || !/^[0-9A-F]{40}$/i.test(thumbprint)) {
    throw new Error('Unexpected Windows release publisher: ' + name);
  }
  return thumbprint;
}

export function signWindowsRelease(files) {
  if (process.platform !== 'win32') throw new Error('Sign Windows releases on the Windows signing machine.');
  const thumbprint = (process.env.LUMYNE_WINDOWS_CERT_THUMBPRINT || initialThumbprint).toUpperCase();
  if (!/^[0-9A-F]{40}$/.test(thumbprint)) throw new Error('Invalid code signing certificate thumbprint.');
  const sdk = executable();
  const pending = [];
  for (const file of new Set(files.map(file => path.resolve(file)))) {
    // A valid signature of the selected identity makes retries idempotent.
    let existing;
    try { existing = inspect(file); } catch (error) {
      if (error.status !== 1) throw error;
    }
    if (existing === publisher + '|' + thumbprint) verifyWindowsRelease(file);
    else pending.push(file);
  }
  while (pending.length) {
    const group = pending.splice(0, 12);
    execFileSync(sdk, ['sign', '/sha1', thumbprint, '/fd', 'SHA256', '/tr', timestampServer, '/td', 'SHA256', ...group], {
      stdio: 'inherit', timeout: 300_000, windowsHide: true,
    });
    for (const file of group) {
      if (verifyWindowsRelease(file) !== thumbprint) throw new Error('Unexpected signing certificate for ' + file);
    }
  }
}

export function signForElectronBuilder({ path: file }) {
  signWindowsRelease([file]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode, ...files] = process.argv.slice(2);
  if (!files.length || !['sign', 'verify'].includes(mode)) throw new Error('Use sign|verify <Windows release file> ...');
  if (mode === 'sign') signWindowsRelease(files);
  else files.forEach(verifyWindowsRelease);
}
