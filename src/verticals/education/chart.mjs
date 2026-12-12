import { z } from 'zod';
import { makeAndFile } from '../../documents/make.mjs';
import { ToolError } from '../../shared/tool-error.mjs';

function chartBlock({ chart_points, chart_unit }) {
  if (new Set(chart_points.map(p => p.label.toLowerCase())).size !== chart_points.length) {
    throw new ToolError('DUPLICATE_CHART_LABEL', 'Use distinct labels for the chart bars. No values were combined.');
  }
  return { type: 'bar_chart', points: chart_points, unit: chart_unit || null };
}

export const educationChart = {
  name: 'make_study_chart', title: 'Turn values into a bar-chart PDF', scope: 'A', status: 'ours', built: 'real',
  source: 'sangati.education: chart values supplied with the request',
  description: 'Draws a labelled, zero-based bar chart in the order supplied, with values and optional units. No data is filled in or inferred.',
  input: {
    chart_title: z.string().trim().min(1).max(100),
    chart_unit: z.string().trim().min(1).max(14).optional(),
    chart_points: z.array(z.object({ label: z.string().trim().min(1).max(28), value: z.number().min(0).max(1e9) })).min(1).max(10),
  },
  approvalSpec: (a) => {
    chartBlock(a);
    return { action: 'make_study_chart', recipient: 'your documents', channel: 'file', words: `Make a bar chart from ${a.chart_points.length} supplied values.`, payload: { title: a.chart_title } };
  },
  handler: async (a, ctx) => {
    const out = await makeAndFile(ctx, { title: a.chart_title, subtitle: 'Bar chart from the values supplied', kind: 'study_chart', blocks: [chartBlock(a)] });
    return { data: { ...out, points: a.chart_points.length, unit: a.chart_unit || null } };
  },
};
