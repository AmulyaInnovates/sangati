// The deeper half of everyday: the household's dates and money, and the links
// that open somebody else's app. Nothing here books, orders or pays.

import { z } from 'zod';
import { ToolError } from '../../shared/registry.mjs';
import { inr } from '../../shared/format.mjs';
import { addDays, daysBetween, ymd, isRealDate } from '../../shared/time.mjs';
import { all } from '../../shared/db.mjs';
import * as store from './store.mjs';
import * as extra from './extras.mjs';
import { PLATFORMS, DROPPED, VERIFIED, platformsFor, uberLinks } from './links.mjs';
import { nothingYet } from '../../shared/nothing-yet.mjs';
import { requireGiven } from '../../shared/args.mjs';

export const everydayExtraTools = [
  {
    name: 'add_renewal',
    title: 'Add a renewal or a warranty',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes one date the household has to meet: an insurance renewal, a licence, an AMC, a warranty that runs out. It stops for one yes because it writes a date someone will act on. It does not renew anything with anyone.',
    source: extra.SOURCE.renewals,
    input: {
      what: z.string().describe('What it is: "two-wheeler insurance", "RO AMC", "fridge warranty".'),
      due_on: z.string().describe('YYYY-MM-DD, the date it runs out.'),
      kind: z.enum(['renewal', 'warranty', 'amc', 'licence', 'insurance']).default('renewal'),
      with_party: z.string().optional().describe('The insurer, the shop, the company.'),
      reference: z.string().optional().describe('Policy or invoice number.'),
      remind_days: z.number().int().min(1).max(180).default(30).describe('How many days before it is due to count it as coming up.'),
      amount_paise: z.number().int().min(0).optional().describe('What it will cost to renew, in paise, when that is known.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_renewal', recipient: args.with_party || 'own-store', channel: 'own-store',
      words: `${args.what} due ${args.due_on}${args.with_party ? ` (${args.with_party})` : ''}`,
      payload: { what: args.what, due_on: args.due_on },
    }),
    handler: (args) => {
      const row = extra.addRenewal({
        what: args.what, kind: args.kind || 'renewal', withParty: args.with_party || null,
        reference: args.reference || null, dueOn: args.due_on, remindDays: args.remind_days ?? 30,
        amountPaise: args.amount_paise ?? null, notes: args.notes || null,
      });
      return { data: { renewal: row, days_left: -daysBetween(String(row.due_on).slice(0, 10)) } };
    },
    summary: (a, env) => `${env?.data?.renewal?.what || a.what} due ${a.due_on}`,
  },
  {
    name: 'read_renewals',
    title: 'Read what is due to renew, and what is still in warranty',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Everything with a date in the next N days, or already past: what it is, who it is with, how many days are left, and whether it is inside its own reminder window. Warranties are marked as warranties so they are not read as bills.',
    source: extra.SOURCE.renewals,
    input: { days_ahead: z.number().int().min(1).max(365).default(60) },
    handler: ({ days_ahead = 60 }) => {
      const rows = extra.renewals({ days: days_ahead });
      const dueSoon = rows.filter((r) => !r.overdue && r.inside_reminder);
      return {
        data: {
          days_ahead,
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a renewal date', 'everyday renewals (op add)'),
          overdue: rows.filter((r) => r.overdue),
          due_soon: dueSoon,
          later: rows.filter((r) => !r.overdue && !r.inside_reminder),
          reading: 'Only dates written down here. A policy someone else renews for you is not in this list.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} due in ${a.days_ahead || 60} days`,
  },
  {
    name: 'add_subscription',
    title: 'Add a subscription',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes one repeating charge: what it is for, what it costs, how often, and when the next one is. It stops for one yes because it writes a money figure. Nothing is cancelled or paid from here.',
    source: extra.SOURCE.subscriptions,
    input: {
      service: z.string(),
      amount_paise: z.number().int().min(0).describe('In paise. Rs 499 is 49900.'),
      cycle: z.enum(['monthly', 'quarterly', 'yearly']).default('monthly'),
      next_on: z.string().optional().describe('YYYY-MM-DD, when the next charge lands.'),
      card_note: z.string().optional().describe('Which card or UPI mandate it is on, in words.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_subscription', recipient: 'own-store', channel: 'own-store',
      words: `${args.service}: ${inr(args.amount_paise)} ${args.cycle || 'monthly'}${args.next_on ? `, next on ${args.next_on}` : ''}`,
      payload: { service: args.service, amount_paise: args.amount_paise, cycle: args.cycle || 'monthly' },
    }),
    handler: (args) => {
      const row = extra.addSubscription({
        service: args.service, amountPaise: args.amount_paise, cycle: args.cycle || 'monthly',
        nextOn: args.next_on || null, cardNote: args.card_note || null, notes: args.notes || null,
      });
      const all = extra.subscriptions({ status: 'all' });
      return {
        data: {
          subscription: { ...row, amount_display: inr(row.amount_paise) },
          monthly_total_display: inr(all.monthly_total_paise),
        },
      };
    },
    summary: (a, env) => `${env?.data?.subscription?.service || a.service} added`,
  },
  {
    name: 'read_subscriptions',
    title: 'Read what the subscriptions cost',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Every subscription on file with what it costs a month and a year, the monthly and yearly totals, and the next charge. A yearly charge is divided by twelve for the monthly figure and the division is shown, so a yearly plan is not read as a monthly one.',
    source: extra.SOURCE.subscriptions,
    input: { status: z.enum(['active', 'all']).default('active') },
    handler: ({ status = 'active' }) => {
      const out = extra.subscriptions({ status });
      return {
        data: {
          count: out.rows.length,
          nothing_yet: out.rows.length ? undefined : nothingYet('a subscription', 'everyday subscriptions (op add)'),
          monthly_total_display: inr(out.monthly_total_paise),
          yearly_total_display: inr(out.yearly_total_paise),
          next_charge: out.next_charge ? { service: out.next_charge.service, on: out.next_charge.next_on, in_days: out.next_charge.days_to_next_charge, amount_display: inr(out.next_charge.amount_paise) } : null,
          subscriptions: out.rows.map((s) => ({
            id: s.id, service: s.service, amount_display: inr(s.amount_paise), cycle: s.cycle,
            monthly_display: inr(s.monthly_paise), yearly_display: inr(s.yearly_paise),
            next_on: s.next_on, days_to_next_charge: s.days_to_next_charge, card_note: s.card_note, status: s.status,
          })),
          reading: 'Only subscriptions written down here. A charge nobody recorded is not in the total, and the bank feed is the authority on what was actually debited.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} subscription(s), ${env?.data?.monthly_total_display || ''} a month`,
  },
  {
    name: 'file_notice',
    title: 'File a notice from school or the society',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Files one notice: where it came from, what it says, and what has to be done by when. It stops for one yes because it writes a task with a date. It does not reply to anyone or pay anything the notice asks for.',
    source: extra.SOURCE.notices,
    input: {
      source: z.enum(['school', 'society', 'building', 'bank', 'other']),
      title: z.string(),
      body: z.string().optional().describe('What the notice says, in a line or two.'),
      received_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
      action_by: z.string().optional().describe('YYYY-MM-DD, the date the notice asks something by.'),
      action: z.string().optional().describe('What has to be done: "pay the maintenance", "send the form".'),
    },
    approvalSpec: (args) => ({
      action: 'file_notice', recipient: args.source, channel: 'own-store',
      words: `Notice from ${args.source}: ${args.title}${args.action_by ? ` by ${args.action_by}` : ''}`,
      payload: { source: args.source, title: args.title, action_by: args.action_by || null },
    }),
    handler: (args) => {
      const row = extra.fileNotice({
        source: args.source, title: args.title, body: args.body || null,
        receivedOn: args.received_on || null, actionBy: args.action_by || null, action: args.action || null,
      });
      return { data: { notice: row, note: 'Filed here. Nothing was replied to and nothing was paid.' } };
    },
    summary: (a, env) => `${env?.data?.notice?.title || a.title} filed`,
  },
  {
    name: 'read_notices',
    title: 'Read the notices still open',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Open notices with what they ask for, the date it is asked by, and how many days are left. A notice with no date is listed without one rather than given a made-up deadline.',
    source: extra.SOURCE.notices,
    input: {
      days_ahead: z.number().int().min(1).max(180).default(30),
      include_done: z.boolean().default(false),
    },
    handler: ({ days_ahead = 30, include_done = false }) => {
      const rows = extra.notices({ days: days_ahead, includeDone: include_done });
      return {
        data: {
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a notice', 'everyday notices (op file)'),
          overdue: rows.filter((n) => n.overdue),
          notices: rows,
          reading: 'Only notices filed here. A circular that came home in a school bag and was never photographed is invisible to this list.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} notice(s)`,
  },
  {
    name: 'add_delivery',
    title: 'Track a parcel',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Writes down a parcel on its way: what it is, from whom, the tracking number and the carrier, when it should arrive and the last day it can be returned. It stops for one yes because it writes a date someone will act on. It does not call the courier or read a tracking site.',
    source: extra.SOURCE.deliveries,
    input: {
      item: z.string(),
      vendor: z.string().optional(),
      tracking_no: z.string().optional(),
      carrier: z.string().optional(),
      ordered_on: z.string().optional(),
      expected_on: z.string().optional().describe('YYYY-MM-DD, the day it should arrive.'),
      return_by: z.string().optional().describe('YYYY-MM-DD, the last day it can go back.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_delivery', recipient: args.vendor || 'own-store', channel: 'own-store',
      words: `${args.item}${args.vendor ? ` from ${args.vendor}` : ''}${args.expected_on ? `, expected ${args.expected_on}` : ''}`,
      payload: { item: args.item, tracking_no: args.tracking_no || null },
    }),
    handler: (args) => {
      const row = extra.addDelivery({
        item: args.item, vendor: args.vendor || null, trackingNo: args.tracking_no || null,
        carrier: args.carrier || null, orderedOn: args.ordered_on || null,
        expectedOn: args.expected_on || null, returnBy: args.return_by || null, notes: args.notes || null,
      });
      return { data: { delivery: row, note: 'Written down here. No courier was contacted.' } };
    },
    summary: (a, env) => `${env?.data?.delivery?.item || a.item} tracked`,
  },
  {
    name: 'read_deliveries',
    title: 'Read the parcels on their way',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Parcels still on their way with the day they were expected, whether that day has passed, and the return window closing within three days. It reads only what was written down; the courier\'s own page is the authority on where a parcel actually is.',
    source: extra.SOURCE.deliveries,
    input: { status: z.enum(['in_transit', 'all']).default('in_transit') },
    handler: ({ status = 'in_transit' }) => {
      const rows = extra.deliveries({ status });
      return {
        data: {
          count: rows.length,
          nothing_yet: rows.length ? undefined : nothingYet('a parcel', 'everyday parcels (op add)'),
          late: rows.filter((d) => d.late),
          returns_closing: rows.filter((d) => d.return_closing && (d.return_days_left ?? -1) >= 0),
          parcels: rows,
          reading: 'Only parcels written down here, and only the dates that were known when they were added. A courier that reschedules does not update this row.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} parcel(s)`,
  },
  {
    name: 'add_list_item',
    title: 'Add to the household list',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Adds one item to the household list, with how often it comes round: once, weekly, fortnightly or monthly. It stops for one yes because it writes what the house is meant to buy.',
    source: extra.SOURCE.list,
    input: {
      item: z.string(),
      qty: z.string().optional().describe('"2 kg", "1 packet".'),
      cadence: z.enum(['once', 'weekly', 'fortnightly', 'monthly']).default('once'),
      next_on: z.string().optional().describe('YYYY-MM-DD. Defaults to today, which means it is due now.'),
      notes: z.string().optional(),
    },
    approvalSpec: (args) => ({
      action: 'add_list_item', recipient: 'own-store', channel: 'own-store',
      words: `${args.item}${args.qty ? ` (${args.qty})` : ''}, ${args.cadence || 'once'}`,
      payload: { item: args.item, cadence: args.cadence || 'once' },
    }),
    handler: (args) => {
      const row = extra.addListItem({
        item: args.item, qty: args.qty || null, cadence: args.cadence || 'once',
        nextOn: args.next_on || null, notes: args.notes || null,
      });
      return { data: { item: row } };
    },
    summary: (a, env) => `${env?.data?.item?.item || a.item} on the list`,
  },
  {
    name: 'read_household_list',
    title: 'Read the household list',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The list as it stands: what is due now, what comes round again and when, and what was bought last. A repeating item stays on the list and moves to its next date when it is marked bought.',
    source: extra.SOURCE.list,
    input: { include_bought: z.boolean().default(false) },
    handler: ({ include_bought = false }) => {
      const rows = extra.listItems({ includeBought: include_bought });
      return {
        data: {
          count: rows.length,
          due_now: rows.filter((r) => r.due_now),
          later: rows.filter((r) => !r.due_now),
          items: rows,
          reading: 'Only what was put on the list. Nothing here orders anything: the list is what you take to the shop.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.due_now?.length ?? 0} due now`,
  },
  {
    name: 'mark_list_item_bought',
    title: 'Mark a list item bought',
    scope: 'A',
    status: 'ours',
    built: 'real',
    description: 'Records that an item was bought, and for a repeating item moves it to its next date instead of removing it. A once-only item is closed. It stops for one yes because it changes what the house is waiting on.',
    source: extra.SOURCE.list,
    input: {
      item: z.string().describe('The item name or id, as it is on the list.'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    approvalSpec: (args) => {
      const rows = extra.listItems({ includeBought: true });
      const s = String(args.item).toLowerCase();
      const found = rows.find((r) => r.id === args.item) || rows.find((r) => r.item.toLowerCase().includes(s));
      requireGiven(args, ['item'], 'Ticking something off the list');
      if (!found) throw new ToolError('ITEM_NOT_FOUND', `No list item matching "${args.item}".`);
      return {
        action: 'mark_list_item_bought', recipient: 'own-store', channel: 'own-store',
        words: `Bought: ${found.item}${found.qty ? ` (${found.qty})` : ''}${found.repeats ? `, next on its ${found.cadence} date` : ''}`,
        payload: { item_id: found.id },
      };
    },
    handler: (args) => {
      const out = extra.markBought({ itemRef: args.item, on: args.on || null });
      return {
        data: {
          item: out.item,
          rolled_to: out.rolled_to,
          note: out.rolled_to
            ? `Marked bought. It comes round again on ${out.rolled_to}.`
            : 'Marked bought and closed. It was a one-off.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.item?.item || a.item} bought`,
  },
  {
    name: 'read_visits_upcoming',
    title: 'Read who is coming and when',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The visits that were agreed with a vendor, with the day and how far off it is, plus any request that was drafted and has had no answer for two days. It does not know about a visit nobody recorded.',
    source: extra.SOURCE.visits,
    input: { days_ahead: z.number().int().min(1).max(120).default(30) },
    handler: ({ days_ahead = 30 }) => {
      const out = extra.visitsUpcoming({ days: days_ahead });
      return {
        data: {
          days_ahead,
          count: out.visits.length,
          nothing_yet: out.visits.length ? undefined : nothingYet('a vendor visit', 'everyday vendors (op book_visit)'),
          visits: out.visits,
          waiting_on_a_reply: out.silent_requests,
          reading: 'Recorded visits only. A plumber who said "kal aata hoon" on a call and was never written down is not here.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} visit(s) coming`,
  },

  // ---- links out ---------------------------------------------------------
  {
    name: 'ride_link',
    title: 'Make an Uber link for a trip',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'Builds the Uber deep link that opens the app with the trip filled in, using the parameter names in Uber\'s own developer documentation. With the destination coordinates the trip is pinned; with only a name the link still carries the name and the rider picks the exact pin in the app. There is no Uber booking here: Uber needs a partner client_id and an account for anything beyond a link, and the rider confirms the trip in the app.',
    source: 'Uber deep link format, developer.uber.com/docs/riders/ride-requests/tutorials/deep-links, opened and followed on 2026-12-11',
    input: {
      to: z.string().describe('Where to: a place name, as the rider would say it.'),
      to_lat: z.number().min(-90).max(90).optional(),
      to_lon: z.number().min(-180).max(180).optional(),
      from: z.string().optional().describe('Where from. Leave it out to use the rider\'s current location.'),
      from_lat: z.number().min(-90).max(90).optional(),
      from_lon: z.number().min(-180).max(180).optional(),
    },
    handler: ({ to, to_lat, to_lon, from, from_lat, from_lon }) => {
      if ((to_lat === undefined) !== (to_lon === undefined)) throw new ToolError('HALF_A_PIN', 'A destination needs both its latitude and its longitude, or neither. Half a coordinate would put the pin in the wrong place.');
      if ((from_lat === undefined) !== (from_lon === undefined)) throw new ToolError('HALF_A_PIN', 'A pickup needs both its latitude and its longitude, or neither.');
      const links = uberLinks({
        toName: to, toLat: to_lat ?? null, toLon: to_lon ?? null,
        fromName: from || null, fromLat: from_lat ?? null, fromLon: from_lon ?? null,
      });
      return {
        data: {
          to, from: from || 'current location',
          universal_link: links.universal,
          app_link: links.app,
          web_link: links.web,
          destination_pinned: links.pinned,
          how: links.pinned
            ? 'The destination is pinned by its coordinates, and the pickup is the rider\'s current location unless one was given.'
            : 'The destination is named in the link but not pinned, so the app will ask the rider to pick the exact place. Coordinates would fill it in properly.',
          next: 'The link opens the Uber app with the trip filled in. The rider chooses the car and confirms, and the fare is Uber\'s, not this tool\'s. Nothing was booked.',
        },
      };
    },
    summary: (a) => `Uber link to ${a.to}`,
  },
  {
    name: 'open_platform_search',
    title: 'Open a search on another platform',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: `Returns the search link for a platform whose URL shape was opened and read before it shipped (verified ${VERIFIED}). Only the platforms in that list are offered; one that could not be confirmed is named with the reason instead of being guessed at. The link opens the platform, where the person orders or books in their own account.`,
    source: `verified search URLs, ${VERIFIED}: ${PLATFORMS.map((p) => p.name).join(', ')}`,
    input: {
      query: z.string().describe('What to look for: a dish, a product, a brand.'),
      kind: z.enum(['food', 'groceries', 'shopping', 'any']).default('any'),
    },
    handler: ({ query, kind = 'any' }) => {
      const list = platformsFor(kind);
      return {
        data: {
          query,
          kind,
          links: list.map((p) => ({ platform: p.name, kind: p.kind, url: p.build({ query }), about: p.about, limit: p.limit })),
          not_offered: DROPPED.map((d) => ({ platform: d.name, why: d.why })),
          reading: 'These links open the platform with the search filled in. Nothing was ordered, and the price and the delivery slot are whatever the platform shows in the person\'s own account.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.links?.length ?? 0} link(s) for "${a.query}"`,
  },
  {
    name: 'read_platform_links',
    title: 'Read which platform links are wired, and which are not',
    scope: 'R',
    status: 'ours',
    built: 'real',
    description: 'The whole list: each platform that is wired with the exact URL shape and how it was checked, and each one that was dropped with what was tried and why it failed. This is the honest half of the linking work, kept where it can be read.',
    source: `verified search URLs, ${VERIFIED}`,
    input: {},
    handler: () => ({
      data: {
        verified_on: VERIFIED,
        wired: PLATFORMS.map((p) => ({ platform: p.name, kind: p.kind, shape: p.build({ query: '<term>' }).replace(/%3Cterm%3E/g, '<term>'), verified: p.verified, limit: p.limit })),
        dropped: DROPPED,
        uber: 'Ride links use Uber\'s documented setPickup format and are built by ride_link. No Uber booking is possible without a partner client_id and an account.',
        reading: 'A platform is only in the wired list if its search page was opened and the query was read back. Everything else is in dropped, with the reason, so nothing here reads as working when it is not.',
      },
    }),
    summary: () => `${PLATFORMS.length} wired, ${DROPPED.length} dropped`,
  },

  {
    name: 'stop_subscription',
    title: 'Stop a subscription',
    description: 'Marks a subscription stopped, with the day and the reason kept against it. The row stays, so the record of what it used to cost is not lost. It stops for one yes.',
    scope: 'A', status: 'ours', built: 'real', source: extra.SOURCE.subscriptions,
    input: {
      subscription: z.string().describe('The service name, or the id.'),
      on: z.string().optional().describe('YYYY-MM-DD it was stopped. Defaults to today.'),
      reason: z.string().optional(),
    },
    approvalSpec: (a) => ({ action: 'stop_subscription', recipient: 'your subscriptions', channel: 'own-store', words: `Stop the ${a.subscription} subscription${a.reason ? `: ${a.reason}` : ''}.`, payload: { subscription: a.subscription } }),
    handler: (a) => ({ data: { subscription: extra.stopSubscription({ ref: a.subscription, on: a.on || null, reason: a.reason || null }) } }),
    summary: (a) => `${a.subscription} stopped`,
  },
  {
    name: 'close_notice',
    title: 'Mark a notice dealt with',
    description: 'Closes a notice that has been dealt with, with what was done and the day, so it stops appearing as open. It stops for one yes.',
    scope: 'A', status: 'ours', built: 'real', source: extra.SOURCE.notices,
    input: {
      notice: z.string().describe('The notice title, or the id.'),
      action: z.string().optional().describe('What was done about it.'),
      on: z.string().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    approvalSpec: (a) => {
      const row = extra.noticeByRef(a.notice);
      if (!row) throw new ToolError('NO_NOTICE', `No notice "${a.notice}". Nothing was changed.`);
      if (a.on && !isRealDate(a.on)) throw new ToolError('BAD_DATE', 'A date has to be YYYY-MM-DD. Nothing was changed.');
      return { action: 'close_notice', recipient: 'your notices', channel: 'own-store', words: `Close the notice "${row.title}"${a.action ? `: ${a.action}` : ''}.`, payload: { notice: row.id } };
    },
    handler: (a) => ({ data: { notice: extra.closeNotice({ ref: a.notice, action: a.action || null, on: a.on || null }) } }),
    summary: (a) => `notice "${a.notice}" closed`,
  },
  {
    name: 'receive_parcel',
    title: 'Mark a parcel received',
    description: 'Marks a parcel delivered, with the day, so the return window is counted from a real date instead of an expected one. It stops for one yes.',
    scope: 'A', status: 'ours', built: 'real', source: extra.SOURCE.parcels,
    input: {
      parcel: z.string().describe('What the parcel is, or the id.'),
      on: z.string().optional().describe('YYYY-MM-DD it arrived. Defaults to today.'),
    },
    approvalSpec: (a) => {
      const row = extra.parcelByRef(a.parcel);
      if (!row) throw new ToolError('NO_PARCEL', `No parcel "${a.parcel}". Nothing was changed.`);
      if (a.on && !isRealDate(a.on)) throw new ToolError('BAD_DATE', 'A date has to be YYYY-MM-DD. Nothing was changed.');
      return { action: 'receive_parcel', recipient: 'your parcels', channel: 'own-store', words: `Mark "${row.item}" received.`, payload: { parcel: row.id } };
    },
    handler: (a) => ({ data: { parcel: extra.receiveParcel({ ref: a.parcel, on: a.on || null }) } }),
    summary: (a) => `"${a.parcel}" received`,
  },
  {
    name: 'edit_renewal',
    title: 'Change a renewal date or amount',
    description: 'Changes the date a renewal or warranty runs out, what it will cost, or the note against it, keeping the rest of the row. It stops for one yes because a date someone will act on changes.',
    scope: 'A', status: 'ours', built: 'real', source: extra.SOURCE.renewals,
    input: {
      renewal: z.string().describe('What it is, or the id.'),
      due_on: z.string().optional().describe('YYYY-MM-DD, the new date.'),
      amount_paise: z.number().int().min(0).optional(),
      notes: z.string().optional(),
    },
    approvalSpec: (a) => {
      const row = extra.renewalByRef(a.renewal);
      if (!row) throw new ToolError('NO_RENEWAL', `No renewal "${a.renewal}". Nothing was changed.`);
      if (a.due_on && !isRealDate(a.due_on)) throw new ToolError('BAD_DATE', 'A new date has to be YYYY-MM-DD. Nothing was changed.');
      if (!a.due_on && a.amount_paise === undefined && !a.notes) throw new ToolError('NOTHING_TO_CHANGE', 'Nothing was given to change: a date, an amount or a note. Nothing was changed.');
      return { action: 'edit_renewal', recipient: 'your renewals', channel: 'own-store', words: `Change ${row.what}${a.due_on ? ` to ${a.due_on}` : ''}${a.amount_paise !== undefined ? `, ${inr(a.amount_paise)}` : ''}.`, payload: { renewal: row.id } };
    },
    handler: (a) => ({ data: { renewal: extra.editRenewal({ ref: a.renewal, dueOn: a.due_on || null, amountPaise: a.amount_paise ?? null, notes: a.notes ?? null }) } }),
    summary: (a) => `${a.renewal} changed`,
  },

  {
    name: 'list_filed_documents',
    title: 'Every document filed in this area',
    description: 'What has been filed here, newest first: the title, the kind, the day it was filed, whether a copy is on this machine, and the size when it was made. Reads only. A document whose bytes live in the file store is listed the same as one filed from a file on the machine.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.documents,
    input: {
      kind: z.string().optional().describe('Only this kind: insurance, licence, warranty, agreement, question_paper, letter.'),
      limit: z.number().int().min(1).max(200).default(50),
    },
    handler: ({ kind, limit = 50 }) => {
      const rows = all('SELECT id, title, kind, file_path, sha256, expires_on, tags, filed_at, notes FROM evd_documents ORDER BY filed_at DESC LIMIT 500')
        .filter((r) => !kind || String(r.kind || '').toLowerCase() === String(kind).toLowerCase())
        .slice(0, limit);
      return {
        data: {
          count: rows.length,
          documents: rows.map((r) => ({
            id: r.id, title: r.title, kind: r.kind, filed_on: String(r.filed_at || '').slice(0, 10),
            copy_on_this_machine: Boolean(r.file_path), expires_on: r.expires_on || null, tags: r.tags || null,
          })),
          reading: 'The durable copy is the file store; copy_on_this_machine says whether a scratch copy was kept where this ran. A document with neither is listed so it can be seen, not hidden.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} document(s)`,
  },
  {
    name: 'read_return_windows',
    title: 'Parcels that can still be returned, and by when',
    description: 'Delivered parcels whose return window has not closed: how many days are left and the last day to send it back. A parcel with no return date on file is named as such rather than given a made-up window. Reads only.',
    scope: 'R',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.parcels,
    input: { within_days: z.number().int().min(0).max(120).default(30).describe('Only windows closing within this many days.') },
    handler: ({ within_days = 30 }) => {
      const rows = all("SELECT * FROM evd_deliveries WHERE return_by IS NOT NULL ORDER BY return_by ASC");
      const open = rows.map((r) => ({ ...r, days_left: -daysBetween(String(r.return_by).slice(0, 10)) }))
        .filter((r) => r.days_left >= 0 && r.days_left <= within_days);
      const noWindow = all("SELECT item, status FROM evd_deliveries WHERE return_by IS NULL AND status != 'returned'").map((r) => r.item);
      return {
        data: {
          count: open.length,
          parcels: open.map((r) => ({ item: r.item, vendor: r.vendor || null, delivered_on: r.ordered_on || null, return_by: r.return_by, days_left: r.days_left })),
          no_window_on_file: noWindow,
          reading: 'Only return dates already written down. A parcel with no date is listed as having none, not given an estimate.',
        },
      };
    },
    summary: (a, env) => `${env?.data?.count ?? 0} return window(s) open`,
  },
  {
    name: 'snooze_renewal',
    title: 'Push a renewal date out',
    description: 'Moves a renewal, warranty or AMC date out by a number of days, keeping the rest of the row. The old date and the reason are written into the note, so a date that moved is on the record. It stops for one yes because a date someone will act on changes.',
    scope: 'A',
    status: 'ours',
    built: 'real',
    source: extra.SOURCE.renewals,
    input: {
      renewal: z.string().describe('What it is, or the id.'),
      days: z.number().int().min(1).max(365).describe('How many days to push it out.'),
      reason: z.string().optional().describe('Why it moved, in one line.'),
    },
    approvalSpec: (a) => {
      const row = extra.renewalByRef(a.renewal);
      if (!row) throw new ToolError('NO_RENEWAL', `No renewal "${a.renewal}". Nothing was changed.`);
      if (!row.due_on) throw new ToolError('NO_DATE', `${row.what} has no date on file to push out. Set one first (renewals op edit). Nothing was changed.`);
      const to = ymd(addDays(Number(a.days || 0), new Date(`${String(row.due_on).slice(0, 10)}T00:00:00Z`)));
      return {
        action: 'snooze_renewal', recipient: 'your renewals', channel: 'own-store',
        words: `Push ${row.what} from ${String(row.due_on).slice(0, 10)} to ${to}${a.reason ? `: ${a.reason}` : ''}.`,
        payload: { renewal: row.id, from: row.due_on, to, days: a.days },
      };
    },
    handler: (a) => {
      const row = extra.renewalByRef(a.renewal);
      if (!row) throw new ToolError('NO_RENEWAL', `No renewal "${a.renewal}". Nothing was changed.`);
      const from = String(row.due_on).slice(0, 10);
      const to = ymd(addDays(Number(a.days || 0), new Date(`${from}T00:00:00Z`)));
      const note = [`pushed from ${from} to ${to} on ${ymd()}${a.reason ? `: ${a.reason}` : ''}`, row.notes].filter(Boolean).join(' · ');
      const updated = extra.editRenewal({ ref: row.id, dueOn: to, notes: note });
      return { data: { renewal: updated, from, to, days: a.days } };
    },
    summary: (a) => `${a.renewal} pushed out ${a.days} day(s)`,
  },
];
