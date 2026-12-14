// BCP 47 codes supported by Chrome's Translator API (Chrome 138+).
// Reference: https://developer.chrome.com/docs/ai/translator-api
const LANGUAGES = [
  ['ar', 'Arabic'], ['bg', 'Bulgarian'], ['bn', 'Bengali'], ['cs', 'Czech'],
  ['da', 'Danish'], ['de', 'German'], ['el', 'Greek'], ['en', 'English'],
  ['es', 'Spanish'], ['fi', 'Finnish'], ['fr', 'French'], ['he', 'Hebrew'],
  ['hi', 'Hindi'], ['hr', 'Croatian'], ['hu', 'Hungarian'], ['id', 'Indonesian'],
  ['it', 'Italian'], ['ja', 'Japanese'], ['kn', 'Kannada'], ['ko', 'Korean'],
  ['lt', 'Lithuanian'], ['mr', 'Marathi'], ['nl', 'Dutch'], ['no', 'Norwegian'],
  ['pl', 'Polish'], ['pt', 'Portuguese'], ['ro', 'Romanian'], ['ru', 'Russian'],
  ['sk', 'Slovak'], ['sl', 'Slovenian'], ['sv', 'Swedish'], ['ta', 'Tamil'],
  ['te', 'Telugu'], ['th', 'Thai'], ['tr', 'Turkish'], ['uk', 'Ukrainian'],
  ['vi', 'Vietnamese'], ['zh', 'Chinese (Simplified)'], ['zh-Hant', 'Chinese (Traditional)'],
];

// normalizeSettings, normalizeRepoPattern, findDisabledRule come from shared.js,
// loaded as a classic script before this file.

const $ = (id) => document.getElementById(id);

const sourceSelect = $('source-language');
const targetSelect = $('target-language');
const toggleButton = $('toggle-translate');
const repoBar = $('repo-bar');
const repoStatusLabel = $('repo-status-label');
const repoNameEl = $('repo-name');
const repoToggle = $('repo-toggle');
const autoCheckbox = $('auto-translate');
const helperCheckbox = $('helper-toggle');
const concurrencyInput = $('concurrency');
const areaCheckboxes = document.querySelectorAll('input[data-page][data-area]');
const disabledReposCount = $('disabled-repos-count');
const disabledReposList = $('disabled-repos-list');
const addRepoForm = $('add-repo-form');
const addRepoInput = $('add-repo-input');
const addRepoError = $('add-repo-error');
const statusEl = $('status');

// Why: popup keeps disabledRepos as the source of truth because content.js
// only reloads settings on `settings-changed` (see content.js).
let disabledRepos = [];
let tabState = null;

function populateSelects(settings) {
  for (const select of [sourceSelect, targetSelect]) {
    select.innerHTML = '';
    for (const [code, name] of LANGUAGES) {
      const option = document.createElement('option');
      option.value = code;
      option.textContent = `${name} (${code})`;
      select.appendChild(option);
    }
  }
  sourceSelect.value = settings.source;
  targetSelect.value = settings.target;
}

function collectSettings() {
  const areas = { issue: {}, pull: {}, readme: {}, projects: {} };
  for (const checkbox of areaCheckboxes) {
    areas[checkbox.dataset.page][checkbox.dataset.area] = checkbox.checked;
  }
  return {
    source: sourceSelect.value,
    target: targetSelect.value,
    auto: autoCheckbox.checked,
    helper: helperCheckbox.checked,
    // Raw on purpose (NaN when emptied): normalizeSettings sanitizes on read.
    concurrency: concurrencyInput.valueAsNumber,
    disabledRepos: [...disabledRepos],
    areas,
  };
}

async function saveSettings() {
  try {
    // shortcut: stored in chrome.storage.sync (8KB per-item limit, ~300 repos);
    // move to chrome.storage.local if users hit quota with large lists.
    await chrome.storage.sync.set(collectSettings());
  } catch (err) {
    const restored = normalizeSettings(await chrome.storage.sync.get(null));
    disabledRepos = restored.disabledRepos;
    renderDisabledRepos();
    renderToggle(tabState);
    setStatus(`Failed to save settings: ${err.message}`);
    return;
  }
  const response = await sendMessageToTab({ type: 'settings-changed' });
  if (response) renderToggle(response);
}

async function sendMessageToTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return null;
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    // Content script not injected (not a GitHub page, or page not loaded yet)
    return null;
  }
}

function setStatus(text) {
  statusEl.hidden = !text;
  statusEl.textContent = text;
}

function saveDisabledRepos(next) {
  disabledRepos = next;
  renderDisabledRepos();
  renderToggle(tabState);
  saveSettings();
}

function renderDisabledRepos() {
  disabledReposCount.textContent = String(disabledRepos.length);
  disabledReposList.textContent = '';
  if (!disabledRepos.length) {
    const empty = document.createElement('li');
    empty.className = 'repo-empty';
    empty.textContent = 'No disabled repositories';
    disabledReposList.appendChild(empty);
    return;
  }
  for (const rule of disabledRepos) {
    const item = document.createElement('li');
    item.className = 'repo-item';

    const label = document.createElement('span');
    label.textContent = rule;
    label.title = rule;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'repo-remove';
    removeBtn.textContent = '×';
    removeBtn.setAttribute('aria-label', `Remove ${rule}`);
    removeBtn.addEventListener('click', () => {
      saveDisabledRepos(disabledRepos.filter((r) => r !== rule));
    });

    item.append(label, removeBtn);
    disabledReposList.appendChild(item);
  }
}

function renderRepoBar(matched) {
  if (!tabState?.repo) {
    repoBar.hidden = true;
    return;
  }
  repoBar.hidden = false;
  repoNameEl.textContent = tabState.repo;
  repoNameEl.title = tabState.repo;

  const enabled = matched === null;
  const byWildcard = !enabled && matched !== tabState.repo;

  repoBar.classList.toggle('is-disabled', !enabled);
  repoToggle.setAttribute('aria-checked', String(enabled));
  repoToggle.disabled = byWildcard;
  repoToggle.title = byWildcard ? `Managed by ${matched} in Disabled repositories` : '';
  if (enabled) {
    repoStatusLabel.textContent = 'Enabled on this repo';
  } else if (byWildcard) {
    repoStatusLabel.textContent = `Disabled by ${matched}`;
  } else {
    repoStatusLabel.textContent = 'Disabled on this repo';
  }
}

function renderToggle(response) {
  tabState = response;
  const matched = findDisabledRule(disabledRepos, response);
  renderRepoBar(matched);

  if (matched) {
    toggleButton.disabled = true;
    toggleButton.textContent = 'Translate';
    setStatus(
      matched === response.repo
        ? `Translation is disabled for ${matched}.`
        : `Translation is disabled by ${matched}.`
    );
    return;
  }

  if (!response || !response.supported) {
    toggleButton.disabled = true;
    toggleButton.textContent = 'Translate';
    setStatus('Open a GitHub issue, pull request, repository page, or Projects issue pane to translate.');
    return;
  }
  toggleButton.disabled = false;
  toggleButton.textContent = response.translated ? 'Show original' : 'Translate';
  setStatus('');
}

toggleButton.addEventListener('click', async () => {
  toggleButton.disabled = true;
  const response = await sendMessageToTab({ type: 'toggle-translate' });
  renderToggle(response);
});

repoToggle.addEventListener('click', () => {
  if (!tabState?.repo) return;
  const matched = findDisabledRule(disabledRepos, tabState);
  if (matched && matched !== tabState.repo) return;

  saveDisabledRepos(
    matched === tabState.repo
      ? disabledRepos.filter((r) => r !== tabState.repo)
      : [tabState.repo, ...disabledRepos]
  );
});

addRepoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const normalized = normalizeRepoPattern(addRepoInput.value);
  if (!normalized) {
    addRepoError.textContent = 'Enter owner/repo or owner/*.';
    addRepoError.hidden = false;
    return;
  }
  addRepoError.hidden = true;
  addRepoInput.value = '';
  if (disabledRepos.includes(normalized)) return;
  saveDisabledRepos([normalized, ...disabledRepos]);
});

addRepoInput.addEventListener('input', () => {
  addRepoError.hidden = true;
});

sourceSelect.addEventListener('change', saveSettings);
targetSelect.addEventListener('change', saveSettings);
autoCheckbox.addEventListener('change', saveSettings);
helperCheckbox.addEventListener('change', saveSettings);
concurrencyInput.addEventListener('change', saveSettings);
for (const checkbox of areaCheckboxes) {
  checkbox.addEventListener('change', saveSettings);
}

(async () => {
  const settings = normalizeSettings(await chrome.storage.sync.get(null));
  populateSelects(settings);
  autoCheckbox.checked = settings.auto;
  helperCheckbox.checked = settings.helper;
  concurrencyInput.value = settings.concurrency;
  disabledRepos = settings.disabledRepos;
  for (const checkbox of areaCheckboxes) {
    checkbox.checked = settings.areas[checkbox.dataset.page][checkbox.dataset.area];
  }

  renderDisabledRepos();
  renderToggle(await sendMessageToTab({ type: 'get-state' }));
})();
