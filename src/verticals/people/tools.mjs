// People and relationships: 8 tools. Contacts are free from Google; who matters
// and why is the part nobody sells, so most of this is ours to build. Two of the
// reads are close, because Google's People API already has the data.

import { z } from 'zod';
import { stubTool } from '../../shared/stub-tool.mjs';

export const peopleTools = [
  stubTool({
    name: 'read_contacts', title: 'Read contacts', scope: 'R', status: 'usable',
    description: 'Reads contacts from Google.',
    input: { query: z.string().optional(), limit: z.number().int().min(1).max(500).default(50) },
    blockedOn: 'Google\'s People API is not wired in this build. The pattern is the same proxy the time vertical uses; it needs the owner\'s OAuth token and the People scopes.',
    plannedSource: 'Google People API MCP server (https://people.googleapis.com)',
    wouldDo: 'List contacts with their phone numbers and email addresses.',
  }),
  stubTool({
    name: 'read_birthdays_and_dates', title: 'Read birthdays and dates', scope: 'R', status: 'usable',
    description: 'Reads birthdays and anniversaries coming up.',
    input: { days_ahead: z.number().int().min(1).max(365).default(30) },
    blockedOn: 'Same People API wiring as read_contacts.',
    plannedSource: 'Google People API MCP server',
    wouldDo: 'Who has a birthday in the next N days, with the date.',
  }),
  stubTool({
    name: 'draft_birthday_message', title: 'Draft a birthday message', scope: 'D', status: 'ours',
    description: 'Writes a birthday message for one person, in the owner\'s voice.',
    input: { person: z.string(), language: z.enum(['hi', 'en']).default('en') },
    blockedOn: 'Needs the owner\'s own sent messages to learn their voice. Without that it writes a card, not a message from him.',
    plannedSource: 'Google People API plus the owner\'s own message history',
    wouldDo: 'One short message that sounds like him, as a draft, ready for one yes.',
  }),
  stubTool({
    name: 'read_who_you_owe_a_reply', title: 'Read who you owe a reply to', scope: 'R', status: 'ours',
    description: 'Lists the threads where the last word is theirs.',
    input: { older_than_days: z.number().int().min(0).max(90).default(3) },
    blockedOn: 'Needs Gmail and WhatsApp read access plus a rule for what counts as a thread that needs an answer. Neither is wired.',
    plannedSource: 'Gmail MCP server and the phone message history',
    wouldDo: 'One line per person who is waiting on a reply, with how long they have waited.',
  }),
  stubTool({
    name: 'read_relationship_drift', title: 'Read who matters, last contact and drift', scope: 'R', status: 'ours',
    description: 'Shows who matters and how long since the last real contact.',
    input: { days: z.number().int().min(30).max(730).default(180) },
    blockedOn: 'Nothing off the shelf does this. It needs a list of who matters (the owner\'s judgment) and contact history from mail and messages.',
    plannedSource: 'the owner\'s own "who matters" list plus Gmail and message history',
    wouldDo: 'For the people marked important, the last contact and how far it has drifted.',
  }),
  stubTool({
    name: 'draft_message_to_one_person', title: 'Draft a message to one person', scope: 'D', status: 'ours',
    description: 'Writes a message to one person, in the owner\'s voice.',
    input: { person: z.string(), about: z.string().optional(), channel: z.enum(['whatsapp', 'sms']).default('whatsapp') },
    blockedOn: 'The drafting half works (see the business vertical), but the voice needs the owner\'s own messages as the reference.',
    plannedSource: 'the owner\'s own sent messages',
    wouldDo: 'A draft in his voice, ready for one yes.',
  }),
  stubTool({
    name: 'send_message', title: 'Send it', scope: 'A', status: 'ours',
    description: 'Sends one drafted message to one person.',
    input: { draft_id: z.string() },
    blockedOn: 'The send path exists in the business vertical (outbox transport, one yes bound to the words). It is not wired to a personal WhatsApp account, which has no official send API for a person.',
    plannedSource: 'the same transport as business, pointed at the owner\'s own number',
    wouldDo: 'Send exactly the approved words to exactly that person, once.',
  }),
  stubTool({
    name: 'log_a_promise', title: 'Log a promise you made', scope: 'A', status: 'ours',
    description: 'Records a promise made to someone, with a date.',
    input: { person: z.string(), promise: z.string(), due_on: z.string().optional() },
    blockedOn: 'Needs the relationship store, which is the same missing piece as read_relationship_drift.',
    plannedSource: 'our own relationship store (not built)',
    wouldDo: 'Record what was promised to whom and when it was due, so it can surface later.',
  }),
];

export const peopleVertical = {
  id: 'people',
  name: 'People and relationships',
  mcpName: 'sangati-people',
  summary: 'Eight tools. Contacts come from Google; the judgment about who matters is ours and is not built.',
  tools: peopleTools,
};
