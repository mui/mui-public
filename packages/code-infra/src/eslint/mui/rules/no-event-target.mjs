import { restrictNativeDomMember } from './baseUiUtils.mjs';

export default restrictNativeDomMember(
  'target',
  'Event',
  'property',
  'Use `getTarget(event)` from `@base-ui/utils/shadowDom` to get the original target across shadow roots.',
);
