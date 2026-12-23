# Reports sent on a schedule

A schedule sends a report ([reports.md](reports.md)) to people in the team by email, WhatsApp or both: every day,
every week on chosen days, or every month on the 1st, at a time on the store's clock. Each send is about the period that
has just ended, set beside the one before it:

| How often   | Sent                          | About                    | Set beside       |
| ----------- | ----------------------------- | ------------------------ | ---------------- |
| Every day   | each day at the time          | yesterday                | the day before   |
| Every week  | on the chosen days, at a time | last week, Monday–Sunday | the week before  |
| Every month | on the 1st, at the time       | last month               | the month before |

It keeps the report as it was shown when it was made: its grouping, the numbers picked and the filters.

## On the screen

- On a report, **Send on a schedule** (for people with `reports.schedule`) opens the form: name, how often and when,
  by email or WhatsApp, the language, and the people. People whose role cannot read the report are shown but cannot
  be picked; people without a WhatsApp number are marked.
- **Reports → Scheduled** lists every schedule with its next send (or Paused) and how its last send went. Opening one
  shows what it sends and to whom, its last 20 sends with who was left out and why, and **Send now**, **Pause** /
  **Start again**, **Edit** and **Delete**.
- Each person sets their own WhatsApp number under their name in the menu (**Your WhatsApp number**). Only they can
  change it; it is given with the country code (`+971501234567`).

## What a message holds

- **Email**: the report's name and period as the subject; then the store, the grouping and the earlier period; each
  number with its change (`Sales: AED 150.00 (+275%, was AED 40.00)`); the five biggest rows when it is not grouped by
  date; the Excel file attached; and a link that opens the same view in the dashboard for the same dates. It ends with
  who added the person, so they know why they get it.
- **WhatsApp**: the same summary and link, without the file.

A message service takes files only when it says so (`files: true`, [modules.md](modules.md#outside-services)); one
that does not, and every remote or API-recipe service for now, sends the summary and the link only. The first switched-on message service for a channel is used (Services, Messages).

## Who gets it, and with whose rights

- **People only from the team**, at most 50 a schedule; at most 100 schedules a store. Who may get it is checked when
  they are added and again at every send: someone who has left the team, or whose role can no longer read the report,
  is left out of that send, and the send says so.
- **The report is read with the rights of whoever made the schedule**, or last changed it: a person, or an agent key.
  If they leave the team, their key is cancelled or runs out, or they can no longer read the report as it is set, the
  send fails and the schedule pauses with the reason. Someone who may read it changes it to take it over.
- `reports.schedule` is needed to see, make, change or delete schedules. Owners and Managers have it. Agents with it
  can do the same through their tools; the files still never pass through an agent.

## Sending

The worker looks every 10 seconds for what is due. Each due time is claimed once, so two workers never send twice
(`report_sends` is unique on the schedule and the due time, and each message has its own idempotency key). A send
that fails is tried again after 5 and then 30 minutes, then marked failed with the reason; people already reached are
not sent to again. A send that reaches nobody (everyone left out) fails at once, without trying again or pausing.
Sends are kept 90 days.

The platform's own reasons are kept as codes (`maker-left`, `maker-cannot-read`, `reached-nobody`, `not-worked-out`,
`schedule-gone`), so each person reads them in their own language; the API gives the English sentence beside the code
(`error` and `problem`, `pausedWhy` and `pausedProblem`). A message service's own error is kept as it gave it.

Activity has a line when a schedule is made (`report.schedule.made`), changed (`report.schedule.changed`, with what
changed) or deleted (`report.schedule.deleted`), and for every send (`report.sent`, or `report.send.failed` with the
reason), in the name of whoever made it.

## Endpoints

| Method and path                                            | What it does                                             |
| ---------------------------------------------------------- | -------------------------------------------------------- |
| `GET /stores/:storeId/report-schedules`                    | Every schedule, with its next and last send              |
| `GET /stores/:storeId/report-schedules/recipients?report=` | The team, and whether each may read that report          |
| `GET /stores/:storeId/report-schedules/:id`                | One schedule and its last 20 sends                       |
| `POST /stores/:storeId/report-schedules`                   | Makes one (201)                                          |
| `PATCH /stores/:storeId/report-schedules/:id`              | Changes it, pauses it or starts it again                 |
| `DELETE /stores/:storeId/report-schedules/:id`             | Deletes it and its sends                                 |
| `POST /stores/:storeId/report-schedules/:id/send`          | Sends it now, about the period that has just ended (201) |
| `PATCH /me`                                                | Sets the person's own WhatsApp number (people only)      |

Send times and periods are worked out on the store's clock, so a change to summer time moves neither. The worker needs
`DASHBOARD_URL` for the links.

A PDF made on the server (with Arabic text shaped right) is a later item; until then the Excel file and the dashboard
link carry the report, and the dashboard prints it as a PDF.

## Checking

`tests/unit/report-schedules.test.ts` checks the next send times (today or tomorrow, chosen weekdays, the 1st of the
month, a change of the clock), the period each send is about, the message in English and Arabic and the dashboard link.
`tests/integration/report-schedules.test.ts` checks the WhatsApp number, who may be picked, what is refused, that the
numbers sent are the report's, the Excel file attached, that one store never sees another's schedules, that two workers
send once, the tries and the failure, people who left or lost the right to read, a send that reaches nobody, an agent
making and sending one and its schedule pausing when the key is cancelled, the maker leaving and someone taking it
over, and every line in Activity.
