# The 23 automation rules

Generated from the registry (`sangati docs`).

`AUTO` rules may run on a schedule or a trigger. `ASK` rules never run themselves: they name the thing that always
stops for a yes. `state` is whether this build can run the rule or only declare it.

## Business and entrepreneurship

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `biz-dues-15d` | Daily 8am | `draft_followup_message` | runnable | Dues older than 15 days become one draft reminder per customer |
| AUTO | `biz-new-enquiry` | On a new enquiry | `log_new_enquiry` | runnable | A new enquiry is logged, a reply drafted, the owner told |
| AUTO | `biz-stock-reorder` | Monday 9am | `draft_purchase_order` | runnable | Stock below the reorder point becomes a drafted purchase order |
| ASK | `biz-broadcast` | Before any broadcast | `draft_broadcast` | asks only | The owner reads the list and the words before a single message goes out. |

## Financial management

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `fin-statement` | Monthly | `track_expenses_and_subscriptions` | runnable | What the statements say: spending by category, subscriptions, price rises |
| AUTO | `fin-bill-due-3d` | Daily 9am | `manage_bills_and_payments` | runnable | A bill due within 3 days, with the amount and the day |
| AUTO | `fin-renewal-7d` | Daily 9am | `manage_bills_and_payments` | runnable | A subscription that renews within 7 days: keep or cancel |
| ASK | `fin-payments` | Payments | `manage_bills_and_payments` | asks only | The tool produces a link. A person pays. |

## Time and productivity

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `time-7am-brief` | Daily 7am | `build_daily_brief` | runnable | Today's calendar, what is late and what is due, in one short brief |
| AUTO | `time-leave-by` | Every 15 minutes | `read_calendar` | runnable | Leave-by time for a meeting that names a place |
| AUTO | `time-task-no-block` | Daily 8am | `find_free_slots` | runnable | A task due today with no block gets a proposed slot |
| ASK | `time-move-someone-else` | Moving a meeting | `create_or_move_event` | asks only | Needs a yes every time, no standing rule allowed. |

## Health and wellbeing

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `health-medicine-times` | Daily 8am | `set_medicine_reminders` | runnable | A reminder at each medicine time, and nothing else |
| AUTO | `health-lab-report` | When a report is filed | `file_new_report` | runnable | A lab report lands: the numbers read, anything out of range flagged |
| AUTO | `health-followup-7d` | Daily 9am | `read_next_followup` | runnable | Follow-up due in 7 days: ask whether to book it |
| ASK | `health-records` | Records and bookings | `book_appointment` | asks only | No record shared, no appointment booked, without a yes. |

## People and relationships

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `people-replies-3d` | Daily 8am | `read_who_you_owe_a_reply` | runnable | Replies owed more than 3 days, one line each |
| AUTO | `people-birthday-3d` | Daily 8am | `draft_birthday_message` | runnable | A birthday in 3 days gets a drafted message, never a sent one |
| AUTO | `people-60d-silence` | Mondays 9am | `read_relationship_drift` | runnable | 60 days of silence for someone who matters: one nudge, then it stops |
| ASK | `people-sending` | Sending | `send_message` | asks only | Always a yes, unless a standing rule names that person and that occasion. |

## Everyday operations

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
| AUTO | `everyday-expiry-30d` | Daily 9am | `read_what_expires_next` | runnable | Expiry in 30 days: a heads-up naming the document and the day |
| AUTO | `everyday-missing-bills` | Monthly, on the 1st | `read_bill` | runnable | Bills expected but never received |
| AUTO | `everyday-vendor-silent` | Daily 9am | `draft_request_with_photos` | runnable | Vendor silent for 2 days after a request: it is worth a follow-up |

## Education

| kind | rule | when | tool | state | what happens |
|---|---|---|---|---|---|
