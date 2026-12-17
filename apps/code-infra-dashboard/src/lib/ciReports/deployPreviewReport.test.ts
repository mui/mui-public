import { Octokit } from '@octokit/rest';
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as github from '@/lib/github';
import { verifyQrCodeSignature } from '@/lib/qrCode';
import { generateDeployPreviewReport } from './deployPreviewReport';
import type { ReportOptions } from './types';

const MUI_X_PREVIEW = 'https://deploy-preview-42--material-ui-x.netlify.app';

/** Serves the changed files of the PR from the GitHub API, 100 per page. */
function mockChangedFiles(files: { filename: string; status: string }[]) {
  const fetchFiles = vi.fn(async (url: string) => {
    const next = new URL(url);
    const page = Number(next.searchParams.get('page') ?? 1);
    next.searchParams.set('page', String(page + 1));
    return Response.json(files.slice((page - 1) * 100, page * 100), {
      headers: page * 100 < files.length ? { link: `<${next}>; rel="next"` } : {},
    });
  });
  vi.spyOn(github, 'getOctokit').mockReturnValue(new Octokit({ request: { fetch: fetchFiles } }));
  return fetchFiles;
}

function stubRouteManifest(routes: Record<string, string>) {
  const fetchManifest = vi.fn().mockResolvedValue(Response.json({ commit: 'abc123', routes }));
  vi.stubGlobal('fetch', fetchManifest);
  return fetchManifest;
}

function linksOf(content: string) {
  return [...content.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
}

function reportOptions(repo: string, prNumber: number): ReportOptions {
  return {
    repo,
    prNumber,
    commitSha: 'abc123',
    pr: { base: { sha: 'def456', ref: 'master' } },
    baseCandidates: ['def456'],
  };
}

describe('generateDeployPreviewReport', () => {
  beforeEach(() => {
    vi.stubEnv('QR_CODE_SECRET', 'test-secret');
    mockChangedFiles([]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('should return null for repos without netlify docs config', async () => {
    const report = await generateDeployPreviewReport(reportOptions('mui/base-ui', 1));

    expect(report).toBeNull();
  });

  it('should link the preview root with a QR code when no doc files changed', async () => {
    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const previewUrl = 'https://deploy-preview-42--material-ui.netlify.app/';
    expect(report?.content).toContain('## Deploy preview');
    expect(report?.content).toContain(
      `<details><summary><a href="${previewUrl}">${previewUrl}</a></summary>`,
    );
  });

  it('should wrap each changed doc page in a collapsible QR code link', async () => {
    mockChangedFiles([
      { filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' },
      { filename: 'packages/mui-material/src/Button/Button.tsx', status: 'modified' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/';
    expect(report?.content).toContain(
      `- <details><summary><a href="${pageUrl}">docs/data/material/components/buttons/buttons.md</a></summary>`,
    );
    expect(report?.content).not.toContain('Button.tsx');
  });

  it('should map a changed Material UI demo file to its public page route', async () => {
    mockChangedFiles([
      { filename: 'docs/data/material/components/tabs/BasicTabs.js', status: 'modified' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-tabs/';
    expect(report?.content).toContain(
      `<a href="${pageUrl}">docs/data/material/components/tabs/BasicTabs.js</a>`,
    );
    expect(report?.content).not.toContain('/material-ui/components/tabs');
  });

  it('should map a changed JSON data file to its page', async () => {
    mockChangedFiles([{ filename: 'docs/data/about/teamMembers.json', status: 'modified' }]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/about';
    expect(report?.content).toContain(`<a href="${pageUrl}">`);
    expect(report?.content).toContain('docs/data/about/teamMembers.json</a>');
  });

  it('should dedupe multiple changed files that map to the same page', async () => {
    mockChangedFiles([
      { filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' },
      { filename: 'docs/data/material/components/buttons/BasicButtons.tsx', status: 'modified' },
      {
        filename: 'docs/data/material/components/buttons/ContainedButtons.tsx',
        status: 'modified',
      },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/';
    expect(report?.content.match(new RegExp(`href="${pageUrl}"`, 'g'))).toHaveLength(1);
  });

  it('should ignore image and other non-doc assets', async () => {
    mockChangedFiles([
      { filename: 'docs/data/material/components/buttons/screenshot.png', status: 'modified' },
      { filename: 'docs/public/static/branding/about/avatar.png', status: 'modified' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    // No doc page matched, so it falls back to a single link to the preview root.
    expect(report?.content).not.toContain('screenshot.png');
    expect(report?.content).not.toContain('avatar.png');
    expect(report?.content).toContain(
      '<a href="https://deploy-preview-42--material-ui.netlify.app/">',
    );
  });

  it('should use the exported MUI X routes and keep distinct demo fragments in the links and QR codes', async () => {
    const markdown = 'docs/data/charts/accessibility/accessibility.md';
    const demoDir = 'docs/data/charts/accessibility/demos/keyboard-navigation';
    const activation =
      'docs/data/charts/accessibility/demos/keyboard-activation/KeyboardActivation.tsx';
    const chat = 'docs/data/chat/basics/layout/layout.md';
    const page = '/x/react-charts/accessibility/';
    const routes = {
      [chat]: '/x/react-chat/basics/layout/',
      [markdown]: page,
      [`${demoDir}/KeyboardNavigation.tsx`]: `${page}#KeyboardNavigation.tsx`,
      [`${demoDir}/client.ts`]: `${page}#KeyboardNavigation.tsx`,
      [activation]: `${page}#KeyboardActivation.tsx`,
    };
    const fetchManifest = stubRouteManifest(routes);
    // A changed file without a route, such as source code, gets no link.
    const changedFiles = [...Object.keys(routes), 'packages/x-charts/src/BarChart/BarChart.tsx'];
    mockChangedFiles(changedFiles.map((filename) => ({ filename, status: 'modified' })));

    const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));
    expect(fetchManifest.mock.calls[0][0].href).toBe(`${MUI_X_PREVIEW}/x/preview-routes.json`);
    const expected = [...new Set(Object.values(routes))].map((route) => MUI_X_PREVIEW + route);
    expect(linksOf(report!.content)).toEqual(expected);
    const qrTargets = [...report!.content.matchAll(/<img src="([^"]+)"/g)].map((match) =>
      new URL(match[1].replaceAll('&amp;', '&')).searchParams.get('url'),
    );
    expect(qrTargets).toEqual(expected);
  });

  it('should link each page once before more fragments of the same page', async () => {
    const page = '/x/react-charts/bars/';
    const demos = Array.from({ length: 5 }, (unused, index) => `Demo${index}.tsx`);
    const routes: Record<string, string> = Object.fromEntries(
      demos.map((demo) => [`docs/data/charts/bars/${demo}`, `${page}#${demo}`]),
    );
    routes['docs/data/charts/lines/lines.md'] = '/x/react-charts/lines/';
    stubRouteManifest(routes);
    mockChangedFiles(Object.keys(routes).map((filename) => ({ filename, status: 'modified' })));

    const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));

    const expected = [`${page}#Demo0.tsx`, '/x/react-charts/lines/']
      .concat(demos.slice(1, 4).map((demo) => `${page}#${demo}`))
      .map((route) => MUI_X_PREVIEW + route);
    expect(linksOf(report!.content)).toEqual(expected);
  });

  it('should keep the legacy MUI X deep links when the preview has no route map', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    mockChangedFiles([
      { filename: 'docs/data/charts/accessibility/accessibility.md', status: 'modified' },
      {
        filename: 'docs/data/charts/accessibility/demos/keyboard-navigation/KeyboardNavigation.tsx',
        status: 'modified',
      },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));

    expect(linksOf(report!.content)).toEqual([
      `${MUI_X_PREVIEW}/x/react-charts/accessibility/`,
      `${MUI_X_PREVIEW}/x/react-charts/accessibility/demos/keyboard-navigation/`,
    ]);
  });

  const pageRoute = { 'docs/data/pages.ts': '/x/page/' };
  it.each([
    [
      'a failed request',
      (): Response => {
        throw new TypeError('fetch failed');
      },
    ],
    [
      'an error status',
      () => Response.json({ commit: 'abc123', routes: pageRoute }, { status: 503 }),
    ],
    ['a body that is not JSON', () => new Response('<!doctype html>')],
    [
      'a body over the size limit',
      () =>
        Response.json({
          commit: 'abc123',
          routes: pageRoute,
          padding: 'x'.repeat(2 * 1024 * 1024),
        }),
    ],
    ['an older deploy', () => Response.json({ commit: 'previous-head', routes: pageRoute })],
    [
      'a current map without the changed file',
      () => Response.json({ commit: 'abc123', routes: {} }),
    ],
    [
      'a route to another origin',
      () => Response.json({ commit: 'abc123', routes: { 'docs/data/pages.ts': '//example.com/' } }),
    ],
    [
      'a route outside the docs',
      () => Response.json({ commit: 'abc123', routes: { 'docs/data/pages.ts': '/x/../outside/' } }),
    ],
  ])('should fall back to the preview root for %s', async (name, respond) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond()),
    );
    mockChangedFiles([{ filename: 'docs/data/pages.ts', status: 'modified' }]);
    const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));
    expect(report?.content).toContain(
      '<a href="https://deploy-preview-42--material-ui-x.netlify.app/">',
    );
    expect(report?.content).not.toContain('docs/data/pages.ts');
  });

  it('should embed a verifiable signed QR code URL', async () => {
    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const imgSrc = report?.content.match(/<img src="([^"]+)"/)?.[1];
    expect(imgSrc).toBeTruthy();
    // The src is HTML-escaped in the markup; a browser decodes &amp; before fetching.
    const qrCodeUrl = new URL(imgSrc!.replace(/&amp;/g, '&'));
    expect(qrCodeUrl.pathname).toBe('/api/qr-code');
    const url = qrCodeUrl.searchParams.get('url')!;
    const signature = qrCodeUrl.searchParams.get('sig')!;
    expect(url).toBe('https://deploy-preview-42--material-ui.netlify.app/');
    expect(verifyQrCodeSignature(url, signature)).toBe(true);
  });

  it('should skip removed files', async () => {
    mockChangedFiles([
      { filename: 'docs/data/material/components/buttons/buttons.md', status: 'removed' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).not.toContain('buttons.md');
  });

  it('should find a changed doc beyond the first page of files', async () => {
    const fetchFiles = mockChangedFiles([
      ...Array.from({ length: 100 }, (unused, index) => ({
        filename: `docs/data/removed-${index}.md`,
        status: 'removed',
      })),
      { filename: 'docs/data/material/components/buttons/buttons.md', status: 'added' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));
    expect(report?.content).toContain(
      'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/',
    );
    expect(fetchFiles).toHaveBeenCalledTimes(2);
  });

  it('should cap the number of doc links', async () => {
    mockChangedFiles(
      Array.from({ length: 10 }, (unused, index) => ({
        filename: `docs/data/page-${index}/page-${index}.md`,
        status: 'modified',
      })),
    );

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content.match(/<details>/g)).toHaveLength(5);
  });

  it('should escape HTML-special characters in the file path', async () => {
    mockChangedFiles([{ filename: 'docs/data/a<b>&"c/page.md', status: 'modified' }]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).toContain('a&lt;b&gt;&amp;&quot;c');
    expect(report?.content).not.toContain('a<b>');
  });

  it('should fall back to plain links when no signing key is configured', async () => {
    vi.stubEnv('QR_CODE_SECRET', '');
    mockChangedFiles([
      { filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' },
    ]);

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).toContain(
      '- <a href="https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/">docs/data/material/components/buttons/buttons.md</a>',
    );
    expect(report?.content).not.toContain('<details>');
  });
});
