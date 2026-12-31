import { restrictNativeDomMember } from './baseUiUtils.mjs';

export default restrictNativeDomMember(
  'activeElement',
  'DocumentOrShadowRoot',
  'property',
  'Use `activeElement(doc)` from `@base-ui/utils/shadowDom` to descend into nested shadow roots.',
);
