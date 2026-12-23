import type { Handle } from 'remix/component'
import { redirect } from 'remix/response/redirect'
import { createController } from 'remix/router'

import { currentDeviceId, isDeviceId } from '../data/devices.ts'
import { byItselfChoices, reportId, reportKinds, reportsByItself, reportsOn, sentReports, setReportsByItself, setReportsOn, startReport } from '../media/reports.ts'
import type { ByItself, ReportKind, ReportState, SentReport } from '../media/reports.ts'
import { logPageError } from '../media/server-log.ts'
import { routes } from '../routes.ts'
import { ReportForm } from '../ui/public/report.tsx'
import { Document, ManageTabs } from './document.tsx'

// "Something's wrong?" (/report, for everyone in the house, once reports are on), Manage › Reports, and where pages send
// their errors.

const STATES: Record<ReportState, string> = {
  making: 'Being made',
  waiting: 'Waiting for the internet',
  refused: 'Not on the list yet: tried again by itself',
  later: 'Too many today: sent later',
  sent: 'Sent',
  failed: 'Didn’t work',
}

function ReportsPage(handle: Handle<{ on: boolean; id: string | null; byItself: { choice: ByItself; until: number | null }; made: string | null; sent: SentReport[] }>) {
  return () => {
    let { on, id, byItself, made, sent } = handle.props
    return (
      <Document title="Reports" nav="manage" crumbs={[{ label: 'Manage' }]}>
        <h1>Manage</h1>
        <ManageTabs active="reports" />
        <h2>Reports about problems</h2>
        <p class="muted" style="max-width: 760px">
          For when someone else looks after this TMS for you. When it’s on, <strong>Something’s wrong?</strong> is in the menu: it sends them the
          logs, so they can see what went wrong.
        </p>
        <p class="muted" style="max-width: 760px">
          A report has error messages, versions, and details about this TMS and its devices. Names of movies, music and files can be in it, and
          the names of your devices. Passwords and keys are left out. It’s locked before it leaves, so only the person who looks after TMS can open it.
        </p>
        <form method="post" action={routes.reports.save.href()} class="inline-form">
          <input type="hidden" name="on" value={on ? 'no' : 'yes'} />
          <button type="submit" class={on ? 'quiet' : 'primary'}>
            {on ? 'Turn off' : 'Turn on'}
          </button>
        </form>
        {on && (
          <section class="form-card" style="margin-top: 20px">
            <h2>Send by itself</h2>
            <p class="muted">
              {byItself.until
                ? `A report every day until ${new Date(byItself.until).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, and when TMS keeps crashing. Then it goes back to what it was.`
                : byItself.choice === 'crashes'
                  ? 'TMS sends a report when it, or the TV app on its box, keeps crashing. At most one a day.'
                  : 'TMS only sends a report when someone presses the button.'}
            </p>
            <form method="post" action={routes.reports.byItself.href()} class="choice-row">
              {Object.entries(byItselfChoices).map(([value, label]) => (
                <button key={value} type="submit" name="by_itself" value={value} class={byItself.choice === value ? 'primary' : undefined} aria-pressed={byItself.choice === value ? 'true' : 'false'}>
                  {label}
                </button>
              ))}
            </form>
          </section>
        )}
        {on && made && <ReportForm key={made} kinds={[]} url="" stateUrl={routes.reports.state.href({ code: 'CODE' })} code={made} />}
        {on && !made && (
          <form method="post" action={routes.reports.now.href()} style="margin: 20px 0">
            <button type="submit">Send a report now</button>
          </form>
        )}
        {on && id && (
          <div class="form-card" style="margin-top: 20px">
            <h3 style="margin-top: 0">This TMS’s report ID</h3>
            <p>
              <code style="overflow-wrap: anywhere; user-select: all">{id}</code>
            </p>
            <p class="muted" style="margin-bottom: 0">
              Reports only arrive once the person who looks after TMS has added this ID to their list. Give it to nobody else.
            </p>
          </div>
        )}
        {sent.length > 0 && (
          <>
            <h3>Reports made here</h3>
            <ul class="rows">
              {sent.map((report) => (
                <li key={report.code} class="row">
                  <strong>{report.code}</strong> {report.what}
                  <span class="muted">
                    {' '}
                    · {new Date(report.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {STATES[report.state]}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Document>
    )
  }
}

export const reportsController = createController(routes.reports, {
  actions: {
    async index(context) {
      if (!(await reportsOn(context.db))) return redirect(routes.reports.manage.href(), 302)
      return context.render(
        <Document title="Something’s wrong?" nav="report">
          <div class="box-page">
            <h1>Something’s wrong?</h1>
            <p class="muted">
              Send a report to the person who looks after TMS. It has TMS’s logs, where names of what you watch and play can be. Passwords are left out.
            </p>
            <ReportForm
              kinds={Object.entries(reportKinds).map(([value, label]) => ({ value, label }))}
              url={routes.reports.send.href()}
              stateUrl={routes.reports.state.href({ code: 'CODE' })}
            />
          </div>
        </Document>,
      )
    },
    async send(context) {
      if (!(await reportsOn(context.db))) return Response.json({ error: 'Reports are turned off (Manage › Reports).' }, { status: 403 })
      let body = (await context.request.json().catch(() => null)) as Record<string, unknown> | null
      let kind = body?.kind
      if (typeof kind !== 'string' || !Object.hasOwn(reportKinds, kind)) return Response.json({ error: 'Pick what it’s about.' }, { status: 400 })
      let text = (value: unknown, most: number) => (typeof value === 'string' ? value.slice(-most) : '')
      let code = await startReport(context.db, {
        what: reportKinds[kind as ReportKind],
        note: text(body?.note, 2000),
        appLog: text(body?.appLog, 2_000_000),
        device: {
          id: isDeviceId(body?.device) ? body.device : currentDeviceId(context.request),
          browser: context.request.headers.get('User-Agent') ?? '',
          page: text(body?.from, 500),
          app: text(body?.app, 60),
        },
      })
      return Response.json({ code })
    },
    async state(context) {
      let report = (await sentReports(context.db)).find((r) => r.code === context.params.code)
      return Response.json({ state: report?.state ?? null }, { headers: { 'Cache-Control': 'no-store' } })
    },
    async manage(context) {
      let on = await reportsOn(context.db)
      return context.render(<ReportsPage on={on} id={on ? await reportId(context.db) : null} byItself={await reportsByItself(context.db)} made={/^\d{4}$/.exec(context.url.searchParams.get('made') ?? '')?.[0] ?? null} sent={await sentReports(context.db)} />)
    },
    async save(context) {
      await setReportsOn(context.db, context.formData.get('on') === 'yes')
      return redirect(routes.reports.manage.href(), 303)
    },
    async byItself(context) {
      let choice = context.formData.get('by_itself')
      if (typeof choice === 'string' && Object.hasOwn(byItselfChoices, choice)) await setReportsByItself(context.db, choice as ByItself)
      return redirect(routes.reports.manage.href(), 303)
    },
    async now(context) {
      if (!(await reportsOn(context.db))) return redirect(routes.reports.manage.href(), 303)
      let device = { id: currentDeviceId(context.request), browser: context.request.headers.get('User-Agent') ?? '', page: '', app: '' }
      let code = await startReport(context.db, { what: 'Sent from Manage', device })
      return redirect(`${routes.reports.manage.href()}?made=${code}`, 303)
    },
    async pageError(context) {
      logPageError(await context.request.json().catch(() => null), context.request.headers.get('User-Agent') ?? '')
      return new Response(null, { status: 204 })
    },
  },
})
