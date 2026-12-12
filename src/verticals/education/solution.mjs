import { z } from 'zod';
import { makeAndFile } from '../../documents/make.mjs';
import { ToolError } from '../../shared/tool-error.mjs';

const number = z.number().int().min(-100000).max(100000).optional();
function explain(a) {
  if (a.equation_a !== undefined || a.equation_b !== undefined || a.equation_c !== undefined) {
    const { equation_a: x, equation_b: b, equation_c: c } = a;
    if (![x,b,c].every(Number.isInteger) || !x || a.solution_problem || a.solution_steps || a.solution_answer) {
      throw new ToolError('SOLUTION_INPUT','For a calculation, provide all three integers for ax + b = c, with nonzero a, and no supplied solution text.');
    }
    const n = c - b;
    let p = Math.abs(n), q = Math.abs(x);
    while (q) [p,q] = [q,p%q];
    const sign = x < 0 ? -1 : 1;
    const numerator = n * sign / p, denominator = Math.abs(x) / p;
    const answer = denominator === 1 ? `${numerator}` : `${numerator}/${denominator}`;
    return { problem:`Solve ${x}x ${b < 0 ? '-' : '+'} ${Math.abs(b)} = ${c}.`, steps:[`Subtract (${b}) from both sides: ${x}x = ${n}.`, `Divide both sides by (${x}): x = ${answer}.`, `Check: ${x} × (${answer}) + (${b}) = ${n} + (${b}) = ${c}.`], answer:`x = ${answer}`, verified:true };
  }
  if (!a.solution_problem || !a.solution_steps?.length || !a.solution_answer) throw new ToolError('SOLUTION_INPUT','Provide the problem, working steps and answer, or the three coefficients of ax + b = c.');
  return { problem:a.solution_problem,steps:a.solution_steps,answer:a.solution_answer,verified:false };
}

export const workedSolution = {
  name:'make_worked_solution', title:'Make a worked solution sheet', scope:'A', status:'ours', built:'real',
  source:'sangati.education: exact linear equation arithmetic or working supplied with the request',
  description:'Solves ax + b = c for integer coefficients and checks by substitution, or formats supplied steps and labels them unverified. Makes a PDF without sending it.',
  input:{ equation_a:number,equation_b:number,equation_c:number,solution_problem:z.string().trim().min(1).max(800).optional(),solution_steps:z.array(z.string().trim().min(1).max(500)).min(1).max(16).optional(),solution_answer:z.string().trim().min(1).max(500).optional() },
  approvalSpec:(args)=>{
    const sheet=explain(args);
    return {action:'make_worked_solution',recipient:'your documents',channel:'file',words:'Make a worked solution sheet.',payload:{title:'Worked solution',verified:sheet.verified}};
  },
  handler:async(args,ctx)=>{
    const s=explain(args);
    const file=await makeAndFile(ctx,{title:'Worked solution',subtitle:s.verified?'Linear equation, checked by substitution':'Working supplied with the request. Not independently checked.',kind:'worked_solution',blocks:[{type:'heading',text:'Problem'},{type:'paragraph',text:s.problem},{type:'heading',text:'Working'},{type:'list',items:s.steps},{type:'heading',text:'Answer'},{type:'paragraph',text:s.answer}]});
    return {data:{...file,verified:s.verified,answer:s.answer}};
  },
};
