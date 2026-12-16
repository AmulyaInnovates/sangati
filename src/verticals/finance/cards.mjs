import { z } from 'zod';
import { all, get, run } from '../../shared/db.mjs';
import { daysBetween, isRealDate, ymd } from '../../shared/time.mjs';
import { ToolError } from '../../shared/tool-error.mjs';

const source = 'sangati.finance: card terms and usage entered by you';
const title = z.string().trim().min(1).max(60);
const money = z.number().int().min(0).max(100_000_000_000);
const label = (value) => {
  if (/\d[\d\s-]{10,}\d/.test(value)) throw new ToolError('CARD_NUMBER_NOT_NEEDED','Use a nickname or product name, not a card number.');
  return value.trim().toLowerCase();
};
const readRow = (card, benefit) => get('SELECT * FROM fin_card_benefits WHERE card=? AND benefit=?',label(card),label(benefit));
const today = () => ymd();
const bookSpec = (action, words, payload) => ({action,recipient:'your finance book',channel:'own-store',words,payload});
const monthCheck = (month) => {
  if (!isRealDate(`${month}-01`) || month > today().slice(0,7)) throw new ToolError('BAD_CARD_MONTH','Use this month or an earlier month in YYYY-MM form.');
  return month;
};
const dateCheck = (date) => {
  if (!isRealDate(date) || date > today()) throw new ToolError('BAD_CARD_TERMS_DATE','Use the date you checked the issuer’s terms, not a future date.');
};

export const cardTools = [
  {
    name:'save_card_benefit', title:'Save a cashback benefit you know', scope:'A', status:'ours', built:'real', source,
    description:'Stores a card nickname, cashback rate and optional cap for one monthly cashback benefit. Only record calendar-month terms. Give each independent cap its own benefit name; omit the cap only if the issuer says it is uncapped. No card number or bank connection.',
    input:{ card:title, benefit:title, categories:z.array(title).min(1).max(15), rate_bps:z.number().int().min(0).max(10_000), cap_paise:money.optional(), verified_on:z.string(), benefit_terms:z.string().trim().min(1).max(300) },
    approvalSpec:(a)=>{
      label(a.card); label(a.benefit); a.categories.forEach(label); label(a.benefit_terms); dateCheck(a.verified_on);
      return bookSpec('save_card_benefit',`Keep the recorded ${a.benefit} terms for ${a.card}.`,a);
    },
    handler:(a)=>{
      const c=label(a.card), b=label(a.benefit);
      run(`INSERT INTO fin_card_benefits(card,benefit,card_name,benefit_name,categories,rate_bps,cap_paise,verified_on,terms) VALUES (?,?,?,?,?,?,?,?,?)
        ON CONFLICT(card,benefit) DO UPDATE SET card_name=excluded.card_name,benefit_name=excluded.benefit_name,categories=excluded.categories,rate_bps=excluded.rate_bps,cap_paise=excluded.cap_paise,verified_on=excluded.verified_on,terms=excluded.terms`,
        c,b,a.card,a.benefit,JSON.stringify([...new Set(a.categories.map(label))]),a.rate_bps,a.cap_paise??null,a.verified_on,a.benefit_terms);
      return { data:{ card:a.card, benefit:a.benefit, note:'Saved as supplied. Sangati did not verify or fetch issuer terms.',
        undo:'There is no delete for a card benefit: the cap usage is recorded against it, and removing the terms would leave that usage pointing at nothing. Terms that changed are saved again with the same card and benefit (finance cards, op save_benefit), which replaces them.' } };
    },
  },
  {
    name:'record_card_benefit_usage', title:'Record cashback already used this month', scope:'A', status:'ours', built:'real', source,
    description:'Records the total cashback already used against one benefit in a calendar month, from the owner’s records. It replaces the previous total, rather than adding it twice.',
    input:{ card:title, benefit:title, benefit_month:z.string(), used_paise:money },
    approvalSpec:(a)=>{
      if (!readRow(a.card,a.benefit)) throw new ToolError('BENEFIT_NOT_FOUND','Save this card’s benefit first.');
      monthCheck(a.benefit_month);
      return bookSpec('record_card_benefit_usage',`Record the ${a.benefit_month} cashback used for ${a.card}: ${a.used_paise / 100} rupees.`,a);
    },
    handler:(a)=>{
      run(`INSERT INTO fin_card_usage(card,benefit,month,used_paise) VALUES (?,?,?,?) ON CONFLICT(card,benefit,month) DO UPDATE SET used_paise=excluded.used_paise`,label(a.card),label(a.benefit),a.benefit_month,a.used_paise);
      return { data:{ ...a, note:'Recorded from the total you supplied, not checked against the issuer.',
        undo:'Usage is a record of what was spent against the cap, so it is not deleted. If the figure was wrong, record the corrected total the same way (finance cards, op record_usage): the newer total is what the cap is measured against.' } };
    },
  },
  {
    name:'compare_card_benefits', title:'Compare recorded cashback for a planned purchase', scope:'R', status:'ours', built:'real', source,
    description:'For an eligible spend category, compares only recorded cashback and known remaining caps. Missing usage on a capped benefit is unknown, not zero. No purchase or recommendation based on unrecorded perks.',
    input:{ spend_category:title.optional(), spend_paise:money.optional(), benefit_month:z.string().optional() },
    handler:(a)=>{
      if (Boolean(a.spend_category) !== (a.spend_paise !== undefined)) throw new ToolError('INCOMPLETE_SPEND','Give both the spend category and amount to compare, or omit both to list benefits.');
      const month=monthCheck(a.benefit_month || today().slice(0,7));
      const items=all(`SELECT b.*,u.used_paise FROM fin_card_benefits b LEFT JOIN fin_card_usage u ON u.card=b.card AND u.benefit=b.benefit AND u.month=? ORDER BY b.card,b.benefit`,month).map(r=>{
        const categories=JSON.parse(r.categories);
        const matches=a.spend_category?categories.includes(label(a.spend_category)):false;
        const remaining=r.cap_paise===null||r.used_paise===null?null:Math.max(0,r.cap_paise-r.used_paise);
        const gross=matches?Math.floor(a.spend_paise*r.rate_bps/10_000):null;
        const stale=daysBetween(r.verified_on,today())>=90;
        const estimate=stale||gross===null?null:r.cap_paise===null?gross:remaining===null?null:Math.min(remaining,gross);
        return {card:r.card_name,benefit:r.benefit_name,categories,rate_bps:r.rate_bps,cap_paise:r.cap_paise,used_paise:r.used_paise,remaining_paise:remaining,estimated_cashback_paise:estimate,checked_on:r.verified_on,stale,terms:r.terms,
          ...(r.cap_paise!==null&&r.used_paise===null?{note:'Usage not recorded for this month. Remaining cap is unknown.'}: {})};
      });
      const comparable=items.filter(r=>r.estimated_cashback_paise!==null).sort((a,b)=>b.estimated_cashback_paise-a.estimated_cashback_paise);
      const best=comparable[0]?.estimated_cashback_paise || 0;
      return {data:{month,items,best_recorded_matches:best?comparable.filter(r=>r.estimated_cashback_paise===best).map(r=>({card:r.card,benefit:r.benefit,cashback_paise:best})):[],note:'Estimates use only the terms and usage you entered. Check merchant eligibility, issuer rounding, fees, and current terms before using a card. Never combines separate benefits.'}};
    },
  },
];
