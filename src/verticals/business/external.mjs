// The external leaves live in src/shared/leaves.mjs, shared by every vertical.
// Business takes all seven; the other five take the ones that belong to them.
// Kept as a file of its own so an existing import keeps working.

import { leavesFor } from '../../shared/leaves.mjs';

export const externalTools = leavesFor('business', [
  'zapier_action', 'google_read', 'google_write', 'payment_link',
  'list_store_read', 'list_store_append', 'fetch_page',
  'docs_lookup', 'repo_read', 'topic_lookup',
]);
