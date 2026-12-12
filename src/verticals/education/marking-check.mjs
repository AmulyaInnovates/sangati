import { z } from 'zod';

const norm = (text) => text.trim().replace(/\s+/gu, ' ').toLowerCase();
const occurrence = (step, expected) => {
  const answer = norm(step), marker = norm(expected);
  for (let offset = 0; offset <= answer.length;) {
    const i = answer.indexOf(marker, offset);
    if (i < 0) return false;
    const left = answer[i - 1] || '', right = answer[i + marker.length] || '';
    const trailingDecimal = right === '.' && /\d/.test(answer[i + marker.length + 1] || '');
    if (!/[\p{L}\p{N}_+\-−./]/u.test(left) && !/[\p{L}\p{N}_+\-−/]/u.test(right) && !trailingDecimal) return true;
    offset = i + 1;
  }
  return false;
};

export const markingCheck = {
  name: 'check_marking_scheme', title: 'Check a solution against a marking scheme', scope: 'R', status: 'ours', built: 'real',
  source: 'sangati.education: submitted solution and supplied marking criteria',
  description: 'Checks for explicit phrases or equations from the supplied marking scheme and quotes the numbered lines for review. Flags evidence not found without assigning a score or claiming equivalent methods are wrong.',
  input: {
    submitted_steps: z.array(z.string().trim().min(1).max(700)).min(1).max(30),
    marking_criteria: z.array(z.object({ criterion: z.string().trim().min(1).max(180),
      accepted_phrases: z.array(z.string().trim().min(1).max(180)).min(1).max(8) })).min(1).max(24),
  },
  handler: ({ submitted_steps, marking_criteria }) => {
    const criteria = marking_criteria.map(({ criterion, accepted_phrases }) => {
      const evidence = submitted_steps.flatMap((text, i) => accepted_phrases.some(p => occurrence(text, p)) ? [{ step: i + 1, text }] : []);
      return { criterion, status: evidence.length ? 'evidence_found_review_needed' : 'not_found_review_needed', evidence,
        ...(evidence.length ? {} : { what_to_check: accepted_phrases }) };
    });
    return { data: { criteria, score: null, note: 'Text check only. A phrase can appear in wrong working, and correct working may use different words or notation. Review context before awarding marks.' } };
  },
};
