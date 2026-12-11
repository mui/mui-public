const color = 'foo';
throw /* minify-error */ new Error('Expected valid input target.');
throw /* minify-error */ new Error(`Unsupported \`${color}\` color.`);
throw /* minify-error */ new Error(
  'Expected valid input target.\n' + 'Did you use `inputComponent`',
);
throw /* minify-error */ new Error('Not in the error code map.');
throw new Error('MUI: Not minified, so the prefix is written by hand.');
