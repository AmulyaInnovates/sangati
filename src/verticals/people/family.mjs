import { z } from 'zod';
import { all, get, newId, run } from '../../shared/db.mjs';
import { isRealDate, nowIso, ymd } from '../../shared/time.mjs';
import { ToolError } from '../../shared/tool-error.mjs';
import { addTask } from '../time/store.mjs';
import { addPromise } from './store.mjs';

const source = 'sangati.people: family contacts, dates and promises in this book';
const name = z.string().trim().min(1).max(120);
const ref = { family_contact_id: z.string().trim().min(1).max(80) };
const contact = (id) => {
  const row = get('SELECT id,name FROM ppl_people WHERE id=?', id);
  if (!row) throw new ToolError('CONTACT_NOT_FOUND', 'Choose the exact contact ID from People. No person was assumed.');
  return row;
};
const member = (id) => {
  const row = get('SELECT p.id,p.name,f.family_role FROM ppl_family f JOIN ppl_people p ON p.id=f.person_id WHERE p.id=?', id);
  if (!row) throw new ToolError('FAMILY_MEMBER_NOT_FOUND', 'Choose a member from the family list.');
  return row;
};
const date = (v) => {
  if (!isRealDate(v)) throw new ToolError('BAD_FAMILY_DATE', 'Provide the confirmed date as YYYY-MM-DD. Nothing was written.');
};
const local = (action, words, payload) => ({ action, words, payload, channel:'own-store', recipient:'your family book' });

export const familyTools = [
  { name:'add_family_contact', title:'Add someone to your family list', scope:'A', status:'ours', built:'real', source,
    description:'Use an existing contact or add a name without a phone or email. No account is shared and no invitation is sent.',
    input:{ family_contact_id:ref.family_contact_id.optional(), family_name:name.optional(), family_role:name },
    approvalSpec:a=>{
      if (Boolean(a.family_contact_id) === Boolean(a.family_name)) throw new ToolError('FAMILY_MEMBER_INPUT','Give either an exact contact ID or the name of a new family member.');
      return local('add_family_contact',`Add ${a.family_contact_id ? contact(a.family_contact_id).name : a.family_name} to your family list.`,a);
    },
    handler:a=>{
      let id = a.family_contact_id;
      if (!id) {
        const existing = get('SELECT id FROM ppl_people WHERE lower(name)=lower(?) LIMIT 1',a.family_name);
        if (existing) throw new ToolError('FAMILY_NAME_EXISTS','A contact with this name already exists. Use the exact contact ID to link them.');
        id = newId('p');
        run('INSERT INTO ppl_people (id,name,created_at) VALUES (?,?,?)',id,a.family_name,nowIso());
      }
      run('INSERT INTO ppl_family (person_id,family_role) VALUES (?,?) ON CONFLICT(person_id) DO UPDATE SET family_role=excluded.family_role',id,a.family_role);
      return {data:{member:member(id)}};
    } },
  { name:'record_family_school_date', title:'Save a confirmed PTM or school date', scope:'A', status:'ours', built:'real', source,
    description:'Adds a confirmed school date to the private family book and a dated task to the local list. It does not guess a time, contact the school or send an invitation.',
    input:{ ...ref, school_kind:z.enum(['ptm','school_event']), school_title:name, school_date:z.string() },
    approvalSpec:a=>{
      const p=member(a.family_contact_id); date(a.school_date);
      return local('record_family_school_date',`Keep ${a.school_title} for ${p.name} on ${a.school_date}.`,a);
    },
    handler:a=>{
      const p=member(a.family_contact_id);
      const filters=[p.id,a.school_kind,a.school_title,a.school_date];
      const existing=get('SELECT task_id FROM ppl_family_dates WHERE person_id=? AND kind=? AND title=? AND due_on=?',...filters);
      if (existing) return {data:{task_id:existing.task_id,recorded:false}};
      const task=addTask({title:`${a.school_title}: ${p.name}`,due:a.school_date,plannedOn:a.school_date,source:'people'});
      run('INSERT INTO ppl_family_dates (person_id,kind,title,due_on,task_id) VALUES (?,?,?,?,?)',...filters,task.id);
      return {data:{task_id:task.id,recorded:true,note:'Saved in the local task list. No invitation or push alert was scheduled.'}};
    } },
  { name:'record_family_promise', title:'Keep a dated promise to a family member', scope:'A', status:'ours', built:'real', source,
    description:'Records a promise, such as a movie night, with its date and person. It appears in People promises and is not a booking, message or invitation.',
    input:{ ...ref, family_promise:name, promise_date:z.string() },
    approvalSpec:a=>{
      const p=member(a.family_contact_id); date(a.promise_date);
      return local('record_family_promise',`Record “${a.family_promise}” for ${p.name} on ${a.promise_date}.`,a);
    },
    handler:a=>{
      const p=member(a.family_contact_id);
      const previous=get('SELECT * FROM ppl_promises WHERE person_id=? AND promise=? AND due_on=? ORDER BY rowid DESC LIMIT 1',p.id,a.family_promise,a.promise_date);
      const promise=previous||addPromise({personId:p.id,personName:p.name,promise:a.family_promise,dueOn:a.promise_date,note:'Family promise'});
      return {data:{promise,recorded:!previous}};
    } },
  { name:'read_family_book', title:'Read family dates and promises', scope:'R', status:'ours', built:'real', source,
    description:'Lists family members with saved school dates and promises. No source other than this book is read.', input:{},
    handler:()=>{
      const members=all('SELECT p.id,p.name,f.family_role FROM ppl_family f JOIN ppl_people p ON p.id=f.person_id ORDER BY p.name');
      const school=all('SELECT d.*,p.name,t.done_at FROM ppl_family_dates d JOIN ppl_people p ON p.id=d.person_id LEFT JOIN tim_tasks t ON t.id=d.task_id ORDER BY d.due_on');
      const promises=all('SELECT a.id,a.person_name,a.promise,a.due_on,a.status FROM ppl_promises a JOIN ppl_family f ON f.person_id=a.person_id WHERE a.due_on IS NOT NULL ORDER BY a.due_on');
      return {data:{members,school,promises,as_of:ymd()}};
    } },
];
