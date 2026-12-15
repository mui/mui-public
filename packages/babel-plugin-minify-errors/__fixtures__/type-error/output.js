import _formatErrorMessage from '@mui/utils/formatMuiErrorMessage';
throw new TypeError(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage(1, 'Expected a valid string argument.')
    : _formatErrorMessage(1),
);
throw new TypeError(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage(2, 'Invalid type provided.')
    : _formatErrorMessage(2),
);
