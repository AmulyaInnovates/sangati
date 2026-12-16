import { z } from 'zod';
import { setting, setSetting, run } from '../../shared/db.mjs';
import { ToolError } from '../../shared/tool-error.mjs';

export function shopWebsite() { return setting('shop_website'); }

function validatedSite(value) {
  if (value === null || value === '') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password && !url.search && !url.hash) return url.href;
  } catch { /* a missing scheme is not assumed */ }
  throw new ToolError('BAD_WEBSITE', 'Use the full HTTPS address of the shop’s public website, without a login, tracking query or fragment. Nothing was changed.');
}

const source = 'sangati.business: shop website in your book';
export const websiteTools = [
  { name: 'read_shop_website', title: 'Read the shop website', scope: 'R', status: 'ours', built: 'real', source,
    description: 'Reads the website address stored for this shop. It does not look for or guess a website.', input: {},
    handler: () => {
      const website = shopWebsite();
      return { data: { website, ...(website ? {} : { note: 'No shop website is on file. Set it with customers → set_website.' }) } };
    } },
  { name: 'set_shop_website', title: 'Set or clear the shop website', scope: 'A', status: 'ours', built: 'real', source,
    description: 'Keeps one public website address for the shop, used in new customer draft messages and on shop documents. It never visits or sends the link.',
    input: { website: z.string().trim().max(160).optional().describe('The shop’s public HTTPS address. Use clear_website to remove it.'), clear_website: z.boolean().optional().describe('True to clear the saved address.') },
    approvalSpec: ({ website, clear_website }) => {
      if ((!website && !clear_website) || (website && clear_website)) throw new ToolError('BAD_WEBSITE', 'Provide a website to save or choose to clear it, not both.');
      const url = validatedSite(clear_website ? null : website);
      return { action: 'set_shop_website', recipient: 'your shop settings', channel: 'own-store', words: url ? `Set this shop’s website to ${url}.` : 'Clear the shop website.', payload: { website: url } };
    },
    handler: ({ website, clear_website }) => {
      const url = validatedSite(clear_website ? null : website);
      if (url) setSetting('shop_website', url);
      else run('DELETE FROM settings WHERE key = ?', 'shop_website');
      return { data: { website: url, note: 'Nothing was sent. The setting applies to new drafts and documents.',
        undo: url ? 'Clear it with customers (op set_website) and clear_website: true.' : 'There is nothing to take back: the address is already cleared.' } };
    } },
];
