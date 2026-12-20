import path from 'node:path';
import { relativeImport } from '../modules/relativeImport.js';
import { resolveVariants } from '../demo/resolveVariants.js';
import { createLoader } from './createLoader.js';

const demoVariantsLoader = createLoader(async (loader, config, source) => {
  const directory = path.dirname(loader.resourcePath);
  const resolve = loader.getResolve({});

  const entries = await resolveVariants(loader.resourcePath, source, config, (_, request) =>
    resolve(directory, request),
  );

  const eager = new URLSearchParams(loader.resourceQuery).has('eager');
  const imports = ['import { createElement } from "react";'];

  const variants = entries.map(({ name, label, entry }, index) => {
    const request = relativeImport(directory, entry);
    const code = `${request}?demo=${encodeURIComponent(name)}${eager && index === 0 ? '&eager' : ''}`;
    imports.push(
      `import Component${index} from ${JSON.stringify(request)};`,
      `import source${index} from ${JSON.stringify(code)};`,
    );

    return `{...source${index}, name:${JSON.stringify(name)}, label:${JSON.stringify(label)}, live:createElement(Component${index})}`;
  });

  return `${imports.join('\n')}\nexport default [${variants.join(',')}];`;
});

export { demoVariantsLoader as default, demoVariantsLoader as 'module.exports' };
