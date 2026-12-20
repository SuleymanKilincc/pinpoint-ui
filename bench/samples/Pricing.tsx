import { useState } from 'react'

type Tier = {
  name: string
  monthly: number
  yearly: number
  description: string
  features: string[]
  cta: string
  popular?: boolean
}

const tiers: Tier[] = [
  {
    name: 'Hobby',
    monthly: 0,
    yearly: 0,
    description: 'For side projects and trying things out.',
    features: ['1 project', '1,000 requests / day', 'Community support'],
    cta: 'Start for free',
  },
  {
    name: 'Pro',
    monthly: 19,
    yearly: 190,
    description: 'For individuals shipping real products.',
    features: ['Unlimited projects', '100,000 requests / day', 'Email support', 'Custom domains', 'Analytics'],
    cta: 'Start trial',
    popular: true,
  },
  {
    name: 'Team',
    monthly: 49,
    yearly: 490,
    description: 'For teams that need control and support.',
    features: ['Everything in Pro', 'SSO and audit log', 'Priority support', 'Role-based access', '99.9% uptime SLA'],
    cta: 'Contact sales',
  },
]

function Check() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true">
      <path fill="currentColor" d="M7.7 13.3 4.4 10l-1.4 1.4 4.7 4.7 9.3-9.3-1.4-1.4z" />
    </svg>
  )
}

function PriceCard({ tier, yearly }: { tier: Tier; yearly: boolean }) {
  const price = yearly ? tier.yearly : tier.monthly
  return (
    <div className={`relative flex flex-col rounded-2xl border bg-white p-6 ${tier.popular ? 'border-indigo-600 shadow-lg' : 'border-gray-200'}`}>
      {tier.popular && (
        <span className="mb-3 w-fit rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700">Most popular</span>
      )}
      <h3 className="text-base font-semibold text-gray-900">{tier.name}</h3>
      <p className="mt-1 text-sm text-gray-500">{tier.description}</p>
      <p className="mt-4 flex items-baseline gap-1">
        <span className="text-3xl font-semibold tracking-tight text-gray-900">${price}</span>
        <span className="text-sm text-gray-500">/{yearly ? 'year' : 'month'}</span>
      </p>
      <ul className="mt-6 flex-1 space-y-2 text-sm text-gray-700">
        {tier.features.map(feature => (
          <li key={feature} className="flex gap-2">
            <Check />
            {feature}
          </li>
        ))}
      </ul>
      <a
        href={tier.name === 'Team' ? '/contact' : '/signup'}
        className={`mt-6 rounded-lg px-4 py-2 text-center text-sm font-medium ${
          tier.popular ? 'bg-indigo-600 text-white hover:bg-indigo-700' : 'border border-gray-200 text-gray-900 hover:bg-gray-50'
        }`}
      >
        {tier.cta}
      </a>
    </div>
  )
}

export default function Pricing() {
  const [yearly, setYearly] = useState(false)
  return (
    <section className="bg-gray-50 px-6 py-16">
      <div className="mx-auto max-w-5xl">
        <div className="text-center">
          <h2 className="text-3xl font-semibold tracking-tight text-gray-900">Simple, honest pricing</h2>
          <p className="mt-2 text-gray-500">Start free. Upgrade when you need more.</p>
          <div className="mt-6 inline-flex rounded-lg border border-gray-200 bg-white p-1 text-sm">
            <button onClick={() => setYearly(false)} className={`rounded-md px-3 py-1 ${!yearly ? 'bg-gray-900 text-white' : 'text-gray-600'}`}>
              Monthly
            </button>
            <button onClick={() => setYearly(true)} className={`rounded-md px-3 py-1 ${yearly ? 'bg-gray-900 text-white' : 'text-gray-600'}`}>
              Yearly <span className="text-emerald-500">−17%</span>
            </button>
          </div>
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {tiers.map(tier => (
            <PriceCard key={tier.name} tier={tier} yearly={yearly} />
          ))}
        </div>
        <p className="mt-8 text-center text-xs text-gray-400">Prices in USD. Taxes may apply.</p>
      </div>
    </section>
  )
}
