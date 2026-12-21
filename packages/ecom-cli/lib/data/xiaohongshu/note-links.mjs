import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {privatePath,writeNew} from '../../common.mjs';
import {windowsMailboxPath} from '../../browser/windows-session.mjs';

const ownedPath = process.platform === 'win32' ? windowsMailboxPath : privatePath;
const cacheFile = /^xhs-links-[a-f0-9-]{36}-\d{13}-[a-f0-9-]{36}\.json$/;
const ttl = 24 * 60 * 60 * 1000;

function cacheFiles(folder, container) {
  if (!/^[a-f0-9-]{36}$/.test(container)) return [];
  ownedPath(folder,true);
  return fs.readdirSync(folder).filter(name => name.startsWith(`xhs-links-${container}-`) && cacheFile.test(name))
    .sort().reverse();
}

export function rememberNoteLinks(connection, container, items, search) {
  if (!connection.folder || !/^[a-f0-9-]{36}$/.test(container)) return;
  const links = Object.fromEntries(items.filter(item => item.accessUrl).map(item => [item.id,item.accessUrl]));
  const context = search?.taskId
    ? {instanceId:connection.endpoint.instanceId,taskId:search.taskId,tabId:search.tabId,
       targetId:search.cardTarget,keyword:search.keyword,ids:items.map(item => item.id)} : null;
  if (!context && !Object.keys(links).length) return;
  const now = Date.now();
  const previous = cacheFiles(connection.folder,container);
  writeNew(path.join(connection.folder, `xhs-links-${container}-${now}-${randomUUID()}.json`), {createdAt:now,links,context});
  for (const name of previous) {
    const file = path.join(connection.folder,name);
    try {
      ownedPath(file);
      if (fs.statSync(file).mtimeMs < now-ttl) fs.unlinkSync(file);
    } catch { /* A concurrent lookup or cleanup may own this cache entry. */ }
  }
}

export function lookupNoteSource(connection, container, id, taskId) {
  if (!connection.folder) return null;
  for (const name of cacheFiles(connection.folder,container).slice(0,64)) {
    const file = path.join(connection.folder,name);
    try {
      ownedPath(file);
      if (fs.statSync(file).size > 2 * 1024 * 1024) continue;
      const parsed = JSON.parse(fs.readFileSync(file,'utf8'));
      if (Date.now() - parsed.createdAt > ttl) break;
      const context = parsed.context;
      if (context && context.instanceId !== connection.endpoint.instanceId) continue;
      if (taskId && taskId !== context?.taskId) continue;
      if (context?.ids?.includes(id)) return {context};
      if (!context && typeof parsed.links?.[id] === 'string') return {link:parsed.links[id]};
    } catch { /* A missing entry simply requires a current note URL. */ }
  }
  return null;
}
