// Shared constants and helpers for popup and content script.

const DEFAULT_SETTINGS = {
  source: 'en',
  target: 'ja',
  auto: true,
  helper: false,
  concurrency: 8,
  disabledRepos: [],
  areas: {
    issue: { title: true, body: true, list: true },
    pull: { title: true, body: true, list: true },
    readme: { body: true },
    projects: { title: true, body: true },
  },
};

// Merges stored settings over defaults, including the nested areas objects.
// Migrates the pre-PR-support flat shape { title, body } to the issue bucket.
// Why: the flat shape predates PR support (only issue pages existed, commit
// 044d8ab), so it can only describe issue preferences; seeding the pull
// bucket too would invent a choice the user never made.
function normalizeSettings(stored) {
  const migrated = stored?.areas?.issue ? stored.areas : { issue: stored?.areas };
  // Popup writes the raw input value (NaN when the field is emptied), and
  // old installs have no concurrency key — both fall back to the default.
  // Capped: beyond ~100 concurrent inferences the engine gets flooded
  // (observed in other projects relying on the same API), so stay under it.
  const parsed = Number.parseInt(stored?.concurrency, 10);
  const concurrency = Number.isNaN(parsed)
    ? DEFAULT_SETTINGS.concurrency
    : Math.min(96, Math.max(1, parsed));
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    concurrency,
    disabledRepos: normalizeDisabledRepos(stored?.disabledRepos),
    areas: {
      issue: { ...DEFAULT_SETTINGS.areas.issue, ...migrated.issue },
      pull: { ...DEFAULT_SETTINGS.areas.pull, ...migrated.pull },
      readme: { ...DEFAULT_SETTINGS.areas.readme, ...migrated.readme },
      projects: { ...DEFAULT_SETTINGS.areas.projects, ...migrated.projects },
    },
  };
}

// Top-level GitHub paths that have two segments like /:a/:b but are not repositories.
// Prevents showing a bogus repo toggle on /orgs/x etc. and rejects non-repo URLs.
const NON_REPO_OWNERS = new Set([
  'about', 'account', 'apps', 'codespaces', 'collections', 'contact',
  'copilot', 'dashboard', 'enterprises', 'events', 'explore', 'features',
  'issues', 'join', 'login', 'logout', 'marketplace', 'new', 'notifications',
  'organizations', 'orgs', 'pricing', 'pulls', 'search', 'security',
  'sessions', 'settings', 'signup', 'site', 'sponsors', 'stars', 'topics',
  'trending', 'users', 'watching',
]);

const PROJECTS_OWNER_PATTERN = /^\/(?:orgs|users)\/([^/]+)\/projects\/\d+(?:\/|$)/;
// Allows underscores because Enterprise Managed Users (EMU) carry _shortcode.
const SEGMENT_PATTERN = /^[a-z0-9._-]+$/;

function isValidSegment(seg) {
  return seg !== '.' && seg !== '..' && SEGMENT_PATTERN.test(seg);
}

// Reads the issue pane's repository from a Projects board query string:
// ?pane=issue&issue=<owner>|<repo>|<number> (pipes arrive URL-encoded).
// The path only carries the board owner, so this is the sole per-repo signal.
// Gated on pane=issue like currentPage(): a leftover issue param on the bare
// board must not make the board itself look like that repository.
function projectsRepoFromSearch(search) {
  const params = new URLSearchParams(search);
  if (params.get('pane') !== 'issue') return null;
  const [owner, repoName = ''] = (params.get('issue') || '').split('|');
  const ownerSegment = owner.toLowerCase();
  const repoSegment = repoName.toLowerCase();
  if (!isValidSegment(ownerSegment) || !isValidSegment(repoSegment)) return null;
  return `${ownerSegment}/${repoSegment}`;
}

// Extracts { repo, owner } (both lowercased, or null) from a github.com location.
// Projects boards keep the repo out of the path: it comes from the issue pane
// query when one is open, and repo stays null on the bare board so nothing but
// owner/* rules (matched against the board owner) disable it.
function parseGitHubContext(pathname, search = '') {
  const projectsMatch = PROJECTS_OWNER_PATTERN.exec(pathname);
  if (projectsMatch) {
    const repo = projectsRepoFromSearch(search);
    if (repo) return { repo, owner: repo.split('/')[0] };
    return { repo: null, owner: projectsMatch[1].toLowerCase() };
  }
  const match = /^\/([^/]+)\/([^/]+)(?:\/|$)/.exec(pathname);
  if (!match) return { repo: null, owner: null };
  const owner = match[1].toLowerCase();
  const repoName = match[2].toLowerCase();
  if (NON_REPO_OWNERS.has(owner) || !isValidSegment(owner) || !isValidSegment(repoName)) {
    return { repo: null, owner: null };
  }
  return { repo: `${owner}/${repoName}`, owner };
}

// Normalizes user input or stored entries into "owner/repo" or "owner/*".
// Accepts bare patterns and github.com URLs (stripping .git and subpaths).
function normalizeRepoPattern(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text) return null;

  let owner;
  let repo;
  const hasScheme = /^https?:\/\//i.test(text);
  if (hasScheme || /^(?:www\.)?github\.com\//i.test(text)) {
    let url;
    try {
      url = new URL(hasScheme ? text : `https://${text}`);
    } catch {
      return null;
    }
    const host = url.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') return null;
    const segments = url.pathname.split('/').filter(Boolean);
    if (segments.length < 2) return null;
    owner = segments[0].toLowerCase();
    repo = segments[1].toLowerCase().replace(/\.git$/, '');
  } else {
    const parts = text.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2) return null;
    owner = parts[0].toLowerCase();
    repo = parts[1].toLowerCase();
  }

  if (NON_REPO_OWNERS.has(owner) || !isValidSegment(owner)) return null;
  if (repo !== '*' && !isValidSegment(repo)) return null;
  return `${owner}/${repo}`;
}

function normalizeDisabledRepos(list) {
  if (!Array.isArray(list)) return [];
  const result = new Set();
  for (const item of list) {
    const normalized = normalizeRepoPattern(item);
    if (normalized) result.add(normalized);
  }
  return [...result];
}

// Returns the matching disabled rule ("owner/repo" or "owner/*") for a page
// context, or null when enabled. Exact repo matches take precedence over
// owner/* so per-repo UI reflects an explicit entry first.
function findDisabledRule(disabledRepos, context) {
  if (!context || !Array.isArray(disabledRepos) || !disabledRepos.length) return null;
  if (context.repo && disabledRepos.includes(context.repo)) return context.repo;
  if (context.owner) {
    const wildcard = `${context.owner}/*`;
    if (disabledRepos.includes(wildcard)) return wildcard;
  }
  return null;
}
