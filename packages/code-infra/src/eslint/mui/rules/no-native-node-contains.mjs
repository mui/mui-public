import { restrictNativeDomMember } from './baseUiUtils.mjs';

export default restrictNativeDomMember(
  'contains',
  'Node',
  'method',
  'Use `contains(parent, child)` from `@base-ui/utils/shadowDom` to cross shadow roots.',
);
