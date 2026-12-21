import {discover, inspectInConnection, callMailbox, instanceOf} from '../../browser/session.mjs';
import {fail} from '../../common.mjs';
import {withResearch} from './research.mjs';

const frontUrl = 'https://www.xiaohongshu.com/explore';
const evidence = {
  XHS_LOGIN_REQUIRED:['login_required','visible_login_control'],
  XHS_VERIFICATION_REQUIRED:['verification_required','visible_challenge'],
  XHS_RATE_LIMITED:['rate_limited','rate_limit'],
  XHS_ACCESS_RESTRICTED:['access_restricted','visible_access_restriction'],
  XHS_AUTH_UNKNOWN:['unknown','no_conclusive_signal'],
};

export function validateStorefrontOptions(options) {
  if (!options.container?.trim()) throw fail('INVALID_ARGUMENT','Select a Xiaohongshu --container');
}

export async function storefront(command, options, deps = {}) {
  validateStorefrontOptions(options);
  const connection = (deps.discover ?? discover)(options);
  const {container} = await (deps.inspect ?? inspectInConnection)(connection,options.container);
  if (container.platform !== 'xiaohongshu') throw fail('XHS_CONTAINER_REQUIRED','Select a Xiaohongshu account container');
  if (connection.endpoint.xhsResearchProtocol !== 1) throw fail('BROWSER_UPGRADE_REQUIRED','Use Ecom with xhsResearchProtocol 1');
  const result = {ok:true,schemaVersion:1,instance:instanceOf(connection),container:{id:container.id,name:container.name}};
  if (command === 'xhs browser open') {
    const reply = await (deps.call ?? callMailbox)(connection, {
      method:'shops.open',containerId:container.id,service:'xiaohongshu-front',
    });
    if (reply.containerId !== container.id || reply.requestedUrl !== frontUrl || reply.navigation !== 'started') {
      throw fail('PROTOCOL_MISMATCH','Storefront navigation does not match the selected container',{executed:'unknown'});
    }
    return {...result,url:frontUrl,navigation:reply.navigation,operationId:reply.operationId};
  }
  try {
    return await withResearch(connection,container,{front:true},async flow => {
      await flow.until(async () => (await flow.step('auth')).state === 'logged-in',
        'XHS_AUTH_UNKNOWN','The storefront did not produce a conclusive sign-in signal');
      return {...result,state:'logged_in',evidence:'visible_self_profile_navigation',operationId:flow.operationId};
    },{...deps,resumeTask:options['task-id']});
  } catch (error) {
    if (!Object.hasOwn(evidence,error.code)) throw error;
    const [state,signal] = evidence[error.code];
    return {...result,state,evidence:signal,operationId:error.operationId,taskId:error.recovery?.taskId,recovery:error.recovery};
  }
}
