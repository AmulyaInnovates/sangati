import { z } from 'zod';
import { makeAndFile } from '../../documents/make.mjs';

export const flashcards = {
  name:'make_flashcards', title:'Turn questions and answers into a study deck', scope:'A', status:'ours', built:'real',
  source:'sangati.education: question and answer pairs supplied with the request',
  description:'Files a printable PDF with all the prompts first and a separately numbered answer key. It preserves the supplied text and does not invent or grade answers.',
  input:{ deck_title:z.string().trim().min(1).max(100), cards:z.array(z.object({ prompt:z.string().trim().min(1).max(250), answer:z.string().trim().min(1).max(400) })).min(1).max(20) },
  approvalSpec:({ deck_title, cards })=>({ action:'make_flashcards',recipient:'your documents',channel:'file',words:`Make ${cards.length} question-and-answer cards.`,payload:{ title:deck_title } }),
  handler:async({ deck_title,cards },ctx)=>{
    const out=await makeAndFile(ctx,{ title:deck_title,subtitle:'Recall practice. Try the prompts before turning to the answer key.',kind:'flashcard_deck',
      blocks:[{type:'heading',text:'Prompts'},{type:'list',ordered:true,items:cards.map(c=>c.prompt)},{type:'pagebreak'},{type:'heading',text:'Answer key'},{type:'list',ordered:true,items:cards.map(c=>c.answer)}],
      footerNote:'Questions and answers were supplied with the request. They were not independently checked.' });
    return { data:{ ...out, cards:cards.length } };
  },
};
