// The only addresses the desktop app opens in the system browser (the page asks, the main process checks).
import { pageUrl, REPO } from './updater.ts';

const SITE = 'https://onairgarage.com';

/** Exact pages: the tool page and the support page in each language, and the project's release page. */
export const EXTERNAL_LINKS: readonly string[] = [
  ...(['en', 'it', 'es'] as const).map((lang) => pageUrl(undefined, lang)),
  ...['', '/it', '/es'].map((prefix) => `${SITE}${prefix}/support/`),
  `https://github.com/${REPO}/releases`,
];

export const SUPPORT_EMAIL = 'hello@onairgarage.com';

/** An address may be opened if it is one of the pages above, a page of this project's releases, or the support mailbox. */
export function isAllowedExternal(url: unknown): boolean {
  if (typeof url !== 'string' || url.length > 300) return false;
  if (url === `mailto:${SUPPORT_EMAIL}`) return true;
  if (EXTERNAL_LINKS.includes(url)) return true;
  return url.startsWith(`https://github.com/${REPO}/releases/tag/`) && !/[\s"'<>]/.test(url);
}
