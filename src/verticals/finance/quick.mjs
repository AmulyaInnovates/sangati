// Small money arithmetic a person asks for in one sentence: what an EMI comes to,
// what a discount leaves, what the GST inside a price is. Each one is a read: it
// takes numbers and answers, and it never writes, sends or spends.
//
// Every figure is returned twice, in paise and as the rupees a person reads, so a
// caller never formats money itself.

import { z } from 'zod';
import { inr } from '../../shared/format.mjs';

const rupees = (paise) => Math.round(Number(paise));
const both = (paise) => ({ paise: rupees(paise), display: inr(rupees(paise)) });

export const quickFinanceTools = [
  {
    name: 'emi_calculator',
    title: 'What a loan repayment comes to each month',
    description: 'The monthly payment for a loan, from the amount, the yearly interest rate and the number of months, plus what the whole thing costs and how much of that is interest. Straight declining-balance arithmetic on the numbers given; it is not a lender\'s quote.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      amount: z.number().positive().describe('The amount borrowed, in rupees.'),
      annual_rate: z.number().min(0).max(100).describe('The yearly interest rate, as a percentage: 11.5 for 11.5%.'),
      months: z.number().int().min(1).max(600).describe('How many months the loan runs.'),
    },
    handler: ({ amount, annual_rate, months }) => {
      const principal = amount * 100;
      const r = annual_rate / 1200;
      const emi = r === 0 ? principal / months : (principal * r * (1 + r) ** months) / ((1 + r) ** months - 1);
      const total = emi * months;
      return {
        data: {
          amount: both(principal),
          months,
          annual_rate,
          monthly_payment: both(emi),
          total_paid: both(total),
          interest_paid: both(total - principal),
          reading: 'Declining balance on the rate given. A lender\'s own schedule is the authority.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.monthly_payment?.display || ''} a month`,
  },
  {
    name: 'simple_interest_calculator',
    title: 'Simple interest on an amount',
    description: 'Simple interest for a sum over a number of years at a yearly rate, with the total to repay. Interest is charged on the original sum only, which is what "simple" means.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      amount: z.number().positive().describe('The sum, in rupees.'),
      annual_rate: z.number().min(0).max(100).describe('The yearly rate, as a percentage.'),
      years: z.number().positive().max(60).describe('How many years.'),
    },
    handler: ({ amount, annual_rate, years }) => {
      const principal = amount * 100;
      const interest = (principal * annual_rate * years) / 100;
      return {
        data: {
          amount: both(principal),
          annual_rate,
          years,
          interest: both(interest),
          total: both(principal + interest),
          reading: 'Simple interest: the rate is charged on the original sum each year, not on the interest already added.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.interest?.display || ''} interest`,
  },
  {
    name: 'compound_interest_calculator',
    title: 'What a sum grows to with compound interest',
    description: 'What an amount becomes when interest is added back and earns interest too, for a yearly rate, a number of years and how often it compounds in a year.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      amount: z.number().positive().describe('The sum, in rupees.'),
      annual_rate: z.number().min(0).max(100).describe('The yearly rate, as a percentage.'),
      years: z.number().positive().max(60).describe('How many years.'),
      compounds_per_year: z.number().int().min(1).max(365).default(1).describe('How often interest is added in a year: 1 yearly, 4 quarterly, 12 monthly.'),
    },
    handler: ({ amount, annual_rate, years, compounds_per_year = 1 }) => {
      const principal = amount * 100;
      const n = compounds_per_year;
      const amountAfter = principal * (1 + annual_rate / (100 * n)) ** (n * years);
      return {
        data: {
          amount: both(principal),
          annual_rate,
          years,
          compounds_per_year: n,
          final_amount: both(amountAfter),
          interest_earned: both(amountAfter - principal),
          reading: 'Interest is added back and earns interest after that. A bank\'s own schedule is the authority.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.final_amount?.display || ''} at the end`,
  },
  {
    name: 'split_bill_calculator',
    title: 'Split a bill between people',
    description: 'Divides a total between a number of people, optionally adding a tip percentage first, and says what each one pays and whether the last person has to round. Read only: it moves no money.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      total: z.number().positive().describe('The bill total, in rupees.'),
      people: z.number().int().min(1).max(100).describe('How many people share it.'),
      tip_percent: z.number().min(0).max(100).default(0).describe('Tip to add before splitting, as a percentage.'),
    },
    handler: ({ total, people, tip_percent = 0 }) => {
      const base = total * 100;
      const withTip = base + (base * tip_percent) / 100;
      const each = Math.round(withTip / people);
      return {
        data: {
          total: both(base),
          tip_percent,
          tip: both(withTip - base),
          total_with_tip: both(withTip),
          people,
          each_pays: both(each),
          rounding: withTip - each * people === 0 ? 'exact' : `the last person pays ${inr(withTip - each * (people - 1))}`,
          reading: 'Each share is rounded to the paise, and the last person pays the remainder. It calculates only; nobody is asked for money here.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.each_pays?.display || ''} each`,
  },
  {
    name: 'gst_on_amount',
    title: 'The GST inside a price, or on top of one',
    description: 'Splits a price into the amount before tax and the GST, when the price already includes it, or adds GST to an amount that does not. The rate is the one given, which is the owner\'s to know.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      amount: z.number().positive().describe('The price, in rupees.'),
      rate: z.number().min(0).max(100).describe('The GST rate as a percentage: 5, 12, 18, 28.'),
      includes_gst: z.boolean().default(true).describe('true when the amount already includes the GST, false to add it on top.'),
    },
    handler: ({ amount, rate, includes_gst = true }) => {
      const price = amount * 100;
      const base = includes_gst ? price / (1 + rate / 100) : price;
      const gst = includes_gst ? price - base : (price * rate) / 100;
      return {
        data: {
          amount_given: both(price),
          rate,
          includes_gst,
          before_gst: both(base),
          gst: both(gst),
          total: both(base + gst),
          reading: 'One rate on the whole amount. A bill with items at different rates is added up row by row, not with this.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.gst?.display || ''} GST`,
  },
  {
    name: 'discount_calculator',
    title: 'What a discount leaves',
    description: 'The price after a percentage discount, how much came off, and the effective discount when a second one is applied on top.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: 'sangati.finance.quick: arithmetic on the numbers given',
    input: {
      price: z.number().positive().describe('The marked price, in rupees.'),
      discount_percent: z.number().min(0).max(100).describe('The discount, as a percentage.'),
      second_discount_percent: z.number().min(0).max(100).default(0).describe('A further discount on what is left, as a percentage.'),
    },
    handler: ({ price, discount_percent, second_discount_percent = 0 }) => {
      const marked = price * 100;
      const afterFirst = marked - (marked * discount_percent) / 100;
      const final = afterFirst - (afterFirst * second_discount_percent) / 100;
      return {
        data: {
          marked_price: both(marked),
          discount_percent,
          second_discount_percent,
          after_first_discount: both(afterFirst),
          final_price: both(final),
          total_discount: both(marked - final),
          effective_percent: Number((((marked - final) / marked) * 100).toFixed(2)),
          reading: 'Two discounts one after the other are not added: the second applies to what is left.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.final_price?.display || ''} after discount`,
  },
];
