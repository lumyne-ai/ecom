import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {sha256, validateWindowsRelease} from './windows-release-contract.mjs';
import {verifyWindowsRelease, signWindowsRelease} from './windows-authenticode.mjs';

export function releaseSource(record) {
  validateWindowsRelease(record);
  const fields = {Version:record.version, Revision:record.sourceRevision, Archive:record.archiveSha256,
    Exe:record.exeSha256, Framework:record.frameworkSha256, Updater:record.updaterSha256};
  if (!/^[a-f0-9]{40}$/.test(fields.Revision) ||
      [fields.Archive,fields.Exe,fields.Framework,fields.Updater].some(hash => !/^[a-f0-9]{64}$/.test(hash)))
    throw new Error('Invalid installation payload identity');
  return '[assembly:System.Reflection.AssemblyTitle("Ecom Setup")]\n' +
    '[assembly:System.Reflection.AssemblyVersion("' + fields.Version + '.0")]\n' +
    'namespace EcomSetup { internal static class Release {\n' +
    Object.entries(fields).map(([name,value]) => 'internal const string '+name+' = '+JSON.stringify(value)+';').join('\n') +
    '\n} }\n';
}

export function websiteInstallerName(record) {
  return 'Ecom-' + validateWindowsRelease(record).version + '-windows-x64.exe';
}

export async function buildWebsiteInstaller(sourceRoot, source, output, record) {
  const constants = releaseSource(record);
  if (fs.statSync(source).size !== record.archiveBytes || await sha256(source) !== record.archiveSha256 ||
      verifyWindowsRelease(source) !== record.authenticode.thumbprint)
    throw new Error('Unexpected signed installer');
  const installer = websiteInstallerName(record);
  const target = path.join(output, installer);
  if (fs.existsSync(target)) throw new Error('Installer already exists');
  const work = fs.mkdtempSync(path.join(path.dirname(output),'wizard-'));
  const cs = path.join(work,'Release.cs');
  fs.writeFileSync(cs, constants, {flag:'wx'});
  const run = (file,args) => execFileSync(file,args,{stdio:'inherit',windowsHide:true,timeout:120000});
  run(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
    '/nologo','/target:winexe','/platform:x64','/optimize+','/utf8output','/codepage:65001',
    '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
    '/win32icon:'+path.join(sourceRoot,'app/theme/brave/win/brave_development.ico'),
    '/resource:'+path.join(sourceRoot,'assets/ecom-icon.png')+',Brand.png',
    '/resource:'+source+',EcomSetup.exe','/out:'+target,cs,
    path.join(sourceRoot,'ecom/installer/windows/EcomInstaller.cs')]);
  run(target,['--verify-payload']);
  signWindowsRelease([target]);
  const installerThumbprint = verifyWindowsRelease(target);
  run(target,['--verify-payload']);
  return {installer,installerThumbprint,installerSha256:await sha256(target),
    installerBytes:fs.statSync(target).size,installerPayloadVerified:true};
}
