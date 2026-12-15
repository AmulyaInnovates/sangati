// The words and the route list, in one place, so two pages cannot describe the
// same area differently or link to a page that does not exist yet. A route is
// added here only when its page is real.

export const NAV = [
  { href: '/tools', label: 'Tools' },
  { href: '/how-it-works', label: 'How it works' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/faq', label: 'FAQ' },
];

export const AREA_COPY = {
  business: 'Manage the moving parts of running work and building a business.',
  finance: 'Work with financial records, money management and financial operations.',
  time: 'Organise time, tasks and work.',
  health: 'Keep health-related information and wellbeing activities organised.',
  people: 'Work with information and activities involving people in your life.',
  everyday: 'Handle practical operations and recurring everyday tasks.',
  education: 'Support learning, educational work and academic organisation.',
};

export const FAQ = [
  ['What exactly is Sangati?', 'A toolbox your AI client can call. Seven areas of a life, 68 tools and 311 actions, connected to the Claude or ChatGPT account you already use. It is not a chat app and it does not think for you.'],
  ['Is Sangati a chatbot?', 'No. You keep talking to Claude or ChatGPT. Sangati gives that client the tools it needs to work with your records and prepare supported actions.'],
  ['How does Sangati work with Claude and ChatGPT?', 'You get one connection address for your account. You paste it into your AI client as a custom connector, approve the connection once, and the tools appear there.'],
  ['Do I need to install an application?', 'No. There is nothing to install. The connection is a URL and a one-time approval.'],
  ['Do I need an API key?', 'No. Your account has a connection address; you do not buy or manage a key from a model provider to use Sangati.'],
  ['Can I use the same address with both AI clients?', 'Yes. One address works in Claude and in ChatGPT.'],
  ['How does the approval system work?', 'A consequential action asks you first. The request is bound to the exact words and the exact amount or scope, you say yes once, and that yes is spent the first time it is used. A second use is refused, and an unused yes expires ten minutes after it is asked.'],
  ['Does every action require approval?', 'No. Reading inside your own book does not ask. Anything that leaves it, such as sending a message, using your key or moving money, asks.'],
  ['What information does Sangati store?', 'The records your tools work with, and the files they make, in your own account. The dashboard shows what is stored: row counts by kind and the files themselves.'],
  ['Can I subscribe to only one area?', 'Yes. One area is ₹99 a month and all seven are ₹559 a month.'],
  ['Can I change my subscription?', 'The pricing page shows every step from one area to seven and what each carries. Changing an account is done from the account page once payment opens.'],
  ['Where are generated files stored?', 'In your own account, alongside your records, and listed on the dashboard with a download link.'],
];
