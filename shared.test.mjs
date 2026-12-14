import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Load shared.js in the current realm (matching classic-script globals without cross-realm prototypes).
function loadShared() {
  const code = fs.readFileSync(new URL('./shared.js', import.meta.url), 'utf8');
  return new Function(
    `${code}\nreturn { DEFAULT_SETTINGS, normalizeSettings, parseGitHubContext, normalizeRepoPattern, normalizeDisabledRepos, findDisabledRule };`
  )();
}

const {
  normalizeSettings,
  parseGitHubContext,
  normalizeRepoPattern,
  findDisabledRule,
} = loadShared();

test('parseGitHubContext extracts repo/owner on repository pages and owner-only on Projects', () => {
  assert.deepEqual(parseGitHubContext('/J4rvisCmd/My.Repo-1/issues/42'), {
    repo: 'j4rviscmd/my.repo-1',
    owner: 'j4rviscmd',
  });
  assert.deepEqual(parseGitHubContext('/alice_corp/internal_app'), {
    repo: 'alice_corp/internal_app',
    owner: 'alice_corp',
  });
  assert.deepEqual(parseGitHubContext('/orgs/My-Org/projects/5/views/2'), {
    repo: null,
    owner: 'my-org',
  });
  assert.deepEqual(parseGitHubContext('/users/J4rvisCmd/projects/1'), {
    repo: null,
    owner: 'j4rviscmd',
  });
});

test('parseGitHubContext reads the pane repository from the Projects issue query', () => {
  const pane = parseGitHubContext(
    '/users/j4rviscmd/projects/1/views/1',
    '?sliceBy%5Bvalue%5D=j4rviscmd%2Fbilibili-downloader-gui&pane=issue&itemId=324801876&issue=j4rviscmd%7Cbilibili-downloader-gui%7C1025'
  );
  assert.deepEqual(pane, {
    repo: 'j4rviscmd/bilibili-downloader-gui',
    owner: 'j4rviscmd',
  });
  // The pane's own repo wins over the board owner, so owner/* follows the content.
  assert.deepEqual(parseGitHubContext('/orgs/acme/projects/7', '?pane=issue&issue=other%7Crepo%7C12'), {
    repo: 'other/repo',
    owner: 'other',
  });
  // Bare board or unusable reference: fall back to the board owner.
  assert.deepEqual(parseGitHubContext('/orgs/acme/projects/7', '?pane=issue'), { repo: null, owner: 'acme' });
  assert.deepEqual(parseGitHubContext('/orgs/acme/projects/7', '?pane=issue&issue=broken'), {
    repo: null,
    owner: 'acme',
  });
  assert.deepEqual(parseGitHubContext('/orgs/acme/projects/7', '?issue=..%7C..%7C1'), { repo: null, owner: 'acme' });
  // A leftover issue param without the open pane keeps the board context.
  assert.deepEqual(
    parseGitHubContext('/users/j4rviscmd/projects/1/views/1', '?issue=j4rviscmd%7Cbilibili-downloader-gui%7C1025'),
    { repo: null, owner: 'j4rviscmd' }
  );
});

test('findDisabledRule applies repo rules to a Projects pane context', () => {
  const pane = parseGitHubContext(
    '/users/j4rviscmd/projects/1/views/1',
    '?pane=issue&issue=j4rviscmd%7Cbilibili-downloader-gui%7C1025'
  );
  assert.equal(
    findDisabledRule(['j4rviscmd/bilibili-downloader-gui'], pane),
    'j4rviscmd/bilibili-downloader-gui'
  );
  assert.equal(findDisabledRule(['j4rviscmd/*'], pane), 'j4rviscmd/*');
  assert.equal(findDisabledRule(['other/repo'], pane), null);
});

test('parseGitHubContext ignores non-repository top-level GitHub paths', () => {
  for (const path of [
    '/',
    '/j4rviscmd',
    '/orgs/my-org',
    '/orgs/my-org/repositories',
    '/users/j4rviscmd',
    '/settings/profile',
    '/notifications',
    '/marketplace/actions',
  ]) {
    assert.deepEqual(parseGitHubContext(path), { repo: null, owner: null }, path);
  }
});

test('normalizeRepoPattern accepts bare patterns, wildcards, and GitHub URLs', () => {
  assert.equal(normalizeRepoPattern('Owner/Repo'), 'owner/repo');
  assert.equal(normalizeRepoPattern('  owner/*  '), 'owner/*');
  assert.equal(normalizeRepoPattern('/alice_corp/my.repo_1-2/'), 'alice_corp/my.repo_1-2');
  assert.equal(normalizeRepoPattern('https://github.com/Owner/Repo/issues/123?tab=1#top'), 'owner/repo');
  assert.equal(normalizeRepoPattern('https://github.com/Owner/Repo.git'), 'owner/repo');
  assert.equal(normalizeRepoPattern('http://www.github.com/owner/repo/'), 'owner/repo');
  assert.equal(normalizeRepoPattern('github.com/owner/repo'), 'owner/repo');
});

test('normalizeRepoPattern rejects invalid inputs and non-GitHub/non-repo URLs', () => {
  for (const bad of [
    '',
    '   ',
    'owner',
    'owner/',
    '/repo',
    '*/repo',
    '*/*',
    'owner/repo/extra',
    'owner/.',
    'owner/..',
    '../repo',
    'orgs/my-org',
    'https://github.com/orgs/my-org/projects/1',
    'https://example.com/owner/repo',
    'owner/repo name',
    null,
    123,
  ]) {
    assert.equal(normalizeRepoPattern(bad), null, String(bad));
  }
});

test('findDisabledRule prioritizes exact repo match over owner wildcard and supports Projects', () => {
  const rules = ['my-org/*', 'my-org/jp-app'];
  assert.equal(findDisabledRule(rules, { repo: 'my-org/jp-app', owner: 'my-org' }), 'my-org/jp-app');
  assert.equal(findDisabledRule(rules, { repo: 'my-org/other', owner: 'my-org' }), 'my-org/*');
  assert.equal(findDisabledRule(rules, { repo: null, owner: 'my-org' }), 'my-org/*');
  assert.equal(findDisabledRule(['my-org/jp-app'], { repo: null, owner: 'my-org' }), null);
  assert.equal(findDisabledRule(rules, { repo: 'other/repo', owner: 'other' }), null);
  assert.equal(findDisabledRule([], { repo: 'my-org/jp-app', owner: 'my-org' }), null);
});

test('normalizeSettings defaults and sanitizes disabledRepos', () => {
  assert.deepEqual(normalizeSettings(undefined).disabledRepos, []);
  const normalized = normalizeSettings({
    disabledRepos: [
      'Owner/Repo',
      'https://github.com/owner/repo/issues/1',
      'My-Org/*',
      'invalid',
      'orgs/nope',
    ],
  });
  assert.deepEqual(normalized.disabledRepos, ['owner/repo', 'my-org/*']);
});
