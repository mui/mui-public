import { getOctokit } from '@/lib/github';
import { repositories } from '@/constants';
import { signQrCodeUrl } from '@/lib/qrCode';
import { escapeHtml } from '@/utils/dom';
import { getPreviewRouteFormatter } from './previewRoutes';
import type { ReportOptions, ReportResult } from './types';

export const DEPLOY_PREVIEW_SECTION_TITLE = 'Deploy preview';

const MAX_DOC_LINKS = 5;

/**
 * Formats a link with a collapsible QR code for opening it on a phone.
 * Falls back to a plain HTML link when no signing key is configured.
 * Single-line HTML so it renders correctly inside markdown list items.
 */
function formatLinkWithQr(label: string, url: string): string {
  const safeLabel = escapeHtml(label);
  const safeUrl = escapeHtml(url);
  const qrCodeUrl = signQrCodeUrl(url);
  if (!qrCodeUrl) {
    return `<a href="${safeUrl}">${safeLabel}</a>`;
  }
  return `<details><summary><a href="${safeUrl}">${safeLabel}</a></summary><br><img src="${escapeHtml(qrCodeUrl)}" width="150" alt="QR code for ${safeLabel}"></details>`;
}

export async function generateDeployPreviewReport(
  options: ReportOptions,
): Promise<ReportResult | null> {
  const { repo, prNumber } = options;

  const rawConfig = repositories.get(repo)?.prComment?.netlifyDocs;

  if (!rawConfig) {
    return null;
  }

  const repoName = repo.split('/')[1];
  const siteId = (typeof rawConfig === 'object' && rawConfig.siteId) || repoName;
  const previewUrl = `https://deploy-preview-${prNumber}--${siteId}.netlify.app/`;
  const config = typeof rawConfig === 'object' ? rawConfig : undefined;
  const formatDocPath = config?.routeManifest
    ? await getPreviewRouteFormatter(
        new URL(config.routeManifest, previewUrl),
        options.commitSha,
        config.formatDocPath,
      )
    : config?.formatDocPath;

  if (!formatDocPath) {
    return {
      content: `## ${DEPLOY_PREVIEW_SECTION_TITLE}\n\n${formatLinkWithQr(previewUrl, previewUrl)}`,
    };
  }

  const [owner, repoSegment] = repo.split('/');
  const octokit = getOctokit();

  // Page URL without the fragment -> full URL -> first matching filename.
  const linksByPage = new Map<string, Map<string, string>>();
  const filePages = octokit.paginate.iterator(octokit.rest.pulls.listFiles, {
    owner,
    repo: repoSegment,
    pull_number: prNumber,
    per_page: 100,
  });
  for await (const { data: files } of filePages) {
    for (const file of files) {
      const docPath = file.status === 'removed' ? null : formatDocPath(file.filename);
      if (docPath) {
        const url = new URL(docPath, previewUrl).href;
        const pageUrl = url.split('#')[0];
        const pageLinks = linksByPage.get(pageUrl) ?? new Map<string, string>();
        if (!pageLinks.has(url)) {
          pageLinks.set(url, file.filename);
        }
        linksByPage.set(pageUrl, pageLinks);
      }
    }
    if (linksByPage.size >= MAX_DOC_LINKS) {
      break;
    }
  }
  // Link each page once before a second fragment of the same page.
  const linksPerPage = [...linksByPage.values()].map((pageLinks) => [...pageLinks]);
  const docLinks = [
    ...linksPerPage.map(([firstLink]) => firstLink),
    ...linksPerPage.flatMap(([, ...otherLinks]) => otherLinks),
  ]
    .slice(0, MAX_DOC_LINKS)
    .map(([url, filePath]) => ({ filePath, url }));

  let markdown = `## ${DEPLOY_PREVIEW_SECTION_TITLE}\n\n`;

  if (docLinks.length > 0) {
    markdown += docLinks.map((link) => `- ${formatLinkWithQr(link.filePath, link.url)}`).join('\n');
  } else {
    markdown += formatLinkWithQr(previewUrl, previewUrl);
  }

  return { content: markdown };
}
