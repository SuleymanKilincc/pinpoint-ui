// Runs before `npm publish` (both packages). npm publishes what is in this folder, so a clone that
// is behind GitHub would ship an old build under a new version number. This stops that: the clone
// must be on main, with no uncommitted changes, and not behind origin/main.
//
// Not a git clone: it warns and lets the publish go on. GitHub unreachable: it stops, since it
// cannot tell whether the clone is behind.
// To skip it on purpose: PINPOINT_SKIP_RELEASE_CHECK=1 npm publish

import { execFileSync } from 'node:child_process'

if (process.env.PINPOINT_SKIP_RELEASE_CHECK === '1') process.exit(0)

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const fail = message => {
  console.error(`\npinpoint release check: ${message}\nFix it and publish again (or set PINPOINT_SKIP_RELEASE_CHECK=1 to skip this check).\n`)
  process.exit(1)
}

let branch
try {
  branch = git('rev-parse', '--abbrev-ref', 'HEAD')
} catch {
  console.warn('pinpoint release check: not a git clone, skipped.')
  process.exit(0)
}

if (branch !== 'main') fail(`you are on "${branch}". Publish from main.`)
if (git('status', '--porcelain', '--untracked-files=no')) fail('there are uncommitted changes. Commit or stash them first.')
// New files in the source folders are compiled into the package too
const untracked = git('status', '--porcelain', '--untracked-files=all', '--', 'src', 'mcp/src')
if (untracked) fail(`there are files in src/ or mcp/src/ that are not in git:\n${untracked}`)

try {
  git('fetch', '--quiet', 'origin', 'main')
} catch {
  fail('could not reach GitHub (git fetch origin main failed), so it cannot tell whether this clone is up to date.')
}
const behind = Number(git('rev-list', '--count', 'HEAD..origin/main'))
if (behind > 0) fail(`this clone is ${behind} commit${behind === 1 ? '' : 's'} behind GitHub. Run "git pull" first.`)
