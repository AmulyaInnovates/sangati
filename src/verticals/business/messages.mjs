// Message templates. These are templates filled from the shop's own facts, not
// model-written prose: same facts in, same words out. That is deliberate, because
// an approval is bound to exact words and the words must be reproducible.

import { inr } from '../../shared/format.mjs';

const T = {
  dues_reminder: {
    hi: ({ name, shop, number, amount, days }) =>
      `नमस्ते ${name} जी,\n${shop} से याद दिला रहे हैं: बिल ${number} का ${amount} बाकी है, ${days} दिन हो गए हैं।\nसुविधा हो तो UPI से भेज दीजिए या दुकान पर आ जाइए।\nधन्यवाद।`,
    en: ({ name, shop, number, amount, days }) =>
      `Hello ${name},\nA reminder from ${shop}: invoice ${number} for ${amount} is still open, ${days} days past its due date.\nYou can pay by UPI or at the shop whenever it suits you.\nThank you.`,
  },
  followup: {
    hi: ({ name, shop }) =>
      `नमस्ते ${name} जी,\n${shop} से, पिछली बार की बात के बारे में पूछ रहे हैं। जब समय हो तो बता दीजिए।\nधन्यवाद।`,
    en: ({ name, shop }) =>
      `Hello ${name},\nFollowing up from ${shop} on our last conversation. Let me know when you have a moment.\nThank you.`,
  },
};

export function reminderBody({ customerName, shopName, invoiceNumber, amountPaise, daysOverdue, language = 'en', kind = 'dues_reminder' }) {
  const lang = language === 'hi' ? 'hi' : 'en';
  const fn = (T[kind] || T.dues_reminder)[lang];
  return fn({ name: customerName, shop: shopName, number: invoiceNumber, amount: inr(amountPaise), days: daysOverdue });
}

export function enquiryReply({ customerName, shopName }) {
  return `नमस्ते ${customerName} जी,\n${shopName} से। आपका संदेश मिल गया, आज शाम तक सामान का भाव और उपलब्धता बता देंगे।\nधन्यवाद।`;
}

export function broadcastBody({ customerName, shopName, message }) {
  return `नमस्ते ${customerName} जी,\n${shopName} की ओर से: ${message}`;
}

export function purchaseOrderBody({ shopName, supplierName, lines, poNumber }) {
  const body = lines.map((l) => `  ${l.name} (${l.sku}): ${l.qty} ${l.unit} @ ${inr(l.cost_paise)}`).join('\n');
  const total = lines.reduce((sum, l) => sum + l.qty * l.cost_paise, 0);
  return `Purchase order ${poNumber}\nFrom: ${shopName}\nTo: ${supplierName}\n\n${body}\n\nEstimated total: ${inr(total)}\nDelivery to the shop, Sector 15 Market.`;
}

// One reminder per customer, listing every invoice that is past due. This is what
// the daily dues rule produces: a digest, not one message per invoice.
export function duesDigestBody({ customerName, shopName, invoices, totalPaise, language = 'en' }) {
  // Rows from store.unpaidInvoices() name the invoice invoice_number. Printing
  // i.number here put the word "undefined" in a customer's message, so the test
  // suite now checks that no draft ever contains one.
  const lines = invoices.map((i) => `  ${i.invoice_number || i.number}: ${inr(i.amount_due_paise)} (due ${i.due_on})`).join('\n');
  if (language === 'hi') {
    return `नमस्ते ${customerName} जी,\n${shopName} से, इन बिलों का भुगतान बाकी है:\n${lines}\n\nकुल बाकी: ${inr(totalPaise)}\nसुविधा हो तो UPI कर दीजिए या दुकान पर आ जाइए।\nधन्यवाद।`;
  }
  return `Hello ${customerName},\nFrom ${shopName}, these invoices are still open:\n${lines}\n\nTotal due: ${inr(totalPaise)}\nYou can pay by UPI or at the shop.\nThank you.`;
}
