import { FakeLink } from 'fake-link'

function PricingCard({ name, price }: { name: string; price: string }) {
  return (
    <div className="card">
      <h3 className="card-title">{name}</h3>
      <span className="badge">Popular</span>
      <button className="buy">Buy {price}</button>
    </div>
  )
}

export function App() {
  return (
    <main className="page">
      <PricingCard name="Pro" price="$12" />
      <FakeLink href="/docs">Read the docs</FakeLink>
    </main>
  )
}
