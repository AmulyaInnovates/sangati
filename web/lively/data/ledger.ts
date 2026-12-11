// Real records for the landing page, taken from data/sangati.db and logs/audit.jsonl.
// Nothing here is invented: the approval, its words, the audit lines and the tool
// counts are the same records the MCP server holds.

export type Area = { id: string; name: string; tools: number };

export const AREAS: Area[] = [
  { id: "business", name: "Business", tools: 26 },
  { id: "finance", name: "Finance", tools: 10 },
  { id: "time", name: "Time", tools: 12 },
  { id: "health", name: "Health", tools: 15 },
  { id: "people", name: "People", tools: 16 },
  { id: "everyday", name: "Everyday", tools: 21 },
];

export const TOTAL_TOOLS = AREAS.reduce((sum, a) => sum + a.tools, 0);
export const RULE_COUNT = 23;

export const APPROVAL = {
  id: "apr_5bd40532",
  action: "send_whatsapp_message",
  to: "+91 90000 00011",
  words: "नमस्ते Ramesh Yadav जी, Sharma General Store से याद दिला रहे हैं: बिल INV-2411 का ₹4,850.00 बाकी है, 41 दिन हो गए हैं। सुविधा हो तो UPI से भेज दीजिए या दुकान पर आ जाइए। धन्यवाद।",
  bound: "bound to these words and this number \u00b7 single use \u00b7 expires 10:18",
  executed: "sent out_56551daa to +91 90000 00011",
  refused: "that approval was already used. One approval, one act.",
};
