// A valid Clerk session authenticates a person, not their right to this book.
// The signed licence links them to the book, either with an explicit owner UID
// or by naming their Clerk subject as the account itself.
import { isPublicPreview } from '../src/shared/public-preview.mjs';
import { verifySession } from './_clerk.mjs';

export const OWNER_REQUIRED = Object.freeze({
  error: 'OWNER_SESSION_REQUIRED',
  message: 'Sign in as the owner of this account to make this change.',
});

export async function ownerForLicence(req, licence, verify = verifySession) {
  const token = String(req.headers['x-owner-session'] || '').trim();
  const expected = Object.hasOwn(licence, 'uid') ? licence.uid : licence.account;
  if (!token || (!isPublicPreview(licence) && (licence.demo || typeof expected !== 'string' || !expected))) return null;
  try {
    const session = await verify(token);
    return session?.ok && session.sub && (isPublicPreview(licence) || session.sub === expected) ? { id: isPublicPreview(licence) ? 'preview-visitor' : session.sub } : null;
  } catch {
    return null;
  }
}
