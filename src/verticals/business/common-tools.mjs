// The common layer lives in src/shared/common-tools.mjs now, so people and
// everyday take the same email and form tools rather than copies of them.
// Business takes all four, including registration, which is its own table.

import { commonFor } from '../../shared/common-tools.mjs';

export const commonTools = commonFor('business', ['draft_email', 'send_email', 'fill_form', 'register_person']);
