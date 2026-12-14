import _formatErrorMessage from '@custom/error-formatter';
throw new Error(
  process.env.NODE_ENV !== 'production'
    ? _formatErrorMessage('This is a test error message.\n' + 'With a second line.', 42)
    : _formatErrorMessage(42),
);
