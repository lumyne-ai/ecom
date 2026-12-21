import {callMailbox} from '../browser/session.mjs';
import {fail} from '../common.mjs';

export function requireNativeRead(connection) {
  if (connection.endpoint.nativeReadProtocol !== 1 || connection.endpoint.managedPageReadProtocol !== 1)
    throw fail('BROWSER_UPGRADE_REQUIRED','Update Ecom to use native background reads',{executed:false});
}

export async function readProduct(connection,container,query,call=callMailbox) {
  requireNativeRead(connection);
  const receipt=await call(connection,{...query,containerId:container.id},90000);
  const {productRead,operationId}=receipt;
  if (receipt.containerId!==container.id || receipt.visibleTabsCreated!==false ||
      receipt.closeRequested!==false || !receipt.taskId || receipt.taskState!=='completed' || !operationId || !productRead || typeof productRead!=='object' ||
      Array.isArray(productRead))
    throw fail('PROTOCOL_MISMATCH','Ecom did not confirm the Agent task page and its container',{operationId,executed:'unknown'});
  return {productRead,operationId,taskId:receipt.taskId,taskState:receipt.taskState};
}
