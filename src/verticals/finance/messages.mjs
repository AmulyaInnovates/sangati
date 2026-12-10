// Bill and payment-request templates. Same facts in, same words out, because an
// approval is bound to the exact words.

import { inr } from '../../shared/format.mjs';

export function billReminderBody({ vendor, description, amountPaise, dueOn, shopName, link = null }) {
  return [
    `${vendor}${description ? ` - ${description}` : ''}`,
    `Amount: ${inr(amountPaise)}`,
    `Due: ${dueOn}`,
    link ? `Pay: ${link}` : null,
    '',
    `From ${shopName}.`,
  ].filter((l) => l !== null).join('\n');
}

export function paymentRequestBody({ customerName, amountPaise, invoiceNumber, shopName, link }) {
  return [
    `Hello ${customerName},`,
    `${shopName} here. Invoice ${invoiceNumber} for ${inr(amountPaise)} is still open.`,
    link ? `You can pay the exact amount here: ${link}` : 'You can pay by UPI or at the shop.',
    'Thank you.',
  ].join('\n');
}
