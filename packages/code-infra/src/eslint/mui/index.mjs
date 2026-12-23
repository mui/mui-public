import consistentProductionGuard from './rules/consistent-production-guard.mjs';
import disallowActiveElementAsKeyEventTarget from './rules/disallow-active-element-as-key-event-target.mjs';
import disallowReactApiInServerComponents from './rules/disallow-react-api-in-server-components.mjs';
import docgenIgnoreBeforeComment from './rules/docgen-ignore-before-comment.mjs';
import muiNameMatchesComponentName from './rules/mui-name-matches-component-name.mjs';
import noEmptyBox from './rules/no-empty-box.mjs';
import noGuardedThrow from './rules/no-guarded-throw.mjs';
import noRestrictedResolvedImports from './rules/no-restricted-resolved-imports.mjs';
import noStyledBox from './rules/no-styled-box.mjs';
import requireDevWrapper from './rules/require-dev-wrapper.mjs';
import rulesOfUseThemeVariants from './rules/rules-of-use-theme-variants.mjs';
import straightQuotes from './rules/straight-quotes.mjs';
import addUndefToOptional from './rules/add-undef-to-optional.mjs';
import flattenParentheses from './rules/flatten-parentheses.mjs';
import noPresentationRole from './rules/no-presentation-role.mjs';
import noFloatingCleanup from './rules/no-floating-cleanup.mjs';
import noConstructorAssignedField from './rules/no-constructor-assigned-field.mjs';
import noGlobalRealmAccess from './rules/no-global-realm-access.mjs';
import noGlobalDomInstanceof from './rules/no-global-dom-instanceof.mjs';
import noNativeElementClosest from './rules/no-native-element-closest.mjs';
import noNativeNodeContains from './rules/no-native-node-contains.mjs';
import noNativeActiveElement from './rules/no-native-active-element.mjs';
import noEventTarget from './rules/no-event-target.mjs';
import noGlobalTimers from './rules/no-global-timers.mjs';
import noReactUseLayoutEffect from './rules/no-react-use-layout-effect.mjs';

/** @type {import('eslint').ESLint.Plugin} */
const muiPlugin = {
  meta: {
    name: '@mui/eslint-plugin',
    version: '0.1.0',
  },
  rules: {
    'consistent-production-guard': consistentProductionGuard,
    'disallow-active-element-as-key-event-target': disallowActiveElementAsKeyEventTarget,
    'docgen-ignore-before-comment': docgenIgnoreBeforeComment,
    'no-guarded-throw': noGuardedThrow,
    'material-ui-name-matches-component-name': muiNameMatchesComponentName,
    'material-ui-rules-of-use-theme-variants': rulesOfUseThemeVariants,
    'material-ui-no-empty-box': noEmptyBox,
    'material-ui-no-styled-box': noStyledBox,
    'straight-quotes': straightQuotes,
    'disallow-react-api-in-server-components': disallowReactApiInServerComponents,
    'no-restricted-resolved-imports': noRestrictedResolvedImports,
    'require-dev-wrapper': requireDevWrapper,
    // Some discrepancies between TypeScript and ESLint types - casting to any
    'add-undef-to-optional': /** @type {any} */ (addUndefToOptional),
    'flatten-parentheses': /** @type {any} */ (flattenParentheses),
    'no-presentation-role': noPresentationRole,
    'no-floating-cleanup': /** @type {any} */ (noFloatingCleanup),
    'no-constructor-assigned-field': /** @type {any} */ (noConstructorAssignedField),
    // TODO: Review these rules when Base UI adds utilities so the lint guidance stays in sync.
    'no-global-realm-access': noGlobalRealmAccess,
    'no-global-dom-instanceof': noGlobalDomInstanceof,
    'no-native-element-closest': noNativeElementClosest,
    'no-native-node-contains': noNativeNodeContains,
    'no-native-active-element': noNativeActiveElement,
    'no-event-target': noEventTarget,
    'no-global-timers': noGlobalTimers,
    'no-react-use-layout-effect': noReactUseLayoutEffect,
  },
};

export default muiPlugin;
