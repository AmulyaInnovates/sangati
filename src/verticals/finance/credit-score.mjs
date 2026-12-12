import { z } from 'zod';
import { all, get, run } from '../../shared/db.mjs';
import { daysBetween, isRealDate, ymd } from '../../shared/time.mjs';
import { ToolError } from '../../shared/tool-error.mjs';

const source = 'sangati.finance: credit scores entered by you';
const bureauField = z.enum(['transunion_cibil', 'equifax', 'experian', 'crif_high_mark']);
const recordInput = { bureau: bureauField, score: z.number().int().min(300).max(900), score_date: z.string().describe('Date printed on the report, YYYY-MM-DD.') };

function validate({ bureau, score, score_date }) {
  if (!isRealDate(score_date) || score_date > ymd()) throw new ToolError('BAD_SCORE_DATE', 'Use the report date as YYYY-MM-DD. It cannot be in the future.');
  const old = get('SELECT score FROM fin_credit_scores WHERE bureau = ? AND score_date = ?', bureau, score_date);
  if (old && old.score !== score) throw new ToolError('CREDIT_SCORE_CONFLICT', 'A different score is already on file for this bureau and date. Nothing was overwritten.');
}

export const creditScoreTools = [
  {
    name: 'record_credit_score', title: 'Record a credit score from a report', description: 'Keeps the score, bureau and date you supply. Never signs into a credit bureau or pulls a report.',
    scope: 'A', status: 'ours', built: 'real', source, input: recordInput,
    approvalSpec: (args) => {
      validate(args);
      return { action: 'record_credit_score', recipient: 'your finance book', channel: 'own-store', words: `Record the ${args.bureau} score of ${args.score} dated ${args.score_date}.`, payload: args };
    },
    handler: (args) => {
      validate(args);
      const change = run('INSERT OR IGNORE INTO fin_credit_scores (bureau, score_date, score) VALUES (?,?,?)', args.bureau, args.score_date, args.score);
      return { data: { ...args, recorded: Boolean(change.changes), note: change.changes ? 'Recorded from the score you supplied.' : 'This report was already on file. Nothing was overwritten.' } };
    },
  },
  {
    name: 'read_credit_score', title: 'Read credit score history and reminders', description: 'Shows the latest recorded score for each bureau, compared only with a previous score from that same bureau. Flags an old report; nothing is fetched or sent.',
    scope: 'R', status: 'ours', built: 'real', source,
    input: { bureau: bureauField.optional(), stale_days: z.number().int().min(7).max(365).default(90).describe('Flag a score after this many days without an update. Defaults to 90 days.') },
    handler: ({ bureau, stale_days = 90 }) => {
      const rows = bureau ? all('SELECT * FROM fin_credit_scores WHERE bureau = ? ORDER BY score_date DESC', bureau) : all('SELECT * FROM fin_credit_scores ORDER BY score_date DESC');
      const byBureau = new Map();
      for (const row of rows) {
        if (!byBureau.has(row.bureau)) byBureau.set(row.bureau, []);
        byBureau.get(row.bureau).push(row);
      }
      const items = [...byBureau].map(([bureau, history]) => {
        const [latest, previous] = history;
        const days_old = daysBetween(latest.score_date, ymd());
        return { bureau, latest, previous: previous || null, change_points: previous ? latest.score - previous.score : null, days_old, stale: days_old >= stale_days, history,
          ...(days_old >= stale_days ? { nudge: 'This score is old. If you already have a newer report from this bureau, record it. Sangati does not check it for you.' } : {}) };
      });
      return { data: { items, stale_days, ...(items.length ? {} : { note: 'No score is recorded. Use loans → record_credit_score with the bureau and date from a report you already have.' }) } };
    },
  },
];
