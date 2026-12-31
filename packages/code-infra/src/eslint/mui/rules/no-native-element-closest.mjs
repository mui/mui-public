import { restrictNativeDomMember } from './baseUiUtils.mjs';

export default restrictNativeDomMember(
  'closest',
  'Element',
  'method',
  'Use `closest(node, selector)` from `@base-ui/utils/shadowDom` to cross shadow roots.',
);
