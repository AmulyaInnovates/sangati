import assert from 'node:assert/strict';
import { OWNER_REQUIRED, ownerForLicence } from '../api/_owner.mjs';
import { PUBLIC_PREVIEW_ACCOUNT } from '../src/shared/public-preview.mjs';

const lic = { account: 'book-a', uid: 'subject-a' };
const req = (approval_id) => ({ headers: { 'x-owner-session': 'verified-fixture' }, body: { approval_id } });
const session = (sub) => async () => ({ ok: true, sub });
const authorize = async (request, licence, verify) =>
  (await ownerForLicence(request, licence, verify)) ? null : OWNER_REQUIRED;

assert.deepEqual(await ownerForLicence(req('pending-id'), lic, session('subject-a')), { id: 'subject-a' });
console.log('  ok    the signed licence binds a verified owner to the book');
for (const id of ['pending-id', 'unknown-id']) {
  assert.equal(await authorize(req(id), lic, session('subject-b')), OWNER_REQUIRED);
}
console.log('  ok    a different signed-in subject gets the same refusal independent of the approval id');
assert.equal(await authorize(req('pending-id'), { account: 'book-a' }, session('subject-b')), OWNER_REQUIRED);
assert.equal(await authorize(req('pending-id'), { account: 'book-a', uid: '' }, session('book-a')), OWNER_REQUIRED);
assert.equal(await authorize(req('pending-id'), { ...lic, demo: true }, session('subject-a')), OWNER_REQUIRED);
assert.equal(await authorize(req('pending-id'), lic, async () => ({ ok: false, sub: 'subject-a' })), OWNER_REQUIRED);
assert.equal(await authorize({ headers: {} }, lic, session('subject-a')), OWNER_REQUIRED);
console.log('  ok    a demo, unverified session or missing owner binding cannot make owner changes');
assert.deepEqual(await ownerForLicence(req('pending-id'), { account: 'subject-a' }, session('subject-a')), { id: 'subject-a' });
console.log('  ok    a signed licence naming the Clerk subject as its account can still approve');

assert.deepEqual(await ownerForLicence(req('pending-id'), { account: PUBLIC_PREVIEW_ACCOUNT, demo: true }, session('subject-b')), { id: 'preview-visitor' });
assert.equal(await ownerForLicence({ headers: {} }, { account: PUBLIC_PREVIEW_ACCOUNT, demo: true }, session('subject-b')), null);
assert.equal(await ownerForLicence(req('pending-id'), { account: 'buyer-test', demo: true }, session('subject-b')), null);
console.log('  ok    only a verified visitor to the published preview can make demo changes');
