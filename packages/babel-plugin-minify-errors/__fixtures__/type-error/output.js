import _formatErrorMessage from '@mui/utils/formatMuiErrorMessage';
throw new TypeError(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage('Expected a valid string argument.', 1)
    : _formatErrorMessage(1),
);
throw new TypeError(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage(`Invalid type provided.`, 2)
    : _formatErrorMessage(2),
);
