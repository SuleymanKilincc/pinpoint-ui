import { useState } from 'react'

type Order = { id: string; customer: string; email: string; total: number; status: 'paid' | 'pending' | 'refunded'; date: string }

const orders: Order[] = [
  { id: '#3210', customer: 'Olivia Martin', email: 'olivia@example.com', total: 1999, status: 'paid', date: 'Dec 18' },
  { id: '#3209', customer: 'Jackson Lee', email: 'jackson@example.com', total: 39, status: 'pending', date: 'Dec 18' },
  { id: '#3208', customer: 'Isabella Nguyen', email: 'isabella@example.com', total: 299, status: 'paid', date: 'Dec 17' },
  { id: '#3207', customer: 'William Kim', email: 'will@example.com', total: 99, status: 'refunded', date: 'Dec 16' },
  { id: '#3206', customer: 'Sofia Davis', email: 'sofia@example.com', total: 450, status: 'paid', date: 'Dec 16' },
  { id: '#3205', customer: 'Ethan Brown', email: 'ethan@example.com', total: 120, status: 'pending', date: 'Dec 15' },
]

const stats = [
  { label: 'Revenue', value: '$45,231', change: '+20.1%' },
  { label: 'Subscriptions', value: '2,350', change: '+180' },
  { label: 'Sales', value: '12,234', change: '+19%' },
  { label: 'Active now', value: '573', change: '+201' },
]

const nav = ['Overview', 'Orders', 'Products', 'Customers', 'Analytics', 'Settings']

const statusStyle: Record<Order['status'], string> = {
  paid: 'bg-emerald-50 text-emerald-700',
  pending: 'bg-amber-50 text-amber-700',
  refunded: 'bg-gray-100 text-gray-600',
}

function Sidebar({ active, onSelect }: { active: string; onSelect: (item: string) => void }) {
  return (
    <aside className="hidden w-56 shrink-0 border-r border-gray-200 bg-white p-4 md:block">
      <div className="mb-6 flex items-center gap-2 px-2">
        <div className="h-7 w-7 rounded-md bg-indigo-600" />
        <span className="text-sm font-semibold text-gray-900">Acme Inc.</span>
      </div>
      <nav className="space-y-1">
        {nav.map(item => (
          <button
            key={item}
            onClick={() => onSelect(item)}
            className={`w-full rounded-md px-2 py-1.5 text-left text-sm ${
              item === active ? 'bg-gray-100 font-medium text-gray-900' : 'text-gray-600 hover:bg-gray-50'
            }`}
          >
            {item}
          </button>
        ))}
      </nav>
    </aside>
  )
}

function StatCard({ label, value, change }: { label: string; value: string; change: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-sm text-gray-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-gray-900">{value}</p>
      <p className="mt-1 text-xs text-emerald-600">{change} from last month</p>
    </div>
  )
}

function OrdersTable({ rows }: { rows: Order[] }) {
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
        <h2 className="text-sm font-semibold text-gray-900">Recent orders</h2>
        <a href="/orders" className="text-sm text-indigo-600 hover:underline">
          View all
        </a>
      </div>
      <table className="w-full text-left text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-500">
          <tr>
            <th className="px-4 py-2 font-medium">Order</th>
            <th className="px-4 py-2 font-medium">Customer</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Date</th>
            <th className="px-4 py-2 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(order => (
            <tr key={order.id} className="hover:bg-gray-50">
              <td className="px-4 py-2 font-medium text-gray-900">{order.id}</td>
              <td className="px-4 py-2">
                <div className="text-gray-900">{order.customer}</div>
                <div className="text-xs text-gray-500">{order.email}</div>
              </td>
              <td className="px-4 py-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusStyle[order.status]}`}>{order.status}</span>
              </td>
              <td className="px-4 py-2 text-gray-500">{order.date}</td>
              <td className="px-4 py-2 text-right tabular-nums text-gray-900">${order.total.toLocaleString('en-US')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Dashboard() {
  const [active, setActive] = useState('Overview')
  const [range, setRange] = useState('30d')

  return (
    <div className="flex min-h-screen bg-gray-50">
      <Sidebar active={active} onSelect={setActive} />
      <main className="flex-1 p-6">
        <div className="mb-6 flex items-center gap-3">
          <h1 className="text-xl font-semibold text-gray-900">{active}</h1>
          <select
            value={range}
            onChange={event => setRange(event.target.value)}
            className="rounded-md border border-gray-200 bg-white px-2 py-1 text-sm text-gray-700"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
          </select>
          <button className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">Export</button>
        </div>
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {stats.map(stat => (
            <StatCard key={stat.label} {...stat} />
          ))}
        </div>
        <OrdersTable rows={orders} />
      </main>
    </div>
  )
}
