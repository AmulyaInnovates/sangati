import { z } from 'zod';
import { all, get, run, setting, setSetting } from '../../shared/db.mjs';
import { isRealDate, ymd } from '../../shared/time.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { addTask } from '../time/store.mjs';

const source = 'sangati.business: GST registration details and deadlines supplied by the shop';
const GST_PORTAL = 'https://www.gst.gov.in/';
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const profile = () => {
  const data = setting('shop_gst_registration');
  return data ? JSON.parse(data) : null;
};
function validGSTIN(value) {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z0-9]$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const n = ALPHABET.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(n / 36) + (n % 36);
  }
  return value[14] === ALPHABET[(36 - sum % 36) % 36];
}
function checked(a) {
  if (!validGSTIN(a.gstin)) throw new ToolError('BAD_GSTIN','Enter the GSTIN from the registration certificate. Its format or check digit did not match.');
  if (a.state_code !== a.gstin.slice(0,2)) throw new ToolError('GST_STATE_MISMATCH','The state code must match the first two digits of the certificate GSTIN.');
  if (!isRealDate(a.registered_on) || a.registered_on > ymd()) throw new ToolError('BAD_REGISTRATION_DATE','Use the certificate date as YYYY-MM-DD. It cannot be in the future.');
  return a;
}
const forms = {
  composition: ['CMP-08','GSTR-4'],
  regular: ['GSTR-1','GSTR-3B','IFF','GSTR-9','GSTR-9C'],
};
const formInput = z.enum([...new Set(Object.values(forms).flat())]);
const needRegistration = () => {
  const p = profile();
  if (!p) throw new ToolError('GST_REGISTRATION_MISSING', 'Record the GST registration before adding a filing deadline.');
  return p;
};

export const gstProfileTools = [
  {
    name:'record_gst_registration', title:'Keep the shop’s GST registration', scope:'A', status:'ours', built:'real', source,
    description:'Stores the registration certificate details. It does not apply for GST registration or verify the certificate with GSTN.',
    input:{ gstin:z.string().trim().toUpperCase(), state_code:z.string().regex(/^\d{2}$/), gst_scheme:z.enum(['regular','composition']), registered_on:z.string() },
    approvalSpec:(a)=>({ action:'record_gst_registration', recipient:'your shop book', channel:'own-store', words:`Record GST registration ${a.gstin} from the certificate.`, payload:checked(a) }),
    handler:(a)=>{
      const p=checked(a);
      const existing=profile();
      if (existing && (existing.gstin !== p.gstin || existing.gst_scheme !== p.gst_scheme)) throw new ToolError('GST_REGISTRATION_CHANGE','This book already has a different GSTIN or scheme. This tool does not replace it or reinterpret older invoices.');
      setSetting('shop_gst_registration',JSON.stringify(p));
      setSetting('shop_gstin',p.gstin);
      setSetting('shop_gst_state_code',p.state_code);
      return { data:{ registration:p, note:'Saved from the details you supplied. Nothing was filed or sent to GSTN.',
        undo:'There is no delete and no replace: the registration is the fact every tax document prints, and the tool refuses a different GSTIN rather than rewriting what was already printed. If it was typed wrong, tell the shop\'s adviser and correct it on the GST portal first; the book follows the certificate, not the other way round.' } };
    },
  },
  {
    name:'read_gst_registration', title:'Read GST registration and filing tasks', scope:'R', status:'ours', built:'real', source,
    description:'Lists the recorded registration and dates you added. Check the GST Returns Dashboard for which forms and dates apply to this GSTIN.', input:{},
    handler:()=>{
      const registration=profile();
      const tasks=registration?all(`SELECT d.form,d.period,d.due_on,d.date_source,d.task_id,t.done_at FROM biz_gst_deadlines d LEFT JOIN tim_tasks t ON t.id=d.task_id WHERE d.gstin=? ORDER BY d.due_on`,registration.gstin):[];
      return { data:{ registration, tasks, gst_portal:GST_PORTAL, note:registration?'Dates are entered from the GST Portal or your adviser. Possible forms depend on the scheme, filing frequency and applicable notices. Sangati does not determine or file your returns.':'No GST registration details are recorded.' } };
    },
  },
  {
    name:'record_gst_deadline', title:'Add a confirmed GST filing deadline to the task list', scope:'A', status:'ours', built:'real', source,
    description:'Keeps a deadline taken from your GST Returns Dashboard or adviser, and puts it in the local task list. It does not guess dates, submit a form or pay tax.',
    input:{ gst_form:formInput, gst_period:z.string().trim().min(1).max(40), gst_due_on:z.string(), date_source:z.enum(['gst_portal','tax_adviser']) },
    approvalSpec:(a)=>{
      const p=needRegistration();
      if (!forms[p.gst_scheme].includes(a.gst_form)) throw new ToolError('GST_FORM_SCHEME','This form does not match the scheme on file. Check the GST Returns Dashboard.');
      if (!isRealDate(a.gst_due_on) || a.gst_due_on < p.registered_on) throw new ToolError('BAD_GST_DEADLINE','Use the confirmed due date as YYYY-MM-DD and check it against the registration date.');
      return { action:'record_gst_deadline', recipient:'your local task list', channel:'own-store', words:`Add ${a.gst_form} (${a.gst_period}) due ${a.gst_due_on}.`,payload:a };
    },
    handler:(a)=>{
      const p=needRegistration();
      const old=get('SELECT * FROM biz_gst_deadlines WHERE gstin=? AND form=? AND period=?',p.gstin,a.gst_form,a.gst_period);
      if (old && old.due_on !== a.gst_due_on) throw new ToolError('GST_DEADLINE_CONFLICT','A different date is already on file for this return. Nothing was overwritten.');
      if (old) return {data:{deadline:old,recorded:false}};
      const task=addTask({title:`GST: ${a.gst_form} (${a.gst_period})`,due:a.gst_due_on,plannedOn:a.gst_due_on,source:'business',notes:`Date supplied from ${a.date_source === 'gst_portal' ? 'the GST Returns Dashboard' : 'the shop’s tax adviser'}. No form has been filed.`});
      run('INSERT INTO biz_gst_deadlines (gstin,form,period,due_on,date_source,task_id) VALUES (?,?,?,?,?,?)',p.gstin,a.gst_form,a.gst_period,a.gst_due_on,a.date_source,task.id);
      return {data:{deadline:{form:a.gst_form,period:a.gst_period,due_on:a.gst_due_on,task_id:task.id},recorded:true,
        undo:`The date and the task it made stay: a deadline taken from the portal is a date the shop has to answer, not a draft. Complete the task when the return is filed (time tasks, task ${task.id}), and record a corrected date the same way if the portal moves it.`}};
    },
  },
];
