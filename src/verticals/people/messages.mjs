// Message templates for people. Written from the owner's own facts, and named as
// a template: without a history of his sent messages this cannot claim to sound
// like him, and the tool says so.

import { inr } from '../../shared/format.mjs';

export function birthdayMessage({ name, language = 'en', relation = null, shopName = null }) {
  if (language === 'hi') {
    return `नमस्ते ${name} जी,\nजन्मदिन की बहुत शुभकामनाएं। भगवान आपको खुश रखे, स्वस्थ रखे।\n${shopName ? `${shopName} की ओर से।` : ''}`.trim();
  }
  return `Hello ${name},\nHappy birthday. Wishing you a good year ahead.\n${shopName ? `From all of us at ${shopName}.` : ''}`.trim();
}

export function followupMessage({ name, language = 'en', about = null, shopName = null }) {
  if (language === 'hi') {
    return `नमस्ते ${name} जी,\n${about ? `${about} के बारे में ` : ''}पिछली बात याद रखी। जब समय हो तो बता दीजिए।\n${shopName ? `${shopName} की ओर से।` : ''}`.trim();
  }
  return `Hello ${name},\n${about ? `Following up on ${about}. ` : 'Following up on our last conversation. '}Let me know when you have a moment.\n${shopName ? `From ${shopName}.` : ''}`.trim();
}

export function promiseMessage({ name, promise, dueOn, language = 'en' }) {
  if (language === 'hi') return `नमस्ते ${name} जी,\nयाद दिलाना था: ${promise}${dueOn ? ` (${dueOn} तक)` : ''}।\nमैं इस पर काम कर रहा हूँ।`;
  return `Hello ${name},\nA note on what I promised: ${promise}${dueOn ? ` by ${dueOn}` : ''}.\nI am on it.`;
}

export function amountLine(paise) { return inr(paise); }
