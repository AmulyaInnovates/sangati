// A UPI payment link. This is the honest ceiling for money in this repo: the link
// asks the payer's own app for the exact amount, and a person taps it. Nothing in
// this build moves money, holds a card or debits an account.

import { setting } from './db.mjs';

export function shopVpa() { return setting('shop_upi'); }
export function shopPayeeName() { return setting('shop_name') || 'Shop'; }

export function upiLink({ amountPaise, note = 'Bill payment', vpa = null, payeeName = null }) {
  const pa = vpa || shopVpa();
  if (!pa) return null;
  const amt = (Number(amountPaise) / 100).toFixed(2);
  const params = new URLSearchParams({
    pa, pn: payeeName || shopPayeeName(), am: amt, cu: 'INR', tn: note,
  });
  return `upi://pay?${params.toString()}`;
}

export function upiExplain(link) {
  return link
    ? `UPI link for the exact amount: ${link}. The payer taps it in their own UPI app. This build does not move money.`
    : 'No UPI id is set for this shop (settings key shop_upi), so there is no link to build. Set it on the shop and this returns a real link.';
}
