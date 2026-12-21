import fs from 'node:fs';
import path from 'node:path';
import {exists,fail} from '../../common.mjs';
import {discover,inspectInConnection} from '../../browser/session.mjs';
import {parseNoteUrl} from './note-read.mjs';
import {withResearch} from './research.mjs';
import {rememberNoteLinks} from './note-links.mjs';

const filters = {
  sort:['排序依据','sort_type',{general:null,latest:['最新','time_descending'],likes:['最多点赞','popularity_descending'],comments:['最多评论','comment_descending'],saves:['最多收藏','collect_descending']}],
  'note-type':['笔记类型','filter_note_type',{all:null,video:['视频','视频笔记'],image:['图文','普通笔记']}],
  'published-within':['发布时间','filter_note_time',{all:null,day:['一天内','一天内'],week:['一周内','一周内'],'half-year':['半年内','半年内']}],
  scope:['搜索范围','filter_note_range',{all:null,viewed:['已看过','已看过'],unviewed:['未看过','未看过'],following:['已关注','已关注']}],
  distance:['位置距离','filter_pos_distance',{all:null,city:['同城','同城'],nearby:['附近','附近']}],
};

export function validateSearchResult(body, keyword) {
  if(body?.success!==true||body.transport!=='background-page-dom'||body.keyword!==keyword||body.data?.keyword!==keyword||body.data?.state!=='ready'||!Array.isArray(body.data.items)||!body.data.items.length||body.data.items.length>20)
    throw fail('XHS_SEARCH_REJECTED','Xiaohongshu did not return the requested search list',{executed:true});
  const seen=new Set();
  const items=body.data.items.map(item=>{
    if(!item||typeof item.id!=='string'||!/^[a-f0-9]{24}$/.test(item.id)||seen.has(item.id)||typeof item.title!=='string'||item.title.length>500||typeof item.author!=='string'||item.author.length>100||typeof item.likes!=='string'||item.likes.length>30||item.url!=='https://www.xiaohongshu.com/explore/'+item.id)
      throw fail('PROTOCOL_MISMATCH','Invalid Xiaohongshu note projection',{executed:true});
    seen.add(item.id);
    const access = item.accessUrl === undefined ? null : parseNoteUrl(item.accessUrl);
    if (item.accessUrl !== undefined && (access?.id !== item.id || access.url !== item.accessUrl ||
        !new URL(access.url).searchParams.has('xsec_token'))) {
      throw fail('PROTOCOL_MISMATCH','Invalid Xiaohongshu note access link',{executed:true});
    }
    return {id:item.id,title:item.title,author:item.author,likes:item.likes,url:item.url,
      ...(access ? {accessUrl:access.url} : {})};
  });
  return {transport:body.transport,pageClosed:body.pageClosed===true,keyword,count:items.length,items,
    pagination:{mode:'first-page-dom',pages:[1],pageSize:20,hasMore:null}};
}

export function searchXhsOptions(options) {
  const keyword = options.keyword?.trim();
  if (!options.container?.trim() || !keyword || Buffer.byteLength(keyword) > 180 ||
      /[\r\n\t]/.test(keyword) || options.via !== 'page') {
    throw fail('INVALID_ARGUMENT', 'Specify --container, --keyword (up to 180 UTF-8 bytes), and --via page');
  }
  if (options.output !== undefined && (!options.output.trim() || path.extname(options.output).toLowerCase() !== '.xlsx')) {
    throw fail('INVALID_ARGUMENT', 'Specify a new .xlsx file with --output');
  }
  const integer = (option, fallback) => {
    const raw = options[option] ?? fallback;
    if (!/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      throw fail('INVALID_ARGUMENT', `--${option} must be a positive integer`);
    }
    return Number(raw);
  };
  if (integer('page-size',20) !== 20) throw fail('UNSUPPORTED_PAGE_SIZE','The website uses 20 notes per request');
  const startPage = integer('start-page',1), pages = integer('pages',1);
  if (startPage + pages - 1 > 40) throw fail('INVALID_ARGUMENT','The requested search range must end at page 40 or earlier');
  const selections = [];
  for (const [key,[group,type,choices]] of Object.entries(filters)) {
    const option = options[key] ?? Object.keys(choices)[0];
    if (!Object.hasOwn(choices,option)) throw fail('INVALID_ARGUMENT', `--${key} accepts ${Object.keys(choices).join(', ')}`);
    if (choices[option]) selections.push({group,type,label:choices[option][0],tag:choices[option][1]});
  }
  return {keyword,startPage,pages,selections,...(options.output ? {output:path.resolve(options.output)} : {})};
}

export function projectSearchPages(keyword, pages) {
  const items = [];
  let otherItems = 0;
  for (const {page,response} of pages) {
    let rank = 0;
    for (const item of response.data.items) {
      if (item?.model_type !== 'note' || !item.note_card) { otherItems++; continue; }
      if (!/^[a-f0-9]{24}$/.test(item.id ?? '')) throw fail('PROTOCOL_MISMATCH','Invalid Xiaohongshu search note ID',{executed:true});
      const card = item.note_card;
      const access = parseNoteUrl(item.accessUrl);
      const url = 'https://www.xiaohongshu.com/explore/' + item.id;
      const likes = card.interact_info?.liked_count;
      items.push({id:item.id,title:card.display_title ?? '',author:card.user?.nickname ?? card.user?.nick_name ?? '',
        likes:likes === undefined ? '' : String(likes),url,...(access?.id === item.id ? {accessUrl:access.url} : {}),
        page,rank:++rank,type:card.type ?? null,authorId:card.user?.user_id ?? null,authorAvatar:card.user?.avatar ?? null,
        interactions:card.interact_info ?? null,cover:card.cover ?? null,images:card.image_list ?? null});
    }
  }
  return {transport:'agent-task-page',pageClosed:false,keyword,count:items.length,noteCount:items.length,otherItems,items,
    pagination:{mode:'platform',pages:pages.map(page => page.page),pageSize:20,hasMore:pages.at(-1).response.data.has_more},
    source:{pages}};
}

async function researchSearch(connection, container, query, dependencies) {
  const {keyword,startPage,pages,selections} = query;
  return withResearch(connection,container,{keyword},async flow => {
    const active = [];
    const readPage = async (expected) => {
      const event = await flow.response(event => event.kind === 'search' && event.page === expected &&
        active.every(({type,tag}) => event.filters?.some(filter => filter.type === type && filter.tags?.includes(tag))),
      'XHS_SEARCH_RESPONSE_MISSING');
      if (event.pageSize !== 20) throw fail('XHS_PAGE_SIZE_CHANGED','Xiaohongshu changed its search page size',{executed:true});
      if (!Array.isArray(event.response.data?.items) || typeof event.response.data.has_more !== 'boolean') {
        throw fail('XHS_SEARCH_REJECTED','Xiaohongshu did not return a valid search page',{executed:true});
      }
      return {page:expected,response:event.response};
    };
    let current = await readPage(1);
    for (const selection of selections) {
      await flow.checkAccess();
      try {
        await flow.advance('search-filter',selection.group + '|' + selection.label);
        active.push(selection);
        current = await readPage(1);
      } catch (error) {
        if (selection.type !== 'filter_pos_distance' || !['XHS_CONTROL_UNAVAILABLE','XHS_SEARCH_RESPONSE_MISSING'].includes(error.code)) throw error;
        const {state} = await flow.step('location');
        if (state === 'location-denied' || state === 'location-prompt') {
          throw fail('LOCATION_PERMISSION_REQUIRED','Grant location access on the Xiaohongshu storefront in the selected Ecom container',{executed:true});
        }
        throw fail('LOCATION_UNAVAILABLE','Xiaohongshu did not apply the requested distance filter',{executed:true});
      }
    }
    const captured = [];
    const end = startPage + pages - 1;
    for (let page = 1; ; page++) {
      if (page >= startPage) captured.push(current);
      if (page === end || !current.response.data.has_more) break;
      await flow.checkAccess();
      await flow.advance('search-next');
      current = await readPage(page+1);
    }
    if (!captured.length) throw fail('START_PAGE_UNAVAILABLE','The website ended before the requested start page',{executed:true});
    return {operationId:flow.operationId,...projectSearchPages(keyword,captured),requestWaitsMs:flow.requestWaitsMs};
  },dependencies);
}

async function exportSearch(result, output) {
  const {default:ExcelJS} = await import('@excel.js/exceljs');
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('笔记', {views:[{state:'frozen',ySplit:1}]});
  const headers = [['搜索词',24],['页码',9],['页内笔记序号',15],['笔记 ID',28],['标题',45],['类型',12],
    ['作者昵称',24],['作者 ID',28],['作者头像 URL',42],['点赞',12],['收藏',12],['评论',12],['分享',12],
    ['封面 URL',48],['封面宽',12],['封面高',12],['图片列表',48],['笔记链接',60]];
  sheet.columns = headers.map(([header,width]) => ({header,width}));
  sheet.getRow(1).font = {bold:true};
  for (const item of result.items) {
    const url = item.accessUrl ?? item.url;
    sheet.addRow([result.keyword,item.page??1,item.rank??null,item.id,item.title,item.type,item.author,item.authorId,
      item.authorAvatar,item.likes,item.interactions?.collected_count,item.interactions?.comment_count,item.interactions?.shared_count,
      item.cover?.url_default??item.cover?.url_pre,item.cover?.width,item.cover?.height,
      item.images ? JSON.stringify(item.images).slice(0,32767) : null,{text:url,hyperlink:url}]);
  }
  sheet.autoFilter = `A1:R${sheet.rowCount}`;
  const summary = workbook.addWorksheet('搜索记录');
  summary.columns = [{header:'字段',width:24},{header:'值',width:50}];
  const {pages,hasMore} = result.pagination;
  summary.addRows([['搜索词',result.keyword],['实际页码',pages.join(', ')],['笔记数',result.count],
    ['非笔记卡片数',result.otherItems],['后续页',hasMore === null ? '未知' : hasMore ? '是' : '否']]);
  const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
  try { fs.writeFileSync(output, bytes, {flag:'wx',mode:0o600}); }
  catch (error) {
    if (error.code === 'EEXIST') throw fail('OUTPUT_EXISTS','Choose a new workbook path',{executed:true});
    throw error;
  }
}

export async function searchXhs(options, dependencies={}) {
  const query = searchXhsOptions(options);
  const {keyword,output,startPage,pages,selections} = query;
  if (output && exists(output)) throw fail('OUTPUT_EXISTS','Choose a new workbook path');
  if (output && !fs.statSync(path.dirname(output), {throwIfNoEntry:false})?.isDirectory()) {
    throw fail('INVALID_ARGUMENT','Output parent directory must exist');
  }
  const connect=dependencies.discover??discover;
  const inspect=dependencies.inspect??inspectInConnection;
  const connection=connect(options);
  if (connection.endpoint.xhsTaskProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with xhsTaskProtocol 1');
  const {container}=await inspect(connection,options.container);
  if(container.platform!=='xiaohongshu')throw fail('XHS_CONTAINER_REQUIRED','Select a Xiaohongshu account container');
  const context = {ok:true,schemaVersion:1,instance:{id:connection.endpoint.instanceId,channel:connection.channel},
    container:{id:container.id,name:container.name}};
  async function finish(doc) {
    if (output) await exportSearch(doc,output);
    const warnings = [];
    try { rememberNoteLinks(connection,container.id,doc.items,doc); }
    catch { warnings.push('NOTE_LINK_CACHE_FAILED'); }
    const {cardTarget,...report} = doc;
    return {...report,...(output ? {output} : {}),warnings};
  }
  return finish({...context,...await researchSearch(connection,container,query,
    {...dependencies,resumeTask:options['task-id']})});
}
