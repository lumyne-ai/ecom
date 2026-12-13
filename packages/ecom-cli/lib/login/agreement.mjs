import {descend, isDocument, isVisible, secureField} from './accessibility.mjs';

function labelFor(box, region) {
  if (box.name?.trim()) return box.name;
  const parent = [...descend(region)].find(node => node.children?.includes(box));
  const siblings = (parent?.children ?? []).filter(isVisible);
  if (siblings.filter(n => n.role === 'checkbox').length !== 1 ||
      siblings.some(n => n.role === 'button' || secureField(n))) return '';
  const adjacent = siblings.filter(n => ['statictext','link','label'].includes(n.role)).map(n => n.name).join('');
  if (adjacent) return adjacent;
  // Some merchant forms place the agreement text in sibling groups after the checkbox.
  const children = region.children ?? [];
  const index = children.indexOf(parent);
  if (index < 0) return '';
  const labels = [];
  for (const group of children.slice(index + 1,index + 7)) {
    const nodes = [...descend(group,isDocument)].filter(isVisible);
    if (nodes.some(n => ['checkbox','button','textfield'].includes(n.role))) break;
    labels.push(...nodes.filter(n => n.role === 'statictext').map(n => n.name));
  }
  return /^(登录即代表同意|我已阅读并同意|我已阅读并接受)/.test(labels[0] ?? '') ? labels.join('') : '';
}

export function loginAgreement(document, button) {
  const regions = [...descend(document)].filter(n => isVisible(n) &&
    ['group','form','dialog'].includes(n.role));
  for (const region of regions.reverse()) {
    const nodes = [...descend(region, isDocument)].filter(isVisible);
    if (!nodes.includes(button) || !nodes.some(secureField)) continue;
    const boxes = nodes.filter(n => n.role === 'checkbox').filter(box => {
      const label = labelFor(box,region).replace(/\s/g,'');
      return /同意|已阅读|Iagree/i.test(label) &&
        /协议|隐私政策|条款|已阅读并同意|terms|privacypolicy/i.test(label) &&
        !/营销|订阅|广告|推广|可选|自动登录|记住|免登|显示密码|授权|optional|marketing/i.test(label);
    });
    if (!boxes.length) {
      if (region.role === 'form' || region.role === 'dialog') break;
      continue;
    }
    if (boxes.length !== 1) return {state:'ambiguous'};
    const [box] = boxes;
    const yes = box.states?.includes('checked') || ['1','true'].includes(String(box.value));
    const no = box.states?.includes('unchecked') || ['0','false'].includes(String(box.value));
    const state = !!yes === !!no || box.states?.includes('mixed') ? 'unknown' : yes ? 'checked' : 'unchecked';
    return {state, label:labelFor(box,region), ref:box.states?.includes('disabled') ? null : box.ref_id};
  }
  return null;
}

export function huiceAgreement(document) {
  const dialogs = [...descend(document, n => n !== document && isDocument(n))]
    .filter(n => isVisible(n) && n.role === 'dialog');
  if (dialogs.length !== 1) return null;
  const nodes = [...descend(dialogs[0], isDocument)].filter(isVisible);
  const text = nodes.filter(n => n.role === 'statictext').map(n => n.name?.trim());
  if (!text.includes('《服务协议》') || !text.includes('《隐私政策》') ||
      nodes.some(n => ['checkbox','textfield','textbox','edit'].includes(n.role))) return null;
  const buttons = nodes.filter(n => n.role === 'button' && n.name !== 'el.messagebox.close');
  if (buttons.length !== 2 || !buttons.some(n => n.name === '不同意')) return null;
  const agree = buttons.find(n => n.name === '同意' && !n.states?.includes('disabled'));
  return agree?.ref_id ?? null;
}
