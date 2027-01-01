import type { DemoVariant } from './useDemo.js';

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

interface ExportOptions {
  title: string;
  head?: string;
  globals?: Record<string, string>;
  dependencies?: Record<string, string>;
  tsconfig?: Record<string, JsonValue>;
}

function project(variant: DemoVariant, options: ExportOptions) {
  const dependencies = Object.fromEntries(variant.dependencies.map((name) => [name, 'latest']));

  const names = variant.files.map((file) => file.name.replace(/\.[jt]sx?$/, ''));
  const entry = `./${names[0]}`;
  let main = 'main';

  while (names.includes(main)) {
    main = `_${main}`;
  }

  const bootstrap = `${main}.tsx`;

  return {
    ...Object.fromEntries(variant.files.map((file) => [file.name, file.source])),
    [bootstrap]: `import {createRoot} from 'react-dom/client';\nimport Demo from ${JSON.stringify(entry)};\ncreateRoot(document.getElementById('root')!).render(<Demo />);\n`,
    'index.html': `<!doctype html><html><head><meta charset="utf-8">${
      options.head ?? ''
    }</head><body><div id="root"></div><script type="module" src="/${bootstrap}"></script></body></html>`,
    'tsconfig.json': JSON.stringify(
      {
        compilerOptions: {
          module: 'esnext',
          target: 'esnext',
          jsx: 'react-jsx',
          moduleResolution: 'bundler',
          ...options.tsconfig,
        },
      },
      null,
      2,
    ),
    'package.json': JSON.stringify(
      {
        private: true,
        scripts: { dev: 'vite', start: 'vite' },
        dependencies: {
          ...dependencies,
          react: '^19',
          'react-dom': '^19',
          ...options.dependencies,
        },
        devDependencies: {
          vite: 'latest',
          typescript: 'latest',
          '@types/react': '^19',
          '@types/react-dom': '^19',
        },
      },
      null,
      2,
    ),
    ...options.globals,
  };
}

export async function exportDemo(
  provider: 'stackblitz' | 'codesandbox',
  variant: DemoVariant,
  options: ExportOptions,
) {
  const files = project(variant, options);

  if (provider === 'stackblitz') {
    const { default: sdk } = await import('@stackblitz/sdk');
    sdk.openProject(
      { title: options.title, template: 'node', files },
      { openFile: variant.files[0].name },
    );

    return;
  }

  const { default: compression } = await import('lz-string');

  const sandbox = Object.fromEntries(
    Object.entries(files).map(([name, content]) => [name, { content }]),
  );

  const parameters = compression
    .compressToBase64(JSON.stringify({ files: sandbox, template: 'vite' }))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

  const form = document.createElement('form');
  form.method = 'post';
  form.target = '_blank';
  form.action = 'https://codesandbox.io/api/v1/sandboxes/define';
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = 'parameters';
  input.value = parameters;
  form.append(input);
  document.body.append(form);
  form.submit();
  form.remove();
}
