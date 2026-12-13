import fs from 'node:fs';
import crypto from 'node:crypto';

const encodedKey = /^[A-Za-z0-9+/]{43}=$/;
const encodedSignature = /^[A-Za-z0-9+/]{86}==$/;
const signedFields = [
  'schemaVersion', 'updateProtocol', 'packageName', 'version', 'channel',
  'platform', 'arch', 'bundleId', 'appName', 'signing', 'notarized',
  'updatePublicKey', 'sourceRevision', 'archive', 'archiveSha256', 'archiveBytes',
];

function releaseMessage(manifest) {
  return Buffer.from(['Ecom macOS update v1', ...signedFields.map(field => String(manifest[field]))].join('\0'));
}

export function verifyReleaseSignature(manifest, pinnedKey) {
  if (!encodedKey.test(pinnedKey) || manifest.updatePublicKey !== pinnedKey ||
      !encodedSignature.test(manifest.releaseSignature)) throw new Error('Missing Ecom release signature or wrong update key');
  const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(pinnedKey, 'base64')]);
  const key = crypto.createPublicKey({ type: 'spki', format: 'der', key: der });
  if (!crypto.verify(null, releaseMessage(manifest), key, Buffer.from(manifest.releaseSignature, 'base64')))
    throw new Error('Ecom release signature verification failed');
}

export function signReleaseManifest(manifest, privateKey) {
  if (!privateKey) throw new Error('An Ecom release private key is required');
  const key = crypto.createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected the Ecom Ed25519 release key');
  const signed = { ...manifest, releaseSignature: crypto.sign(null, releaseMessage(manifest), key).toString('base64') };
  verifyReleaseSignature(signed, manifest.updatePublicKey);
  return signed;
}

export function validateRelease(config) {
  if (config.schemaVersion !== 1 || config.updateProtocol !== 1 ||
      !/^\d+\.\d+\.\d+$/.test(config.version) ||
      !['@petercjl/ecom-macos-arm64', '@lumyne/ecom-macos-arm64'].includes(config.packageName) ||
      config.channel !== 'latest' || config.platform !== 'darwin' ||
      config.arch !== 'arm64' || config.bundleId !== 'app.ecom.browser' ||
      config.appName !== 'Ecom.app' || !(config.signing === 'ad-hoc' && config.notarized === false ||
        config.signing === 'developer-id' && config.notarized === true && encodedKey.test(config.updatePublicKey)) ||
      (config.updatePublicKey !== undefined && !encodedKey.test(config.updatePublicKey))) {
    throw new Error('Unsupported Ecom release contract');
  }
  return config;
}
export async function sha256(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export function artifactManifest(config, sourceRevision, archiveSha256, archiveBytes) {
  validateRelease(config);
  if (!/^[a-f0-9]{40}$/.test(sourceRevision) || !/^[a-f0-9]{64}$/.test(archiveSha256) || !Number.isSafeInteger(archiveBytes) || archiveBytes <= 0) throw new Error('Invalid artifact identity');
  return { ...config, sourceRevision, archive: 'Ecom.tar.xz', archiveSha256, archiveBytes };
}
export function payloadPackage(config) {
  validateRelease(config);
  return { name: config.packageName, version: config.version, description: 'Ecom native macOS arm64 application payload', license: 'MPL-2.0', os: ['darwin'], cpu: ['arm64'], files: ['Ecom.tar.xz', 'artifact.json', 'LICENSE'], publishConfig: { access: 'public' }, repository: { type: 'git', url: 'git+https://github.com/lumyne-ai/ecom.git' } };
}
