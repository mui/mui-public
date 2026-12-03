import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getOctokit } from '@/lib/github';
import { verifyQrCodeSignature } from '@/lib/qrCode';
import { generateDeployPreviewReport } from './deployPreviewReport';
import type { ReportOptions } from './types';

vi.mock('@/lib/github', () => ({
  getOctokit: vi.fn(),
}));

const mockGetOctokit = vi.mocked(getOctokit);

const mockOctokit = {
  pulls: {
    listFiles: vi.fn(),
  },
};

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
    mockGetOctokit.mockReturnValue(mockOctokit as any);
    mockOctokit.pulls.listFiles.mockResolvedValue({ data: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.clearAllMocks();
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
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [
        { filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' },
        { filename: 'packages/mui-material/src/Button/Button.tsx', status: 'modified' },
      ],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/';
    expect(report?.content).toContain(
      `- <details><summary><a href="${pageUrl}">docs/data/material/components/buttons/buttons.md</a></summary>`,
    );
    expect(report?.content).not.toContain('Button.tsx');
  });

  it('should map a changed Material UI demo file to its public page route', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [{ filename: 'docs/data/material/components/tabs/BasicTabs.js', status: 'modified' }],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-tabs/';
    expect(report?.content).toContain(
      `<a href="${pageUrl}">docs/data/material/components/tabs/BasicTabs.js</a>`,
    );
    expect(report?.content).not.toContain('/material-ui/components/tabs');
  });

  it('should map a changed JSON data file to its page', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [{ filename: 'docs/data/about/teamMembers.json', status: 'modified' }],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/about';
    expect(report?.content).toContain(`<a href="${pageUrl}">`);
    expect(report?.content).toContain('docs/data/about/teamMembers.json</a>');
  });

  it('should dedupe multiple changed files that map to the same page', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [
        { filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' },
        { filename: 'docs/data/material/components/buttons/BasicButtons.tsx', status: 'modified' },
        {
          filename: 'docs/data/material/components/buttons/ContainedButtons.tsx',
          status: 'modified',
        },
      ],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    const pageUrl = 'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/';
    expect(report?.content.match(new RegExp(`href="${pageUrl}"`, 'g'))).toHaveLength(1);
  });

  it('should ignore image and other non-doc assets', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [
        { filename: 'docs/data/material/components/buttons/screenshot.png', status: 'modified' },
        { filename: 'docs/public/static/branding/about/avatar.png', status: 'modified' },
      ],
    });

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
    const fetchManifest = vi.fn().mockResolvedValue(Response.json({ commit: 'abc123', routes }));
    vi.stubGlobal('fetch', fetchManifest);
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: Object.keys(routes).map((filename) => ({ filename, status: 'modified' })),
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));
    const origin = 'https://deploy-preview-42--material-ui-x.netlify.app';
    expect(fetchManifest.mock.calls[0][0].href).toBe(`${origin}/x/preview-routes.json`);
    const expected = [...new Set(Object.values(routes))].map((route) => origin + route);
    const links = [...report!.content.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
    expect(links).toEqual(expected);
    const qrTargets = [...report!.content.matchAll(/<img src="([^"]+)"/g)].map((match) =>
      new URL(match[1].replaceAll('&amp;', '&')).searchParams.get('url'),
    );
    expect(qrTargets).toEqual(expected);
  });

  it.each([
    () => new Response(null, { status: 404 }),
    () =>
      Response.json({ commit: 'previous-head', routes: { 'docs/data/pages.ts': '/x/old-page/' } }),
    () => Response.json({ commit: 'abc123', routes: { 'docs/data/pages.ts': '//example.com/' } }),
    () => Response.json({ commit: 'abc123', routes: { 'docs/data/pages.ts': '/x/../outside/' } }),
  ])(
    'should fall back to the preview root without a matching route from this deploy',
    async (response) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));
      mockOctokit.pulls.listFiles.mockResolvedValue({
        data: [{ filename: 'docs/data/pages.ts', status: 'modified' }],
      });
      const report = await generateDeployPreviewReport(reportOptions('mui/mui-x', 42));
      expect(report?.content).toContain(
        '<a href="https://deploy-preview-42--material-ui-x.netlify.app/">',
      );
      expect(report?.content).not.toContain('docs/data/pages.ts');
    },
  );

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
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [{ filename: 'docs/data/material/components/buttons/buttons.md', status: 'removed' }],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).not.toContain('buttons.md');
  });

  it('should find a changed doc beyond the first page of files', async () => {
    mockOctokit.pulls.listFiles
      .mockResolvedValueOnce({
        data: Array.from({ length: 100 }, (_, i) => ({
          filename: `docs/data/removed-${i}.md`,
          status: 'removed',
        })),
      })
      .mockResolvedValueOnce({
        data: [{ filename: 'docs/data/material/components/buttons/buttons.md', status: 'added' }],
      });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));
    expect(report?.content).toContain(
      'https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/',
    );
    expect(mockOctokit.pulls.listFiles.mock.calls.map(([params]) => params.page)).toEqual([1, 2]);
  });

  it('should cap the number of doc links', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: Array.from({ length: 10 }, (unused, index) => ({
        filename: `docs/data/page-${index}/page-${index}.md`,
        status: 'modified',
      })),
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content.match(/<details>/g)).toHaveLength(5);
  });

  it('should escape HTML-special characters in the file path', async () => {
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [{ filename: 'docs/data/a<b>&"c/page.md', status: 'modified' }],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).toContain('a&lt;b&gt;&amp;&quot;c');
    expect(report?.content).not.toContain('a<b>');
  });

  it('should fall back to plain links when no signing key is configured', async () => {
    vi.stubEnv('QR_CODE_SECRET', '');
    mockOctokit.pulls.listFiles.mockResolvedValue({
      data: [{ filename: 'docs/data/material/components/buttons/buttons.md', status: 'modified' }],
    });

    const report = await generateDeployPreviewReport(reportOptions('mui/material-ui', 42));

    expect(report?.content).toContain(
      '- <a href="https://deploy-preview-42--material-ui.netlify.app/material-ui/react-button/">docs/data/material/components/buttons/buttons.md</a>',
    );
    expect(report?.content).not.toContain('<details>');
  });
});
