import fs from 'node:fs';
import path from 'node:path';
import {exists, fail, writeNew} from '../../common.mjs';
import {discover, inspectInConnection, instanceOf} from '../../browser/session.mjs';
import {downloadObservedMedia} from './media-download.mjs';
import {researchNote} from './comments.mjs';
import {lookupNoteSource} from './note-links.mjs';

const noteOrigin = 'https://www.xiaohongshu.com';
const noteId = /^[a-f0-9]{24}$/;
const notePath = /^\/(?:explore|discovery\/item|search_result)\/([a-f0-9]{24})$/;

export function parseNoteUrl(value) {
  if (typeof value !== 'string' || value.length > 4096) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  const id = notePath.exec(url.pathname)?.[1];
  if (url.origin !== noteOrigin || url.username || url.password || !id) return null;
  const target = new URL('/explore/' + id, noteOrigin);
  for (const key of ['xsec_token', 'xsec_source']) {
    const values = url.searchParams.getAll(key);
    if (!values.length) continue;
    if (values.length !== 1 || !/^[a-zA-Z0-9_+/=-]{1,1024}$/.test(values[0])) return null;
    target.searchParams.set(key, values[0]);
  }
  return {id, url:target.href};
}

export function noteReadOptions(options) {
  const source = options['search-task-id'];
  if (source !== undefined && (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(source) ||
      (options['task-id'] && options['task-id'] !== source))) {
    throw fail('INVALID_ARGUMENT','Use the same search task UUID for handback');
  }
  const hasId = options.id !== undefined;
  const hasUrl = options.url !== undefined;
  let target = hasId && noteId.test(options.id) ?
    parseNoteUrl(noteOrigin + '/explore/' + options.id) : parseNoteUrl(options.url);
  if (hasUrl && !target) {
    try {
      const candidate = new URL(options.url);
      if (candidate.origin === 'https://xhslink.com' && !candidate.username && !candidate.password &&
          candidate.href.length <= 4096 && candidate.pathname !== '/') target = {shareUrl:candidate.href};
    } catch {}
  }
  if (!options.container?.trim() || hasId === hasUrl || !target ||
      (hasId && target.id !== options.id)) {
    throw fail('INVALID_ARGUMENT', 'Specify --container and exactly one of --id or an HTTPS Xiaohongshu note or share --url');
  }
  const commentScope = options.comments ?? 'all';
  if (!['all','none'].includes(commentScope)) throw fail('INVALID_ARGUMENT','Specify --comments all or none');
  if (options.output === undefined) {
    if (options['download-media']) throw fail('INVALID_ARGUMENT', '--download-media requires --output');
    return {...target,commentScope};
  }
  if (!options.output.trim() || path.extname(options.output).toLowerCase() !== '.json') {
    throw fail('INVALID_ARGUMENT', 'Specify a new .json file with --output');
  }
  const output = path.resolve(options.output);
  return {...target,commentScope,output,...(options['download-media'] ? {directory:output.slice(0,-5)+'.media'} : {})};
}

async function resolveShare(shareUrl, request = fetch) {
  const reply = await request(shareUrl,{redirect:'manual',signal:AbortSignal.timeout(10000)});
  await reply.body?.cancel();
  const target = [301,302,303,307,308].includes(reply.status) ? parseNoteUrl(reply.headers.get('location')) : null;
  if (!target) throw fail('XHS_SHARE_LINK_UNRESOLVED','Use the full www.xiaohongshu.com note link from the selected container');
  return target;
}

function mediaUrl(value) {
  if (value === null) return true;
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /(^|\.)(xhscdn\.com|xiaohongshu\.com)$/.test(url.hostname);
  } catch { return false; }
}

export function projectNote(note, id) {
  const text = (value, limit) => typeof value === 'string' && value.length <= limit;
  const metric = value => value === null || (Number.isFinite(value) && value >= 0);
  const validImage = (image, index) => image?.index === index + 1 &&
    typeof image.url === 'string' && mediaUrl(image.url) && metric(image.width) && metric(image.height);
  const video = note?.video;
  if (note?.id !== id || !text(note.title, 512) || !text(note.description, 24000) ||
      !text(note.author, 160) || !['image', 'video', 'unknown'].includes(note.noteType) ||
      !Array.isArray(note.images) || note.images.length > 30 || !note.images.every(validImage) ||
      !mediaUrl(note.coverUrl) || (video !== null && !(video && metric(video.durationSeconds) &&
        metric(video.width) && metric(video.height) && mediaUrl(video.url) &&
        typeof video.protected === 'boolean' && (!video.protected || video.url === null)))) {
    throw fail('PROTOCOL_MISMATCH', 'Invalid Xiaohongshu note projection', {executed:true});
  }
  return {id, title:note.title, description:note.description, author:note.author, type:note.noteType,
    images:note.images.map(({index,url,width,height}) => ({index,url,width,height})),
    coverUrl:note.coverUrl, video:video === null ? null : {
      durationSeconds:video.durationSeconds,width:video.width,height:video.height,
      url:video.url,protected:video.protected,
    }};
}

function observedCdnUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' && /(^|\.)xhscdn\.com$/.test(url.hostname)) url.protocol = 'https:';
    return mediaUrl(url.href) ? url.href : null;
  } catch { return null; }
}

function directStream(streams) {
  const all = Object.values(streams ?? {}).filter(Array.isArray).flat();
  return all.toSorted((a,b) => ((b?.width ?? 0) * (b?.height ?? 0)) - ((a?.width ?? 0) * (a?.height ?? 0)))
    .flatMap(stream => {
      const urls = [stream?.masterUrl,...(Array.isArray(stream?.backupUrls) ? stream.backupUrls : [])]
        .map(observedCdnUrl).filter(Boolean);
      return urls.length ? [{stream,urls:[...new Set(urls)]}] : [];
    })[0] ?? null;
}

export function projectPlatformNote(raw, id) {
  const images = (Array.isArray(raw.imageList) ? raw.imageList : []).map((image,index) => {
    const info = Array.isArray(image?.infoList) ? image.infoList : [];
    const urls = [image?.urlDefault,image?.url,image?.urlPre,...info.map(i => i?.url)]
      .map(observedCdnUrl).filter(Boolean);
    return {index:index+1,url:urls[0] ?? null,urls:[...new Set(urls)],width:image?.width ?? null,height:image?.height ?? null,
      ...(image?.livePhoto === true ? {motionUrls:directStream(image.stream)?.urls ?? []} : {})};
  });
  const video = directStream(raw.video?.media?.stream);
  const videoDuration = video?.stream.videoDuration ?? video?.stream.duration;
  return {id,title:raw.title ?? '',description:raw.desc ?? '',author:raw.user?.nickname ?? raw.user?.nickName ?? '',
    type:raw.type === 'video' ? 'video' : images.length ? 'image' : 'unknown',
    images,coverUrl:raw.type === 'video' ? images[0]?.url ?? null : null,
    video:raw.type === 'video' ? {url:video?.urls[0] ?? null,urls:video?.urls ?? [],
      durationSeconds:Number.isFinite(videoDuration) ? videoDuration/1000 : null,
      width:video?.stream.width ?? null,height:video?.stream.height ?? null,protected:false} : null};
}

export async function readXhsNote(options, deps = {}) {
  const query = noteReadOptions(options);
  const {output,directory,commentScope} = query;
  if (output && exists(output)) throw fail('OUTPUT_EXISTS', 'Choose a new note output file');
  if (directory && exists(directory)) throw fail('OUTPUT_EXISTS', 'Choose an unused note media directory');
  if (output && !fs.statSync(path.dirname(output), {throwIfNoEntry:false})?.isDirectory()) {
    throw fail('INVALID_ARGUMENT', 'Output parent directory must exist');
  }
  const connection = (deps.discover ?? discover)(options);
  const {container} = await (deps.inspect ?? inspectInConnection)(connection, options.container);
  if (container.platform !== 'xiaohongshu') {
    throw fail('XHS_CONTAINER_REQUIRED', 'Select a Xiaohongshu account container');
  }
  if (connection.endpoint.xhsTaskProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with xhsTaskProtocol 1');
  const sourceTask = options['search-task-id'];
  if (sourceTask && query.shareUrl)
    throw fail('INVALID_ARGUMENT','Use the exact search result ID or note URL');
  let target = query.shareUrl ? await resolveShare(query.shareUrl,deps.resolveShare) : query;
  const source = lookupNoteSource(connection,container.id,target.id,sourceTask ?? options['task-id']);
  const card = source?.context;
  if (sourceTask && !card)
    throw fail('XHS_SEARCH_CONTEXT_MISSING','Use a note from this search in the original instance and container');
  if (card && !card.targetId)
    throw fail('CDP_NOT_ENABLED','Enable CDP on the selected Ecom instance and perform a new search');
  if (options.id && !card) {
    const cached = parseNoteUrl(source?.link);
    if (cached?.id === target.id) target = cached;
  }
  const {id,url} = target;
  const collected = await researchNote(connection,container,{id,url,commentScope},
    {...deps,card,resumeTask:options['task-id']});
  const note = projectPlatformNote(collected.rawNote,id);
  const {operationId,taskId,tabId,taskState,transport} = collected;
  let media;
  if (directory && !collected.completeness?.failure) {
    try { media = await downloadObservedMedia(note, directory, deps.fetch); }
    catch (error) {
      if (error.code === 'EEXIST') throw fail('OUTPUT_EXISTS','Choose an unused note media directory',{executed:true});
      throw error;
    }
  }
  const failure = collected?.completeness?.failure ?? (media && !media.complete ? {
    code:'XHS_MEDIA_DOWNLOAD_INCOMPLETE',message:'Some assets could not be saved. Read the note JSON for each asset result.',
  } : null);
  const result = {ok:!failure,schemaVersion:1,operationId,capturedAt:new Date().toISOString(),
    instance:instanceOf(connection),container:{id:container.id,name:container.name},
    transport,taskId,tabId,taskState,noteId:id,noteUrl:noteOrigin + '/explore/' + id,note,
    ...(card ? {searchTaskId:card.taskId,navigation:'search-card',searchTaskOpen:!!collected.searchTaskOpen} : {}),
    coverage:{media:'platform-note',comments:commentScope === 'none' ? 'not-requested' : collected.completeness.complete ? 'complete' : 'partial'},
    ...(collected ? {rawNote:collected.rawNote,pageClosed:collected.pageClosed,requestWaitsMs:collected.requestWaitsMs} : {}),
    ...(collected?.comments ? {comments:collected.comments,source:{commentPages:collected.pages},
      topLevelComments:collected.comments.length,replies:collected.comments.reduce((sum,root) => sum + root.sub_comments.length,0)} : {}),
    ...(media ? {media,mediaComplete:media.complete,mediaDownloaded:media.files.filter(file => file.status === 'downloaded').length,
      mediaFailed:media.files.filter(file => file.status === 'failed').length} : {}),
    complete:!failure,completeness:{...collected?.completeness,complete:!failure,failure}};
  if (output) {
    try { writeNew(output, result); }
    catch (error) {
      if (error.code === 'EEXIST') throw fail('OUTPUT_EXISTS', 'Choose a new note output file', {executed:true});
      throw error;
    }
  }
  return {...result,...(output ? {output} : {})};
}
