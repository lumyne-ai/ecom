import {ensureReadSession} from '../login/native-session.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {callMailbox, discover, readMailbox, resolveContainer} from './session.mjs';
import {exists, fail, privatePath} from '../common.mjs';
import {mediaPageUrl} from '../data/douyin/media-url.mjs';

export function validatePageOptions(command, options) {
  if (command === 'taobao search') {
    const keyword = options.keyword?.trim();
    if (!options.container?.trim() || !keyword || Buffer.byteLength(keyword) > 720 ||
        /[\r\n\t]/.test(keyword))
      throw fail('INVALID_ARGUMENT', 'Specify a container and a single-line search title up to 720 UTF-8 bytes');
    return;
  }
  let url;
  try { url = new URL(options.url); } catch {}
  if (!options.container || !url || url.protocol !== 'https:' ||
      url.username || url.password || url.port || options.url.length > 8192)
    throw fail('INVALID_ARGUMENT', 'Specify a container and a credential-free HTTPS page URL');
  if (command === 'media download' && !options.output)
    throw fail('INVALID_ARGUMENT', 'Specify a new local file with --output');
}

export async function pageCommand(command, options) {
  validatePageOptions(command, options);
  const output = command === 'media download' ? path.resolve(options.output) : null;
  if (output && exists(output)) throw fail('OUTPUT_EXISTS', 'Choose a new output file');
  if (output && !fs.statSync(path.dirname(output), {throwIfNoEntry:false})?.isDirectory())
    throw fail('INVALID_ARGUMENT', 'Output parent directory must exist');
  const connection = discover(options);
  if (connection.endpoint.managedPageReadProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with managedPageReadProtocol 1');
  const search = command === 'taobao search';
  if (search && connection.endpoint.taobaoSearchProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom Dev build with Taobao search protocol 1');
  if (!search && connection.endpoint.backgroundPageProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED', 'Use an Ecom build with background page protocol 1');
  const {containers} = await readMailbox(connection);
  const {id} = resolveContainer(containers, options.container);
  if (search) {
    await ensureReadSession(connection,{id},'taobao');
    const result = await callMailbox(connection, {
      method: 'taobao.search',
      containerId: id,
      keyword: options.keyword.trim(),
    }, 21000);
    if (result.containerId !== id || !Array.isArray(result.search?.products))
      throw fail('PROTOCOL_MISMATCH', 'Taobao search response did not match the selected container and result contract');
    return {...result, keyword: options.keyword.trim()};
  }
  const pageUrl = output ? mediaPageUrl(options.url) : new URL(options.url).href;
  const result = await callMailbox(connection, {
    method: output ? 'media.download' : 'page.read',
    containerId: id,
    url: pageUrl,
  }, output ? 92000 : 29000);
  if (result.containerId !== id)
    throw fail('PROTOCOL_MISMATCH', 'Response did not match the selected container');
  if (!output) return result;
  const {artifact, ...receipt} = result;
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  if (typeof artifact !== 'string' || !path.isAbsolute(artifact) ||
      !fs.realpathSync(artifact).startsWith(temporaryRoot + path.sep))
    throw fail('PROTOCOL_MISMATCH', 'Invalid media artifact path');
  privatePath(artifact);
  try {
    if (!Number.isSafeInteger(result.bytes) || result.bytes <= 0 ||
        fs.statSync(artifact).size !== result.bytes)
      throw fail('PROTOCOL_MISMATCH', 'Invalid media artifact size');
    fs.copyFileSync(artifact, output, fs.constants.COPYFILE_EXCL);
  } finally {
    fs.unlinkSync(artifact);
  }
  return {...receipt, output, pageUrl};
}
