import _formatErrorMessage from '@mui/utils/formatMuiErrorMessage';
const color = 'foo';
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? 'MUI error #1: ' + 'Expected valid input target.'
    : _formatErrorMessage(1),
);
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? 'MUI error #2: ' + `Unsupported \`${color}\` color.`
    : _formatErrorMessage(2, color),
);
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? 'MUI error #3: ' + ('Expected valid input target.\n' + 'Did you use `inputComponent`')
    : _formatErrorMessage(3),
);
throw /* FIXME (minify-errors-in-prod): Unminified error message in production build! */ new Error(
  'Not in the error code map.',
);
throw new Error('MUI: Not minified, so the prefix is written by hand.');
