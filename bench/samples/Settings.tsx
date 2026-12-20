import { useState } from 'react'

type Tab = 'profile' | 'notifications' | 'billing' | 'security'

const tabs: { id: Tab; label: string }[] = [
  { id: 'profile', label: 'Profile' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'billing', label: 'Billing' },
  { id: 'security', label: 'Security' },
]

const notificationOptions = [
  { id: 'comments', title: 'Comments', description: 'When someone comments on your post.' },
  { id: 'mentions', title: 'Mentions', description: 'When someone mentions you by name.' },
  { id: 'followers', title: 'New followers', description: 'When someone starts following you.' },
  { id: 'digest', title: 'Weekly digest', description: 'A summary of activity every Monday.' },
  { id: 'product', title: 'Product updates', description: 'New features and improvements.' },
]

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-gray-200'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition ${checked ? 'left-4' : 'left-0.5'}`} />
    </button>
  )
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-6 border-b border-gray-200 py-8 md:grid-cols-3">
      <div>
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-500">{description}</p>
      </div>
      <div className="md:col-span-2">{children}</div>
    </section>
  )
}

function ProfileForm() {
  const [name, setName] = useState('Jane Cooper')
  const [username, setUsername] = useState('janecooper')
  const [bio, setBio] = useState('Designer and front-end developer. Coffee first.')
  const [website, setWebsite] = useState('https://jane.dev')

  return (
    <form className="space-y-4" onSubmit={event => event.preventDefault()}>
      <div className="flex items-center gap-4">
        <div className="h-14 w-14 rounded-full bg-gradient-to-br from-indigo-400 to-pink-400" />
        <button type="button" className="rounded-md border border-gray-200 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
          Change avatar
        </button>
        <button type="button" className="text-sm text-gray-500 hover:text-gray-700">
          Remove
        </button>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="font-medium text-gray-700">Name</span>
          <input value={name} onChange={e => setName(e.target.value)} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
        </label>
        <label className="block text-sm">
          <span className="font-medium text-gray-700">Username</span>
          <div className="mt-1 flex rounded-md border border-gray-300">
            <span className="border-r border-gray-300 bg-gray-50 px-3 py-2 text-gray-500">acme.com/</span>
            <input value={username} onChange={e => setUsername(e.target.value)} className="w-full rounded-r-md px-3 py-2" />
          </div>
        </label>
      </div>
      <label className="block text-sm">
        <span className="font-medium text-gray-700">Bio</span>
        <textarea value={bio} onChange={e => setBio(e.target.value)} rows={3} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
        <span className="mt-1 block text-xs text-gray-500">{160 - bio.length} characters left.</span>
      </label>
      <label className="block text-sm">
        <span className="font-medium text-gray-700">Website</span>
        <input value={website} onChange={e => setWebsite(e.target.value)} className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2" />
      </label>
      <div className="flex justify-end gap-2">
        <button type="reset" className="rounded-md px-3 py-2 text-sm text-gray-700 hover:bg-gray-50">
          Cancel
        </button>
        <button type="submit" className="rounded-md bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700">
          Save changes
        </button>
      </div>
    </form>
  )
}

function NotificationList() {
  const [enabled, setEnabled] = useState<Record<string, boolean>>({ comments: true, mentions: true, digest: true })
  return (
    <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
      {notificationOptions.map(option => (
        <li key={option.id} className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <p className="text-sm font-medium text-gray-900">{option.title}</p>
            <p className="text-sm text-gray-500">{option.description}</p>
          </div>
          <Toggle label={option.title} checked={!!enabled[option.id]} onChange={value => setEnabled(e => ({ ...e, [option.id]: value }))} />
        </li>
      ))}
    </ul>
  )
}

function DangerZone() {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4">
      <p className="text-sm text-red-800">Deleting your account removes all projects, files and billing history. This cannot be undone.</p>
      {confirming ? (
        <div className="mt-3 flex gap-2">
          <button className="rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white">Yes, delete everything</button>
          <button onClick={() => setConfirming(false)} className="rounded-md px-3 py-2 text-sm text-gray-700">
            Keep my account
          </button>
        </div>
      ) : (
        <button onClick={() => setConfirming(true)} className="mt-3 rounded-md bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700">
          Delete account
        </button>
      )}
    </div>
  )
}

export default function Settings() {
  const [tab, setTab] = useState<Tab>('profile')
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <h1 className="text-lg font-semibold text-gray-900">Settings</h1>
          <a href="/" className="text-sm text-gray-500 hover:text-gray-700">
            Back to app
          </a>
        </div>
        <nav className="mx-auto flex max-w-4xl gap-6 px-6">
          {tabs.map(item => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`border-b-2 pb-3 text-sm ${tab === item.id ? 'border-indigo-600 font-medium text-gray-900' : 'border-transparent text-gray-500'}`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-6">
        <Section title="Profile" description="This information is shown on your public page.">
          <ProfileForm />
        </Section>
        <Section title="Notifications" description="Choose what we email you about.">
          <NotificationList />
        </Section>
        <Section title="Delete account" description="Permanently remove your account and data.">
          <DangerZone />
        </Section>
      </main>
    </div>
  )
}
