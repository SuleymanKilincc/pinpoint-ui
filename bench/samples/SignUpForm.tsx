import { useState, type FormEvent } from 'react'

type Field = 'name' | 'email' | 'password'

export default function SignUpForm() {
  const [values, setValues] = useState<Record<Field, string>>({ name: '', email: '', password: '' })
  const [agreed, setAgreed] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  const update = (field: Field) => (event: { target: { value: string } }) => setValues(v => ({ ...v, [field]: event.target.value }))

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setSubmitting(true)
    try {
      await fetch('/api/signup', { method: 'POST', body: JSON.stringify(values) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <form onSubmit={onSubmit} className="w-full max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Create your account</h1>
          <p className="mt-1 text-sm text-gray-500">Start your 14-day free trial. No card needed.</p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            GitHub
          </button>
          <button type="button" className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            Google
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs text-gray-400">
          <div className="h-px flex-1 bg-gray-200" />
          or
          <div className="h-px flex-1 bg-gray-200" />
        </div>

        <label className="block">
          <span className="text-sm font-medium text-gray-700">Full name</span>
          <input name="name" value={values.name} onChange={update('name')} className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Email</span>
          <input
            name="email"
            type="email"
            value={values.email}
            onChange={update('email')}
            placeholder="jane@example.com"
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Password</span>
          <input
            name="password"
            type="password"
            value={values.password}
            onChange={update('password')}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <span className="mt-1 block text-xs text-gray-500">At least 8 characters.</span>
        </label>

        <label className="flex items-start gap-2 text-sm text-gray-600">
          <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="mt-0.5" />
          <span>
            I agree to the <a href="/terms" className="text-indigo-600 underline">terms</a> and{' '}
            <a href="/privacy" className="text-indigo-600 underline">privacy policy</a>.
          </span>
        </label>

        <button
          type="submit"
          disabled={!agreed || submitting}
          className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {submitting ? 'Creating…' : 'Create account'}
        </button>

        <p className="text-center text-sm text-gray-500">
          Already have an account? <a href="/login" className="font-medium text-gray-900">Sign in</a>
        </p>
      </form>
    </div>
  )
}
