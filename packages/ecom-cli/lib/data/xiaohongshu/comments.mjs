import {fail} from '../../common.mjs';
import {withResearch} from './research.mjs';

const idPattern = /^[a-f0-9]{24}$/;

export class CommentPages {
  constructor(noteId) {
    this.noteId = noteId;
    this.pages = [];
    this.threads = new Map();
    this.topCursor = '';
    this.topEnded = false;
    this.seen = new Set();
  }

  checkComment(item) {
    if (!idPattern.test(item?.id ?? '') || (item.note_id && item.note_id !== this.noteId)) {
      throw fail('COMMENT_RESPONSE_INVALID','Comment does not belong to the requested note',{executed:true});
    }
  }

  record(event) {
    const top = event.kind === 'top';
    const thread = this.threads.get(event.rootCommentId);
    const cursor = top ? this.topCursor : thread?.cursor;
    const key = JSON.stringify([event.kind,event.rootCommentId,event.cursor]);
    const data = event.response?.data;
    if (this.seen.has(key) || (data?.has_more && (!data.cursor || data.cursor === event.cursor))) {
      throw fail('COMMENT_CURSOR_STALLED','Xiaohongshu did not advance its comment cursor',{executed:true});
    }
    if (event.noteId !== this.noteId || event.cursor !== cursor || !Array.isArray(data?.comments) || typeof data.has_more !== 'boolean') {
      throw fail('COMMENT_RESPONSE_INVALID','Xiaohongshu returned a mismatched comment page',{executed:true});
    }
    if (this.pages.length >= 200) throw fail('XHS_COMMENT_LIMIT','Comment collection reached its page limit',{executed:true});
    for (const item of data.comments) {
      this.checkComment(item);
      if (!top) continue;
      if (!Array.isArray(item.sub_comments) || typeof item.sub_comment_has_more !== 'boolean' ||
          (item.sub_comment_has_more && !item.sub_comment_cursor)) {
        throw fail('COMMENT_RESPONSE_INVALID','A comment is missing reply pagination fields',{executed:true});
      }
      for (const reply of item.sub_comments) this.checkComment(reply);
    }
    if (top) {
      for (const item of data.comments) {
        if (this.threads.has(item.id)) continue;
        this.threads.set(item.id,{item,replies:new Map(item.sub_comments.map(reply => [reply.id,reply])),
          more:item.sub_comment_has_more,cursor:item.sub_comment_cursor});
      }
      this.topEnded = !data.has_more;
      this.topCursor = data.cursor;
    } else {
      for (const reply of data.comments) thread.replies.set(reply.id,reply);
      thread.more = data.has_more;
      thread.cursor = data.cursor;
    }
    this.seen.add(key);
    this.pages.push({kind:event.kind,requestCursor:event.cursor,rootCommentId:event.rootCommentId || null,response:event.response});
  }

  pending() {
    return [...this.threads.values()].filter(thread => thread.more);
  }

  summary(error) {
    const pendingReplyThreads = this.pending().map(thread => thread.item.id);
    return {comments:[...this.threads.values()].map(({item,replies,more,cursor}) => ({
      ...item,sub_comments:[...replies.values()],sub_comment_has_more:more,sub_comment_cursor:cursor,
    })),pages:this.pages,completeness:{complete:this.topEnded && !pendingReplyThreads.length && !error,
      topLevelPaginationEnded:this.topEnded,pendingReplyThreads,
      failure:error ? {code:error.code ?? 'XHS_COLLECTION_FAILED',message:error.message} : null}};
  }
}

export async function researchNote(connection, container, {url,id,commentScope}, deps) {
  const query = deps.card ? {keyword:deps.card.keyword} : {url};
  return withResearch(connection,container,query,async flow => {
    if (deps.card && !deps.resumeTask) {
      const prepared = await flow.step('card-prepare');
      if (prepared.state === 'returning') {
        await flow.until(async () => (await flow.step()).state === 'card-ready',
          'XHS_SEARCH_CONTEXT_MISSING','Original result list is not visible');
      } else if (!['card-ready','already-open'].includes(prepared.state)) {
        throw fail('XHS_SEARCH_CONTEXT_MISSING','Original search page changed',{executed:true});
      }
      if (prepared.state !== 'already-open') {
        const opened = await flow.step('card-open');
        if (!['advanced','already-open'].includes(opened.state))
          throw fail('XHS_CARD_UNAVAILABLE','No unique visible cover for this note on the original page',{executed:true});
      }
    }
    const rawNote = await flow.until(async () => {
      const result = await flow.step('note-data');
      return result.state === 'ready' && result.note?.noteId === id ? result.note : null;
    },'XHS_NOTE_NOT_READY','The requested note did not finish loading. Inspect the original task before continuing');
    if (commentScope === 'none') return {rawNote,operationId:flow.operationId,requestWaitsMs:[]};
    const comments = new CommentPages(id);
    const capture = async (kind,cursor,root = '') => {
      const page = await flow.response(event => event.noteId === id && event.kind === kind &&
        (event.rootCommentId ?? '') === root && event.cursor === cursor,'XHS_COMMENT_RESPONSE_MISSING');
      comments.record(page);
    };
    let failure;
    try {
      await capture('top','');
      while (!comments.topEnded || comments.pending().length) {
        const thread = comments.pending()[0];
        await flow.checkAccess();
        if (thread) {
          await flow.advance('note-reply',thread.item.id);
          await capture('sub',thread.cursor,thread.item.id);
        } else {
          await flow.advance('note-next');
          await capture('top',comments.topCursor);
        }
      }
    } catch (error) { failure = error; }
    return {operationId:flow.operationId,rawNote,requestWaitsMs:flow.requestWaitsMs,...comments.summary(failure)};
  },{...deps,cardId:id,observeComments:commentScope !== 'none'});
}
