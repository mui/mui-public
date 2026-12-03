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
    ? await getPreviewRouteFormatter(new URL(config.routeManifest, previewUrl), options.commitSha)
    : config?.formatDocPath;

  if (!formatDocPath) {
    return {
      content: `## ${DEPLOY_PREVIEW_SECTION_TITLE}\n\n${formatLinkWithQr(previewUrl, previewUrl)}`,
    };
  }

  const [owner, repoSegment] = repo.split('/');
  const octokit = getOctokit();

  const docLinksByUrl = new Map<string, string>(); // full URL (including fragment) -> first matching filename
  for (let page = 1; docLinksByUrl.size < MAX_DOC_LINKS; page += 1) {
    // eslint-disable-next-line no-await-in-loop -- Stop fetching as soon as the comment is full.
    const { data: files } = await octokit.pulls.listFiles({
      owner,
      repo: repoSegment,
      pull_number: prNumber,
      per_page: 100,
      page,
    });
    for (const file of files) {
      const docPath = file.status === 'removed' ? null : formatDocPath(file.filename);
      if (docPath) {
        const url = new URL(docPath, previewUrl).toString();
        if (!docLinksByUrl.has(url)) {
          docLinksByUrl.set(url, file.filename);
        }
        if (docLinksByUrl.size === MAX_DOC_LINKS) {
          break;
        }
      }
    }
    if (files.length < 100) {
      break;
    }
  }
  const docLinks = [...docLinksByUrl].map(([url, filePath]) => ({ filePath, url }));

  let markdown = `## ${DEPLOY_PREVIEW_SECTION_TITLE}\n\n`;

  if (docLinks.length > 0) {
    markdown += docLinks.map((link) => `- ${formatLinkWithQr(link.filePath, link.url)}`).join('\n');
  } else {
    markdown += formatLinkWithQr(previewUrl, previewUrl);
  }

  return { content: markdown };
}
