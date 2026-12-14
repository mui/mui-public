import _formatErrorMessage from '@mui/utils/formatMuiErrorMessage';
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage('Expected valid input target.\n' + 'Did you use `inputComponent`', 1)
    : _formatErrorMessage(1),
);
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage(`Expected valid input target.\n` + `Did you use \`inputComponent\``, 1)
    : _formatErrorMessage(1),
);
