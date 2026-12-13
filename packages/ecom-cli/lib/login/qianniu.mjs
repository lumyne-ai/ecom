import {fail} from '../common.mjs';
import {discover, readMailbox, resolveContainer, callMailbox, instanceOf} from '../browser/session.mjs';
export async function qianniuLoginStep(action, options) {
  const connection=discover(options,{allowFixedDevCdp:action==='login-status'});
  const listed=await readMailbox(connection);
  const container=resolveContainer(listed.containers,options.container);
  const body=await callMailbox(connection,{method:'shops.'+action,containerId:container.id,
    ...(action==='open'?{service:'qianniu'}:{})});
  const statuses={
    open:['started'],
    'login-status':['page-unavailable','loading','login-page','backend-page','ambiguous'],
  };
  const status=action==='open'?body.navigation:body.status;
  if(body.containerId!==container.id||!statuses[action].includes(status)||
      (action==='open'&&(body.service!=='qianniu'||body.requestedUrl!=='https://myseller.taobao.com/'))) {
    throw fail('PROTOCOL_MISMATCH','Unexpected Qianniu response',{operationId:body.operationId,executed:'unknown'});
  }
  return {ok:true,schemaVersion:1,operationId:body.operationId,instance:instanceOf(connection),
    container,service:'qianniu',status};
}
