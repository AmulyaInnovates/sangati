// Financial management: 4 tools, all about position. No leaf moves money.
// None of these are built: every one of them needs a bank feed or a price source
// we do not have, and the honest version of a payment is a link, not a debit.

import { z } from 'zod';
import { stubTool } from '../../shared/stub-tool.mjs';

const AA = 'India\'s Account Aggregator framework. A third party can only pull bank data as a regulated entity or through an AA partner.';

export const financeTools = [
  stubTool({
    name: 'track_expenses_and_subscriptions',
    title: 'Tracking expenses and subscriptions',
    scope: 'R·D',
    status: 'close',
    description: 'Categorises spending and flags new subscriptions and price rises from imported statements.',
    input: {
      statement_path: z.string().optional().describe('Path to a statement file to import.'),
      month: z.string().optional().describe('YYYY-MM to summarise.'),
    },
    blockedOn: `Live bank data needs ${AA} A CSV import is buildable today but has not been built.`,
    plannedSource: 'the shop\'s bank statement (CSV or PDF import) until an Account Aggregator feed exists',
    wouldDo: 'Read a statement, group spend by category, and flag a subscription that appeared or went up.',
  }),
  stubTool({
    name: 'manage_bills_and_payments',
    title: 'Managing bills and payments',
    scope: 'D·A',
    status: 'ours',
    description: 'Reminds about a bill and prepares a payment link.',
    input: {
      bill_id: z.string().optional(),
      amount_paise: z.number().int().optional(),
      due_on: z.string().optional().describe('YYYY-MM-DD'),
    },
    blockedOn: 'Not built. Note the ceiling even when it is: no tool moves money. The honest version produces a payment link and a person pays.',
    plannedSource: 'the bill itself (email or photo) plus a payment-link provider',
    wouldDo: 'Draft the reminder, produce a payment link for the exact amount, and stop there.',
  }),
  stubTool({
    name: 'compare_service_providers',
    title: 'Comparing service providers',
    scope: 'R',
    status: 'ours',
    description: 'Compares broadband, insurance or electricity tariffs.',
    input: { category: z.enum(['broadband', 'insurance', 'electricity']), city: z.string().optional() },
    blockedOn: 'No clean price source. Tariffs are published as PDFs, postcodes decide the price, and there is no API to compare them.',
    plannedSource: 'provider tariff pages, read and normalised by us (not built)',
    wouldDo: 'Put three comparable tariffs side by side for the address, with the date each price was read.',
  }),
  stubTool({
    name: 'understand_cash_flow_and_budgets',
    title: 'Understanding cash flow and budgets',
    scope: 'R',
    status: 'ours',
    description: 'Shows money in, money out and what is left.',
    input: { months: z.number().int().min(1).max(24).default(6) },
    blockedOn: 'Sits on the two tools above, so it is only as good as they are. Neither is built.',
    plannedSource: 'imported statements plus the shop\'s own invoices',
    wouldDo: 'Show the last six months of money in and out and name the month that broke the pattern.',
  }),
];

export const financeVertical = {
  id: 'finance',
  name: 'Financial management',
  mcpName: 'sangati-finance',
  summary: 'Four tools about position. None of them moves money, and none is built yet.',
  tools: financeTools,
};
