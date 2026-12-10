// Categorising a statement line. Rules, not a model: the same description always
// lands in the same category, and every line says whether a rule put it there or
// whether it is still uncategorised. A model guessing at "SRI BALAJI STORES" would
// be worse than an honest "Uncategorised".

export const RULES = [
  { category: 'Subscriptions', match: /netflix|spotify|hotstar|prime video|youtube premium|google one|icloud|adobe/i },
  { category: 'Phone and internet', match: /jio|airtel|\bvi\b|vodafone|broadband|act fiber|excitel/i },
  { category: 'Utilities', match: /electricity|bses|tata power|dhbvn|water bill|gas bill|indane|hp gas/i },
  { category: 'Food and groceries', match: /swiggy|zomato|blinkit|zepto|bigbasket|dmart|reliance fresh|kirana/i },
  { category: 'Transport', match: /uber|ola|rapido|irctc|petrol|hpcl|iocl|fastag|metro/i },
  { category: 'Shopping', match: /amazon|flipkart|myntra|ajio|nykaa|meesho/i },
  { category: 'Rent', match: /rent|landlord|lease/i },
  { category: 'Bank charges', match: /charges|gst on|sms charge|annual fee|penalty/i },
  { category: 'Suppliers', match: /gupta wholesale|aggarwal distributors|sharma traders|cash dep|by cash/i },
  { category: 'Income', match: /salary|credit interest|settlement|upi credit from customer/i },
];

export function categorise(description) {
  const text = String(description || '');
  for (const rule of RULES) if (rule.match.test(text)) return rule.category;
  return 'Uncategorised';
}
