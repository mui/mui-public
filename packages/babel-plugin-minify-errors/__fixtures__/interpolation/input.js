const foo = 'foo';
const bar = 'bar';
throw /* minify-error */ new Error(`Values: ${foo}, ${bar}`);
throw /* minify-error */ new Error(`Values: ${foo}` + `, ${bar}`);
throw /* minify-error */ new Error('Values: ' + `${foo}, ${bar}`);
