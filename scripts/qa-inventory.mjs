// Read-only checklist generator. Listing a case is never counted as a pass.
// Run from a clean local environment. This script doesn't call an action.
import { VERTICALS } from '../src/shared/verticals.mjs';
import { inputJsonSchema } from '../src/shared/registry.mjs';

const rows = [];
for (const area of VERTICALS) {
  for (const tool of area.tools) {
    const schema = inputJsonSchema(tool);
    for (const op of tool.ops || [tool.name]) {
      const modes = schema?.['x-sub-ops-per-op']?.[op] || [];
      const list = modes.length ? modes : [null];
      for (const mode of list) {
        const key = [area.id, tool.name, op, ...(mode ? [mode] : [])].join('/');
        rows.push({ key, area:area.id, tool:tool.name, action:op, mode, sections:['local behavior','hosted behavior','output/state'], required:schema?.['x-required-per-op']?.[op] || schema?.required || [], status:'not run' });
      }
    }
  }
  for (const [tool, actions] of Object.entries({ gate_pending_approvals:['list'], gate_made:['list'], gate_undo:['undo'], gate_decide:['approve','deny'], gate_standing_rules:['list','create','revoke'] })) {
    for (const action of actions) rows.push({key:[area.id,tool,action].join('/'),area:area.id,tool,action,mode:null,sections:['local behavior','hosted behavior','approval/state'],required:[],status:'not run'});
  }
}
console.log(JSON.stringify(rows, null, 2));
