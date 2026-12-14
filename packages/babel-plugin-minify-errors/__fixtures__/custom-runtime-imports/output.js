import _formatErrorMessage from '@custom/error-formatter';
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage(42, 'This is a test error message.\nWith a second line.')
    : _formatErrorMessage(42),
);
