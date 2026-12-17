export type ClientBilling = {
  name: string
  subscriptions: {
    id: string
    name: string
    amountCents: number
    cadence: string
    nextDue: string | null
    dueOnChargeDay: boolean
    autopay: boolean
    autopayUrl?: string
  }[]
  invoices: {
    id: string
    number: string
    amountCents: number
    dueDate: string
    status: string
    payUrl: string | null
  }[]
}

const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" })
const pretty = (day: string) => date.format(new Date(`${day}T00:00:00Z`))
const states: Record<string, string> = {
  sent: "Unpaid",
  processing: "Processing",
  paid: "Paid",
  cancelled: "Cancelled",
}

function Action({ url, children }: { url?: string | null; children: string }) {
  if (!url) return null
  const link = URL.canParse(url) ? new URL(url) : null
  if (link?.protocol !== "https:") return null
  return (
    <a className="btn" href={link.href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}

export function BillingScreen({ billing }: { billing: ClientBilling }) {
  return (
    <>
      <h1>Billing</h1>
      <p>{billing.name}</p>
      <section>
        <h2>Subscriptions</h2>
        {billing.subscriptions.length ? (
          <div className="card tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Subscription</th>
                  <th>Amount</th>
                  <th>Next date</th>
                  <th>Autopay</th>
                </tr>
              </thead>
              <tbody>
                {billing.subscriptions.map(row => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>
                      {money.format(row.amountCents / 100)} / {row.cadence === "yearly" ? "year" : "month"}
                    </td>
                    <td>
                      {row.nextDue ? `${row.dueOnChargeDay ? "Due" : "Invoice"} ${pretty(row.nextDue)}` : "Paused"}
                    </td>
                    <td>
                      <Action url={row.autopayUrl}>{row.autopay ? "Manage autopay" : "Set up autopay"}</Action>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No subscriptions.</p>
        )}
      </section>
      <section>
        <h2>Invoices</h2>
        {billing.invoices.length ? (
          <div className="card tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Amount</th>
                  <th>Due date</th>
                  <th>Status</th>
                  <th>
                    <span className="sr-only">Payment</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {billing.invoices.map(row => (
                  <tr key={row.id}>
                    <td>{row.number}</td>
                    <td>{money.format(row.amountCents / 100)}</td>
                    <td>{pretty(row.dueDate)}</td>
                    <td>{states[row.status]}</td>
                    <td>
                      <Action url={row.payUrl}>Pay now</Action>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No invoices.</p>
        )}
      </section>
    </>
  )
}
