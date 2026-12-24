import {fail} from '../../common.mjs';

export function skuSelection(itemId, requested, evidence) {
  if (evidence && (evidence.itemId !== itemId ||
      (requested && evidence.skuId != null && evidence.skuId !== requested.skuId)))
    throw fail('PAGE_TARGET_UNAVAILABLE','Price page identity mismatch',{executed:true});
  if (!requested) return 'not-requested';
  const expected = requested.options?.map(option => option.vid);
  if (!expected?.length || !expected.every(id => typeof id === 'string' && /^\d+$/.test(id)) ||
      new Set(expected).size !== expected.length || !Array.isArray(evidence?.disabledVids))
    return 'unconfirmed';
  if (expected.some(id => evidence.disabledVids.includes(id))) return 'disabled';
  const actual = evidence.selectedVids;
  return evidence.skuId === requested.skuId && Array.isArray(actual) &&
    actual.length === expected.length && expected.every(id => actual.includes(id))
    ? 'confirmed' : 'unconfirmed';
}
