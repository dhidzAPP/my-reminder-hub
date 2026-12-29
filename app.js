import {
  PRIORITIES,
  createReminder,
  getTodayKey,
  isDoneForDisplay,
  computeStreak,
  computeProgress,
  mergeReminderState,
  validateImportData,
  getAllCategories,
  loadLocalState,
  saveLocalState,
  loadGitHubConfig,
  saveGitHubConfig,
  clearGitHubConfig,
  loadTheme,
  saveTheme,
  loadNotifiedMap,
  saveNotifiedMap,
  generateId,
} from './storage.js';
import {
  getAuthenticatedUser,
  pullReminders,
  pushReminders,
  listBackupCommits,
  fetchBackupAtCommit,
} from './githubSync.js';

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const CATEGORY_COLORS = [
  '#ec4899',
  '#8b5cf6',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#6366f1',
  '#14b8a6',
];

let state = loadLocalState();
let ghConfig = loadGitHubConfig();
let syncState = 'disconnected';
let syncErrorMessage = '';
let autoSyncTimer = null;
let isSyncInFlight = false;

let activeView = 'all'; // 'all' | 'daily' | 'project' | 'pinned' | 'completed' | 'urgent'
let activeCategory = 'ALL';
let searchQuery = '';
let sortMode = 'order';
let layoutMode = 'grid'; // 'grid' | 'list'
let quickAddKind = 'daily';
let quickAddPriority = 'high';
const expandedIds = new Set();
let modalSubtasks = [];

const el = (id) => document.getElementById(id);

function isConfigured() {
  return Boolean(ghConfig.token?.trim() && ghConfig.owner?.trim() && ghConfig.repo?.trim());
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'info') {
  const container = el('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.2s ease';
    setTimeout(() => toast.remove(), 220);
  }, 3200);
}

function formatDateHeading() {
  const now = new Date();
  return now.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRelativeTime(iso) {
  if (!iso) return 'Never';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Never';
  const diffSec = Math.round((Date.now() - dt.getTime()) / 1000);
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return dt.toLocaleString();
}

function applyTheme(theme) {
  const resolved = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', resolved);
  saveTheme(resolved);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'dark' ? '#0b1120' : '#eff3fa');
  }
}

function applyUrlHints() {
  const params = new URLSearchParams(window.location.search);
  const ownerHint = params.get('owner')?.trim();
  const repoHint = params.get('repo')?.trim();
  const branchHint = params.get('branch')?.trim();
  const pathHint = params.get('path')?.trim();

  let changed = false;
  if (ownerHint && !ghConfig.owner) {
    ghConfig.owner = ownerHint;
    changed = true;
  }
  if (repoHint && (!ghConfig.token || !ghConfig.repo)) {
    ghConfig.repo = repoHint;
    changed = true;
  }
  if (branchHint && !ghConfig.token) {
    ghConfig.branch = branchHint;
    changed = true;
  }
  if (pathHint && !ghConfig.token) {
    ghConfig.path = pathHint;
    changed = true;
  }
  if (changed) {
    saveGitHubConfig(ghConfig);
  }
}

function updateSyncStatusUI() {
  const pill = el('sync-status-pill');
  const text = el('sync-status-text');

  pill.classList.remove('status-disconnected', 'status-synced', 'status-syncing', 'status-error');

  if (!isConfigured()) {
    syncState = 'disconnected';
    pill.classList.add('status-disconnected');
    text.textContent = 'Local mode';
  } else if (syncState === 'syncing') {
    pill.classList.add('status-syncing');
    text.textContent = 'Syncing...';
  } else if (syncState === 'error') {
    pill.classList.add('status-error');
    text.textContent = 'Sync error';
  } else {
    syncState = 'synced';
    pill.classList.add('status-synced');
    text.textContent = ghConfig.lastSyncAt
      ? `Synced ${formatRelativeTime(ghConfig.lastSyncAt)}`
      : 'Connected';
  }

  const metaBox = el('gh-sync-meta');
  const errBox = el('gh-error-banner');
  if (isConfigured()) {
    metaBox.hidden = false;
    el('meta-user').textContent = ghConfig.userLogin || ghConfig.owner;
    el('meta-last-sync').textContent = ghConfig.lastSyncAt
      ? `${new Date(ghConfig.lastSyncAt).toLocaleString()}`
      : 'Not synced yet';
    el('meta-last-commit').textContent = ghConfig.lastCommitSha
      ? ghConfig.lastCommitSha.slice(0, 7)
      : '—';
  } else {
    metaBox.hidden = true;
  }

  if (syncErrorMessage) {
    errBox.hidden = false;
    errBox.textContent = syncErrorMessage;
  } else {
    errBox.hidden = true;
    errBox.textContent = '';
  }
}

function persistLocal(scheduleSync = true, reason = 'Update reminders') {
  state.updatedAt = new Date().toISOString();
  saveLocalState(state);
  render();
  if (scheduleSync && isConfigured() && ghConfig.autoSync !== false) {
    scheduleAutoSync(reason);
  }
}

function scheduleAutoSync(reason) {
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(() => {
    autoSyncTimer = null;
    syncMergeAndPush(reason, { silent: true });
  }, 1500);
}

async function syncMergeAndPush(message = 'Sync reminders backup', options = {}) {
  if (!isConfigured()) {
    if (!options.silent) openGitHubModal();
    return;
  }
  if (isSyncInFlight) return;
  isSyncInFlight = true;
  syncState = 'syncing';
  syncErrorMessage = '';
  updateSyncStatusUI();

  try {
    const remote = await pullReminders(ghConfig);
    let merged = state;
    if (remote.exists && remote.data) {
      merged = mergeReminderState(state, remote.data);
    }

    const pushResult = await pushReminders(ghConfig, merged, message, remote.sha);
    state = pushResult.mergedState || merged;
    saveLocalState(state);

    ghConfig.lastSha = pushResult.sha || '';
    ghConfig.lastCommitSha = pushResult.commitSha || '';
    ghConfig.lastSyncAt = new Date().toISOString();
    saveGitHubConfig(ghConfig);

    syncState = 'synced';
    syncErrorMessage = '';
    render();
    if (!options.silent) {
      showToast('Synced and backed up to GitHub.', 'success');
    }
  } catch (err) {
    syncState = 'error';
    syncErrorMessage = err?.message || 'Unable to sync with GitHub.';
    updateSyncStatusUI();
    showToast(syncErrorMessage, 'error');
  } finally {
    isSyncInFlight = false;
    updateSyncStatusUI();
  }
}

async function backgroundPullMerge() {
  if (!isConfigured() || isSyncInFlight) return;
  isSyncInFlight = true;
  syncState = 'syncing';
  updateSyncStatusUI();

  try {
    const remote = await pullReminders(ghConfig);
    if (remote.exists && remote.data) {
      state = mergeReminderState(state, remote.data);
      saveLocalState(state);
      ghConfig.lastSha = remote.sha || '';
      ghConfig.lastSyncAt = new Date().toISOString();
      saveGitHubConfig(ghConfig);
    }
    syncState = 'synced';
    syncErrorMessage = '';
    render();
  } catch (err) {
    syncState = 'error';
    syncErrorMessage = err?.message || 'Background pull failed.';
  } finally {
    isSyncInFlight = false;
    updateSyncStatusUI();
  }
}

function readGitHubFormIntoConfig() {
  ghConfig = {
    ...ghConfig,
    token: el('gh-token').value.trim(),
    owner: el('gh-owner').value.trim(),
    repo: el('gh-repo').value.trim() || 'my-reminder-hub-data',
    branch: el('gh-branch').value.trim() || 'main',
    path: el('gh-path').value.trim() || 'reminders.json',
    autoSync: el('gh-autosync').checked,
  };
  saveGitHubConfig(ghConfig);
}

function populateGitHubForm() {
  el('gh-token').value = ghConfig.token || '';
  el('gh-owner').value = ghConfig.owner || '';
  el('gh-repo').value = ghConfig.repo || 'my-reminder-hub-data';
  el('gh-branch').value = ghConfig.branch || 'main';
  el('gh-path').value = ghConfig.path || 'reminders.json';
  el('gh-autosync').checked = ghConfig.autoSync !== false;
}

async function handleTestAndConnect() {
  syncErrorMessage = '';
  readGitHubFormIntoConfig();

  if (!ghConfig.token) {
    syncErrorMessage = 'Please paste a Fine-Grained Personal Access Token first.';
    updateSyncStatusUI();
    return;
  }

  const btn = el('btn-gh-connect');
  btn.disabled = true;
  btn.textContent = 'Connecting...';
  syncState = 'syncing';
  updateSyncStatusUI();

  try {
    const user = await getAuthenticatedUser(ghConfig.token);
    ghConfig.userLogin = user.login;
    if (!ghConfig.owner) {
      ghConfig.owner = user.login;
      el('gh-owner').value = user.login;
    }
    saveGitHubConfig(ghConfig);

    const remote = await pullReminders(ghConfig);
    if (remote.exists && remote.data) {
      state = mergeReminderState(state, remote.data);
      saveLocalState(state);
      ghConfig.lastSha = remote.sha || '';
      ghConfig.lastSyncAt = new Date().toISOString();
      saveGitHubConfig(ghConfig);
      showToast(`Connected as ${user.login}. Synced ${state.reminders.length} reminders.`, 'success');
    } else if (state.reminders.length > 0) {
      const pushed = await pushReminders(ghConfig, state, 'Initial backup from My Reminder Hub');
      ghConfig.lastSha = pushed.sha || '';
      ghConfig.lastCommitSha = pushed.commitSha || '';
      ghConfig.lastSyncAt = new Date().toISOString();
      saveGitHubConfig(ghConfig);
      showToast(`Connected as ${user.login}. Created ${ghConfig.path} backup.`, 'success');
    } else {
      ghConfig.lastSyncAt = new Date().toISOString();
      saveGitHubConfig(ghConfig);
      showToast(`Connected as ${user.login}. Ready to sync.`, 'success');
    }

    syncState = 'synced';
    render();
    closeModal('modal-github');
  } catch (err) {
    syncState = 'error';
    syncErrorMessage = err?.message || 'Connection failed.';
    showToast(syncErrorMessage, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Test & Connect (Pull Data)';
    updateSyncStatusUI();
  }
}

async function handleForcePull() {
  readGitHubFormIntoConfig();
  if (!isConfigured()) {
    showToast('Connect your GitHub repository first.', 'error');
    return;
  }
  if (!confirm('Overwrite all local reminders with the latest backup from GitHub?')) return;

  syncState = 'syncing';
  syncErrorMessage = '';
  updateSyncStatusUI();
  try {
    const remote = await pullReminders(ghConfig);
    if (!remote.exists || !remote.data) {
      throw new Error(`File "${ghConfig.path}" does not exist on branch "${ghConfig.branch}" yet.`);
    }
    state = remote.data;
    saveLocalState(state);
    ghConfig.lastSha = remote.sha || '';
    ghConfig.lastSyncAt = new Date().toISOString();
    saveGitHubConfig(ghConfig);
    syncState = 'synced';
    render();
    showToast(`Pulled ${state.reminders.length} reminders from GitHub.`, 'success');
  } catch (err) {
    syncState = 'error';
    syncErrorMessage = err?.message || 'Force pull failed.';
    showToast(syncErrorMessage, 'error');
  } finally {
    updateSyncStatusUI();
  }
}

async function handleForcePush() {
  readGitHubFormIntoConfig();
  if (!isConfigured()) {
    showToast('Connect your GitHub repository first.', 'error');
    return;
  }
  if (!confirm('Overwrite the remote GitHub backup file with your current local reminders?')) return;

  syncState = 'syncing';
  syncErrorMessage = '';
  updateSyncStatusUI();
  try {
    const remote = await pullReminders(ghConfig);
    const result = await pushReminders(
      ghConfig,
      state,
      `Force backup from My Reminder Hub (${state.reminders.length} reminders)`,
      remote.sha
    );
    ghConfig.lastSha = result.sha || '';
    ghConfig.lastCommitSha = result.commitSha || '';
    ghConfig.lastSyncAt = new Date().toISOString();
    saveGitHubConfig(ghConfig);
    syncState = 'synced';
    showToast('Force pushed local backup to GitHub.', 'success');
  } catch (err) {
    syncState = 'error';
    syncErrorMessage = err?.message || 'Force push failed.';
    showToast(syncErrorMessage, 'error');
  } finally {
    updateSyncStatusUI();
  }
}

function handleDisconnect() {
  if (!confirm('Disconnect GitHub and remove your Personal Access Token from this browser? Your local reminders will remain safe.')) {
    return;
  }
  const keepOwner = ghConfig.owner;
  const keepRepo = ghConfig.repo;
  clearGitHubConfig();
  ghConfig = loadGitHubConfig();
  ghConfig.owner = keepOwner;
  ghConfig.repo = keepRepo;
  syncErrorMessage = '';
  syncState = 'disconnected';
  populateGitHubForm();
  updateSyncStatusUI();
  showToast('Disconnected from GitHub and cleared token.', 'info');
}

// Backup History Modal
async function openBackupsModal() {
  if (!isConfigured()) {
    showToast('Connect your GitHub backup repo first to view commit history.', 'info');
    openGitHubModal();
    return;
  }
  openModal('modal-backups');
  await loadAndRenderBackups();
}

async function loadAndRenderBackups() {
  const loading = el('backups-loading');
  const errEl = el('backups-error');
  const listEl = el('backups-list');
  loading.hidden = false;
  errEl.hidden = true;
  listEl.innerHTML = '';

  try {
    const commits = await listBackupCommits(ghConfig, 15);
    loading.hidden = true;
    if (commits.length === 0) {
      listEl.innerHTML = '<p class="muted-text">No backup commits found yet for this file.</p>';
      return;
    }

    listEl.innerHTML = commits
      .map(
        (c) => `
      <div class="backup-row">
        <div class="backup-info">
          <div class="backup-msg">${escapeHtml(c.message)}</div>
          <div class="backup-meta">
            <code>${escapeHtml(c.shortSha)}</code> · ${escapeHtml(c.author)} · ${escapeHtml(c.date ? new Date(c.date).toLocaleString() : '')}
          </div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-restore-sha="${escapeHtml(c.sha)}">Restore</button>
      </div>`
      )
      .join('');

    listEl.querySelectorAll('[data-restore-sha]').forEach((btn) => {
      btn.addEventListener('click', () => handleRestoreSnapshot(btn.getAttribute('data-restore-sha')));
    });
  } catch (err) {
    loading.hidden = true;
    errEl.hidden = false;
    errEl.textContent = err?.message || 'Failed to fetch backup history.';
  }
}

async function handleRestoreSnapshot(commitSha) {
  const short = String(commitSha).slice(0, 7);
  if (!confirm(`Restore backup snapshot ${short}? A new backup commit will be saved so you can always undo this.`)) {
    return;
  }
  try {
    const snapshot = await fetchBackupAtCommit(ghConfig, commitSha);
    state = snapshot;
    persistLocal(false);
    await syncMergeAndPush(`Restore backup snapshot ${short}`, { silent: false });
    closeModal('modal-backups');
  } catch (err) {
    showToast(err?.message || 'Failed to restore snapshot.', 'error');
  }
}

// Export / Import JSON
function handleExportJson() {
  const blob = new Blob([JSON.stringify(state, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `reminders-backup-${getTodayKey()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Exported JSON backup.', 'success');
}

function handleImportJson(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = validateImportData(JSON.parse(String(reader.result || '{}')));
      state = mergeReminderState(state, parsed);
      persistLocal(true, `Import ${parsed.reminders.length} reminders`);
      showToast(`Imported and merged ${parsed.reminders.length} reminders.`, 'success');
    } catch (err) {
      showToast(err?.message || 'Invalid JSON backup file.', 'error');
    }
  };
  reader.readAsText(file);
}

// Filtering & Rendering
function setActiveView(view) {
  activeView = view;
  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-view') === view);
  });
  const urgentNav = el('nav-urgent-focus');
  if (urgentNav) urgentNav.classList.toggle('active', view === 'urgent');
  closeMobileSidebar();
  render();
}

function getFilteredReminders() {
  const today = getTodayKey();
  const q = searchQuery.trim().toLowerCase();

  const filtered = state.reminders.filter((r) => {
    const done = isDoneForDisplay(r, today);
    if (activeView === 'daily' && r.kind !== 'daily') return false;
    if (activeView === 'project' && r.kind !== 'project') return false;
    if (activeView === 'pinned' && !r.pinned) return false;
    if (activeView === 'completed' && !done) return false;
    if (activeView === 'urgent' && (r.priority !== 'urgent' || done)) return false;

    if (activeCategory !== 'ALL' && r.category !== activeCategory) return false;

    if (q) {
      const haystack = [
        r.title,
        r.category,
        r.notes,
        ...(Array.isArray(r.subtasks) ? r.subtasks.map((s) => s.text) : []),
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sortMode === 'priority') {
      const pa = PRIORITY_RANK[a.priority] ?? 9;
      const pb = PRIORITY_RANK[b.priority] ?? 9;
      if (pa !== pb) return pa - pb;
    } else if (sortMode === 'updated') {
      return (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
    }
    if (a.order !== b.order) return a.order - b.order;
    return (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
  });

  return filtered;
}

function renderStatsAndCounts() {
  const today = getTodayKey();
  const all = state.reminders;
  const dailies = all.filter((r) => r.kind === 'daily');
  const projects = all.filter((r) => r.kind === 'project');
  const pinned = all.filter((r) => r.pinned);
  const completed = all.filter((r) => isDoneForDisplay(r, today));
  const incompleteCount = all.length - completed.length;

  const dailyDone = dailies.filter((r) => isDoneForDisplay(r, today)).length;
  const dailyPct = dailies.length > 0 ? Math.round((dailyDone / dailies.length) * 100) : 0;

  el('stat-daily-value').textContent = `${dailyDone} / ${dailies.length}`;
  el('stat-daily-bar').style.width = `${dailyPct}%`;

  const avgProj = projects.length > 0
    ? Math.round(projects.reduce((acc, p) => acc + computeProgress(p), 0) / projects.length)
    : 0;
  el('stat-project-value').textContent = `${avgProj}%`;
  el('stat-project-bar').style.width = `${avgProj}%`;

  const urgentOpen = all.filter((r) => r.priority === 'urgent' && !isDoneForDisplay(r, today)).length;
  el('stat-urgent-value').textContent = String(urgentOpen);

  const bestStreak = dailies.reduce((max, r) => Math.max(max, computeStreak(r.completedDates, today)), 0);
  el('stat-streak-value').textContent = `${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}`;

  // Sidebar & topbar counts
  el('nav-count-all').textContent = String(all.length);
  el('nav-count-daily').textContent = String(dailies.length);
  el('nav-count-project').textContent = String(projects.length);
  el('nav-count-pinned').textContent = String(pinned.length);
  el('nav-count-completed').textContent = String(completed.length);
  el('nav-count-urgent').textContent = String(urgentOpen);

  const badge = el('notif-count-badge');
  badge.textContent = String(incompleteCount);
  badge.classList.toggle('is-zero', incompleteCount === 0);
}

function renderCategoryControls() {
  const categories = getAllCategories(state.reminders);
  const chipsContainer = el('category-chips');
  const sidebarCats = el('sidebar-categories');
  const datalist = el('category-datalist');
  const qaSelect = el('qa-category-select');

  datalist.innerHTML = categories.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');

  const prevQaVal = qaSelect.value || categories[0] || 'Personal';
  qaSelect.innerHTML = categories
    .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
    .join('');
  qaSelect.value = categories.includes(prevQaVal) ? prevQaVal : categories[0] || 'Personal';

  if (activeCategory !== 'ALL' && !categories.includes(activeCategory)) {
    activeCategory = 'ALL';
  }

  const chipItems = ['ALL', ...categories];
  chipsContainer.innerHTML = chipItems
    .map((cat) => {
      const label = cat === 'ALL' ? 'All Categories' : cat;
      const active = activeCategory === cat ? 'active' : '';
      return `<button type="button" class="chip ${active}" data-category="${escapeHtml(cat)}">${escapeHtml(label)}</button>`;
    })
    .join('');

  chipsContainer.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCategory = btn.getAttribute('data-category') || 'ALL';
      render();
    });
  });

  sidebarCats.innerHTML = chipItems
    .map((cat, idx) => {
      const label = cat === 'ALL' ? 'All Categories' : cat;
      const count = cat === 'ALL'
        ? state.reminders.length
        : state.reminders.filter((r) => r.category === cat).length;
      const color = cat === 'ALL' ? '#0073ea' : CATEGORY_COLORS[(idx - 1) % CATEGORY_COLORS.length];
      const active = activeCategory === cat ? 'active' : '';
      return `
        <button type="button" class="sidebar-cat-btn ${active}" data-sidebar-cat="${escapeHtml(cat)}">
          <span class="cat-bullet" style="background:${color}"></span>
          <span>${escapeHtml(label)}</span>
          <span class="nav-count">${count}</span>
        </button>`;
    })
    .join('');

  sidebarCats.querySelectorAll('.sidebar-cat-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeCategory = btn.getAttribute('data-sidebar-cat') || 'ALL';
      closeMobileSidebar();
      render();
    });
  });
}

function updateBoardHeading(count) {
  const titles = {
    all: 'Your tasks tailored for today',
    daily: 'Daily routine & consistency',
    project: 'Active projects & milestones',
    pinned: 'Pinned top focus',
    completed: 'Completed tasks',
    urgent: 'Urgent focus right now',
  };
  const base = titles[activeView] || titles.all;
  el('board-heading').textContent = activeCategory !== 'ALL' ? `${base} · ${activeCategory}` : base;
  el('board-count-pill').textContent = `${count} ${count === 1 ? 'task' : 'tasks'}`;
}

function renderReminders() {
  const listEl = el('reminders-list');
  const emptyEl = el('empty-state');
  const today = getTodayKey();
  const items = getFilteredReminders();

  listEl.classList.toggle('is-list', layoutMode === 'list');
  updateBoardHeading(items.length);

  if (items.length === 0) {
    listEl.innerHTML = '';
    emptyEl.hidden = false;
    return;
  }

  emptyEl.hidden = true;

  listEl.innerHTML = items
    .map((r) => {
      const done = isDoneForDisplay(r, today);
      const streak = r.kind === 'daily' ? computeStreak(r.completedDates, today) : 0;
      const prog = computeProgress(r);
      const isExpanded = expandedIds.has(r.id);

      const kindBadge =
        r.kind === 'daily'
          ? `<span class="badge badge-daily">Daily${streak > 0 ? ` · 🔥 ${streak}d` : ''}</span>`
          : `<span class="badge badge-project">Project · ${prog}%</span>`;

      const timeBadge = r.remindTime
        ? `<span class="badge badge-time">⏰ ${escapeHtml(r.remindTime)}</span>`
        : '';

      const subtasksHtml =
        Array.isArray(r.subtasks) && r.subtasks.length > 0
          ? `<div class="subtasks-list">
              ${r.subtasks
                .map(
                  (s) => `
                <div class="subtask-item ${s.done ? 'done' : ''}">
                  <label>
                    <input type="checkbox" ${s.done ? 'checked' : ''} data-toggle-subtask="${escapeHtml(s.id)}" data-rem-id="${escapeHtml(r.id)}" />
                    <span>${escapeHtml(s.text)}</span>
                  </label>
                  <button type="button" class="icon-btn danger" title="Remove subtask" data-del-subtask="${escapeHtml(s.id)}" data-rem-id="${escapeHtml(r.id)}">&times;</button>
                </div>`
                )
                .join('')}
            </div>`
          : '';

      const sliderHtml =
        r.kind === 'project' && (!r.subtasks || r.subtasks.length === 0)
          ? `<div>
              <p class="detail-section-title">Progress (${prog}%)</p>
              <div class="progress-slider-row">
                <input type="range" min="0" max="100" step="5" value="${prog}" data-progress-slider="${escapeHtml(r.id)}" />
                <span class="badge badge-project">${prog}%</span>
              </div>
            </div>`
          : '';

      const detailsHtml = isExpanded
        ? `<div class="reminder-details">
            ${r.notes ? `<div><p class="detail-section-title">Notes</p><p class="detail-notes">${escapeHtml(r.notes)}</p></div>` : ''}
            ${sliderHtml}
            <div>
              <p class="detail-section-title">Subtasks (${(r.subtasks || []).filter((s) => s.done).length}/${(r.subtasks || []).length})</p>
              ${subtasksHtml}
              <div class="detail-add-subtask" style="margin-top: 8px;">
                <input type="text" placeholder="Add a subtask..." data-new-subtask-input="${escapeHtml(r.id)}" />
                <button type="button" class="btn btn-ghost btn-sm" data-add-subtask="${escapeHtml(r.id)}">Add</button>
              </div>
            </div>
            <div class="detail-toolbar">
              <button type="button" class="btn btn-ghost btn-sm" data-move-up="${escapeHtml(r.id)}">↑ Up</button>
              <button type="button" class="btn btn-ghost btn-sm" data-move-down="${escapeHtml(r.id)}">↓ Down</button>
              <button type="button" class="btn btn-ghost btn-sm" data-edit="${escapeHtml(r.id)}">Edit</button>
              <button type="button" class="btn btn-danger-ghost btn-sm" data-delete="${escapeHtml(r.id)}">Delete</button>
            </div>
          </div>`
        : '';

      const miniProgressHtml =
        r.kind === 'project' || (r.subtasks && r.subtasks.length > 0)
          ? `<div class="mini-progress" title="${prog}% complete"><div class="mini-progress-fill" style="width:${prog}%"></div></div>`
          : '';

      return `
      <article class="reminder-card ${done ? 'is-done' : ''}" data-card-id="${escapeHtml(r.id)}">
        <div class="reminder-main">
          <button type="button" class="reminder-check ${done ? 'checked' : ''}" data-toggle-done="${escapeHtml(r.id)}" aria-label="${done ? 'Mark incomplete' : 'Mark complete'}">
            ${done ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>' : ''}
          </button>

          <div class="reminder-content" data-toggle-expand="${escapeHtml(r.id)}">
            <div class="reminder-title-row">
              ${r.pinned ? '<span class="pin-indicator" title="Pinned">★</span>' : ''}
              <span class="reminder-title">${escapeHtml(r.title)}</span>
            </div>
            <div class="badges-row">
              <span class="badge badge-category">${escapeHtml(r.category)}</span>
              <span class="badge badge-${escapeHtml(r.priority)}">${escapeHtml(r.priority)}</span>
              ${kindBadge}
              ${timeBadge}
              ${r.subtasks?.length ? `<span class="badge badge-low">${r.subtasks.filter((s) => s.done).length}/${r.subtasks.length} steps</span>` : ''}
            </div>
            ${miniProgressHtml}
          </div>

          <div class="reminder-actions">
            <button type="button" class="icon-btn ${r.pinned ? 'pinned' : ''}" data-toggle-pin="${escapeHtml(r.id)}" title="${r.pinned ? 'Unpin' : 'Pin to top'}" aria-label="Toggle pin">
              ${r.pinned ? '★' : '☆'}
            </button>
            <button type="button" class="icon-btn" data-edit="${escapeHtml(r.id)}" title="Edit reminder" aria-label="Edit reminder">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <button type="button" class="icon-btn danger" data-delete="${escapeHtml(r.id)}" title="Delete reminder" aria-label="Delete reminder">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            </button>
          </div>
        </div>
        ${detailsHtml}
      </article>`;
    })
    .join('');

  bindCardEvents(listEl);
}

function bindCardEvents(container) {
  container.querySelectorAll('[data-toggle-done]').forEach((btn) => {
    btn.addEventListener('click', () => toggleReminderDone(btn.getAttribute('data-toggle-done')));
  });
  container.querySelectorAll('[data-toggle-expand]').forEach((area) => {
    area.addEventListener('click', () => {
      const id = area.getAttribute('data-toggle-expand');
      if (expandedIds.has(id)) expandedIds.delete(id);
      else expandedIds.add(id);
      renderReminders();
    });
  });
  container.querySelectorAll('[data-toggle-pin]').forEach((btn) => {
    btn.addEventListener('click', () => toggleReminderPin(btn.getAttribute('data-toggle-pin')));
  });
  container.querySelectorAll('[data-edit]').forEach((btn) => {
    btn.addEventListener('click', () => openReminderModal(btn.getAttribute('data-edit')));
  });
  container.querySelectorAll('[data-delete]').forEach((btn) => {
    btn.addEventListener('click', () => deleteReminder(btn.getAttribute('data-delete')));
  });
  container.querySelectorAll('[data-move-up]').forEach((btn) => {
    btn.addEventListener('click', () => moveReminder(btn.getAttribute('data-move-up'), -1));
  });
  container.querySelectorAll('[data-move-down]').forEach((btn) => {
    btn.addEventListener('click', () => moveReminder(btn.getAttribute('data-move-down'), 1));
  });
  container.querySelectorAll('[data-progress-slider]').forEach((slider) => {
    slider.addEventListener('change', () => {
      const id = slider.getAttribute('data-progress-slider');
      const r = state.reminders.find((item) => item.id === id);
      if (!r) return;
      const val = Math.max(0, Math.min(100, Number(slider.value)));
      r.progress = val;
      r.done = val === 100;
      r.updatedAt = new Date().toISOString();
      persistLocal(true, `Update progress: ${r.title}`);
    });
  });
  container.querySelectorAll('[data-toggle-subtask]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const remId = cb.getAttribute('data-rem-id');
      const subId = cb.getAttribute('data-toggle-subtask');
      const r = state.reminders.find((item) => item.id === remId);
      if (!r) return;
      const sub = r.subtasks.find((s) => s.id === subId);
      if (!sub) return;
      sub.done = cb.checked;
      if (r.kind === 'project') {
        r.progress = computeProgress(r);
        r.done = r.subtasks.length > 0 && r.subtasks.every((s) => s.done);
      }
      r.updatedAt = new Date().toISOString();
      persistLocal(true, `Update subtask: ${r.title}`);
    });
  });
  container.querySelectorAll('[data-del-subtask]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const remId = btn.getAttribute('data-rem-id');
      const subId = btn.getAttribute('data-del-subtask');
      const r = state.reminders.find((item) => item.id === remId);
      if (!r) return;
      r.subtasks = r.subtasks.filter((s) => s.id !== subId);
      if (r.kind === 'project') r.progress = computeProgress(r);
      r.updatedAt = new Date().toISOString();
      persistLocal(true, `Remove subtask: ${r.title}`);
    });
  });
  container.querySelectorAll('[data-add-subtask]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const remId = btn.getAttribute('data-add-subtask');
      const input = container.querySelector(`[data-new-subtask-input="${CSS.escape(remId)}"]`);
      const text = input?.value?.trim();
      if (!text) return;
      const r = state.reminders.find((item) => item.id === remId);
      if (!r) return;
      r.subtasks = Array.isArray(r.subtasks) ? r.subtasks : [];
      r.subtasks.push({ id: generateId(), text, done: false });
      if (r.kind === 'project') {
        r.progress = computeProgress(r);
        r.done = false;
      }
      r.updatedAt = new Date().toISOString();
      persistLocal(true, `Add subtask: ${r.title}`);
    });
  });
  container.querySelectorAll('[data-new-subtask-input]').forEach((input) => {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const remId = input.getAttribute('data-new-subtask-input');
        const btn = container.querySelector(`[data-add-subtask="${CSS.escape(remId)}"]`);
        btn?.click();
      }
    });
  });
}

function render() {
  el('live-date').textContent = formatDateHeading();
  updateSyncStatusUI();
  renderStatsAndCounts();
  renderCategoryControls();
  renderReminders();
  updateNotificationButtonUI();
}

// Actions
function toggleReminderDone(id) {
  const r = state.reminders.find((item) => item.id === id);
  if (!r) return;
  const today = getTodayKey();
  if (r.kind === 'daily') {
    r.completedDates = Array.isArray(r.completedDates) ? r.completedDates : [];
    if (r.completedDates.includes(today)) {
      r.completedDates = r.completedDates.filter((d) => d !== today);
    } else {
      r.completedDates = [...r.completedDates, today].sort();
    }
  } else {
    r.done = !r.done;
    r.progress = r.done ? 100 : Math.min(r.progress || 0, 95);
  }
  r.updatedAt = new Date().toISOString();
  persistLocal(true, `Toggle: ${r.title}`);
}

function toggleReminderPin(id) {
  const r = state.reminders.find((item) => item.id === id);
  if (!r) return;
  r.pinned = !r.pinned;
  r.updatedAt = new Date().toISOString();
  persistLocal(true, `${r.pinned ? 'Pin' : 'Unpin'}: ${r.title}`);
}

function deleteReminder(id) {
  const r = state.reminders.find((item) => item.id === id);
  if (!r) return;
  if (!confirm(`Delete "${r.title}"?`)) return;
  state.reminders = state.reminders.filter((item) => item.id !== id);
  state.deletedIds = state.deletedIds || {};
  state.deletedIds[id] = new Date().toISOString();
  expandedIds.delete(id);
  persistLocal(true, `Delete: ${r.title}`);
  showToast('Task deleted.', 'info');
}

function moveReminder(id, direction) {
  const sorted = [...state.reminders].sort((a, b) => a.order - b.order);
  const idx = sorted.findIndex((item) => item.id === id);
  const targetIdx = idx + direction;
  if (idx < 0 || targetIdx < 0 || targetIdx >= sorted.length) return;
  const [moved] = sorted.splice(idx, 1);
  sorted.splice(targetIdx, 0, moved);
  const nowIso = new Date().toISOString();
  sorted.forEach((item, i) => {
    item.order = i + 1;
    item.updatedAt = nowIso;
  });
  state.reminders = sorted;
  persistLocal(true, 'Reorder reminders');
}

// Hero Quick-Add
function updateQuickAddPills() {
  const kindBtn = el('qa-kind-btn');
  const kindDot = kindBtn.querySelector('.qa-dot');
  kindBtn.setAttribute('data-kind', quickAddKind);
  el('qa-kind-label').textContent = quickAddKind === 'daily' ? 'Daily' : 'Project';
  kindDot.className = `qa-dot ${quickAddKind === 'daily' ? 'qa-dot-emerald' : 'qa-dot-indigo'}`;

  const prioBtn = el('qa-priority-btn');
  const prioDot = prioBtn.querySelector('.qa-dot');
  prioBtn.setAttribute('data-priority', quickAddPriority);
  el('qa-priority-label').textContent = quickAddPriority.charAt(0).toUpperCase() + quickAddPriority.slice(1);
  const dotMap = {
    urgent: 'qa-dot-rose',
    high: 'qa-dot-amber',
    medium: 'qa-dot-sky',
    low: 'qa-dot-slate',
  };
  prioDot.className = `qa-dot ${dotMap[quickAddPriority] || 'qa-dot-sky'}`;
}

function handleQuickAddSubmit(event) {
  event.preventDefault();
  const input = el('quick-add-input');
  const title = input.value.trim();
  if (!title) return;

  const maxOrder = state.reminders.reduce((m, r) => Math.max(m, r.order || 0), 0);
  const created = createReminder({
    title,
    kind: quickAddKind,
    priority: quickAddPriority,
    category: el('qa-category-select').value || 'Personal',
    order: maxOrder + 1,
  });

  state.reminders.push(created);
  input.value = '';
  persistLocal(true, `Add: ${created.title}`);
  showToast(`Added "${created.title}"`, 'success');
}

// Sidebar mobile helpers
function closeMobileSidebar() {
  el('sidebar').classList.remove('mobile-open');
  el('sidebar-backdrop').hidden = true;
}

function toggleSidebar() {
  const sidebar = el('sidebar');
  if (window.innerWidth <= 820) {
    const opening = !sidebar.classList.contains('mobile-open');
    sidebar.classList.toggle('mobile-open', opening);
    el('sidebar-backdrop').hidden = !opening;
  } else {
    sidebar.classList.toggle('collapsed');
  }
}

// Modals
function openModal(id) { el(id).hidden = false; }
function closeModal(id) { el(id).hidden = true; }

function openGitHubModal() {
  populateGitHubForm();
  updateSyncStatusUI();
  openModal('modal-github');
}

function renderModalSubtasks() {
  const container = el('modal-subtasks-list');
  container.innerHTML = modalSubtasks
    .map(
      (s, i) => `
    <div class="subtask-editor-row">
      <span>${escapeHtml(s.text)}</span>
      <button type="button" class="icon-btn danger" data-remove-modal-sub="${i}" aria-label="Remove subtask">&times;</button>
    </div>`
    )
    .join('');

  container.querySelectorAll('[data-remove-modal-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-remove-modal-sub'));
      modalSubtasks.splice(idx, 1);
      renderModalSubtasks();
    });
  });
}

function openReminderModal(editId = null, defaultKind = null) {
  const existing = editId ? state.reminders.find((r) => r.id === editId) : null;
  el('modal-reminder-title').textContent = existing ? 'Edit Task' : 'New Task';
  el('rem-id').value = existing?.id || '';
  el('rem-title').value = existing?.title || '';
  el('rem-kind').value = existing?.kind || defaultKind || 'daily';
  el('rem-priority').value = PRIORITIES.includes(existing?.priority) ? existing.priority : 'medium';
  el('rem-category').value = existing?.category || (activeCategory !== 'ALL' ? activeCategory : 'Personal');
  el('rem-time').value = existing?.remindTime || '';
  el('rem-notes').value = existing?.notes || '';
  el('rem-pinned').checked = Boolean(existing?.pinned);
  el('modal-subtask-input').value = '';
  modalSubtasks = Array.isArray(existing?.subtasks)
    ? existing.subtasks.map((s) => ({ ...s }))
    : [];
  renderModalSubtasks();
  openModal('modal-reminder');
  setTimeout(() => el('rem-title').focus(), 40);
}

function handleReminderSubmit(event) {
  event.preventDefault();
  const editId = el('rem-id').value.trim();
  const title = el('rem-title').value.trim();
  if (!title) return;

  const pendingSub = el('modal-subtask-input').value.trim();
  if (pendingSub) {
    modalSubtasks.push({ id: generateId(), text: pendingSub, done: false });
  }

  const payload = {
    title,
    kind: el('rem-kind').value,
    priority: el('rem-priority').value,
    category: el('rem-category').value.trim() || 'Personal',
    remindTime: el('rem-time').value.trim(),
    notes: el('rem-notes').value,
    pinned: el('rem-pinned').checked,
    subtasks: modalSubtasks,
  };

  if (editId) {
    const idx = state.reminders.findIndex((r) => r.id === editId);
    if (idx >= 0) {
      const updated = createReminder({
        ...state.reminders[idx],
        ...payload,
        updatedAt: new Date().toISOString(),
      });
      if (updated.kind === 'project' && updated.subtasks.length > 0) {
        updated.progress = computeProgress(updated);
      }
      state.reminders[idx] = updated;
      persistLocal(true, `Update: ${updated.title}`);
      showToast('Task updated.', 'success');
    }
  } else {
    const maxOrder = state.reminders.reduce((m, r) => Math.max(m, r.order || 0), 0);
    const created = createReminder({ ...payload, order: maxOrder + 1 });
    state.reminders.push(created);
    persistLocal(true, `Add: ${created.title}`);
    showToast('Task added.', 'success');
  }

  closeModal('modal-reminder');
}

// Browser Notifications
function updateNotificationButtonUI() {
  const btn = el('btn-notifications');
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') {
    btn.classList.add('btn-notif-active');
    btn.title = 'Reminder notifications enabled';
  } else {
    btn.classList.remove('btn-notif-active');
    btn.title = 'Enable browser reminder notifications';
  }
}

async function handleEnableNotifications() {
  if (!('Notification' in window)) {
    showToast('This browser does not support notifications.', 'error');
    return;
  }
  if (Notification.permission === 'granted') {
    showToast('Browser notifications are already enabled.', 'info');
    return;
  }
  const permission = await Notification.requestPermission();
  updateNotificationButtonUI();
  if (permission === 'granted') {
    showToast('Reminder notifications enabled!', 'success');
  } else {
    showToast('Notifications blocked by browser settings.', 'error');
  }
}

function checkScheduledNotifications() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const now = new Date();
  const today = getTodayKey(now);
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const notified = loadNotifiedMap();
  let changed = false;

  for (const r of state.reminders) {
    if (!r.remindTime || r.remindTime !== hhmm) continue;
    if (isDoneForDisplay(r, today)) continue;
    const key = `${r.id}:${today}`;
    if (notified[key]) continue;

    new Notification('My Reminder Hub', {
      body: `${r.title} (${r.category})`,
      icon: './icon.svg',
      tag: key,
    });
    notified[key] = true;
    changed = true;
  }

  if (changed) saveNotifiedMap(notified);
}

// Service Worker
function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.protocol !== 'http:') return;
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

// Wire Events
function initEvents() {
  el('btn-sidebar-toggle').addEventListener('click', toggleSidebar);
  el('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

  el('btn-new-reminder').addEventListener('click', () => openReminderModal());
  el('btn-sidebar-add').addEventListener('click', () => openReminderModal());
  el('btn-empty-add').addEventListener('click', () => openReminderModal());
  el('btn-empty-reset').addEventListener('click', () => {
    activeView = 'all';
    activeCategory = 'ALL';
    searchQuery = '';
    el('search-input').value = '';
    setActiveView('all');
  });

  el('sync-status-pill').addEventListener('click', openGitHubModal);
  el('nav-github-sync').addEventListener('click', () => { closeMobileSidebar(); openGitHubModal(); });
  el('btn-sync-now').addEventListener('click', () => syncMergeAndPush('Manual sync backup'));
  el('btn-backups').addEventListener('click', openBackupsModal);
  el('nav-backup-history').addEventListener('click', () => { closeMobileSidebar(); openBackupsModal(); });
  el('nav-urgent-focus').addEventListener('click', () => setActiveView('urgent'));
  el('btn-refresh-backups').addEventListener('click', loadAndRenderBackups);
  el('btn-notifications').addEventListener('click', handleEnableNotifications);

  el('btn-theme').addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'light' ? 'dark' : 'light');
  });

  // Hero Quick-Add
  el('quick-add-form').addEventListener('submit', handleQuickAddSubmit);
  el('qa-kind-btn').addEventListener('click', () => {
    quickAddKind = quickAddKind === 'daily' ? 'project' : 'daily';
    updateQuickAddPills();
  });
  el('qa-priority-btn').addEventListener('click', () => {
    const order = ['urgent', 'high', 'medium', 'low'];
    quickAddPriority = order[(order.indexOf(quickAddPriority) + 1) % order.length];
    updateQuickAddPills();
  });

  // Pastel Circular Quick Actions
  el('qa-act-daily').addEventListener('click', () => openReminderModal(null, 'daily'));
  el('qa-act-project').addEventListener('click', () => openReminderModal(null, 'project'));
  el('qa-act-urgent').addEventListener('click', () => setActiveView('urgent'));
  el('qa-act-routine').addEventListener('click', () => setActiveView('daily'));
  el('qa-act-pinned').addEventListener('click', () => setActiveView('pinned'));
  el('qa-act-sync').addEventListener('click', openGitHubModal);
  el('qa-act-backups').addEventListener('click', openBackupsModal);
  el('qa-act-export').addEventListener('click', handleExportJson);

  // Sidebar view navigation
  document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveView(btn.getAttribute('data-view') || 'all'));
  });

  // Layout toggle
  el('btn-layout-grid').addEventListener('click', () => {
    layoutMode = 'grid';
    el('btn-layout-grid').classList.add('active');
    el('btn-layout-list').classList.remove('active');
    renderReminders();
  });
  el('btn-layout-list').addEventListener('click', () => {
    layoutMode = 'list';
    el('btn-layout-list').classList.add('active');
    el('btn-layout-grid').classList.remove('active');
    renderReminders();
  });

  // Search & Sort
  el('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value || '';
    renderReminders();
  });
  el('sort-select').addEventListener('change', (e) => {
    sortMode = e.target.value || 'order';
    renderReminders();
  });

  // Reminder Modal
  el('form-reminder').addEventListener('submit', handleReminderSubmit);
  el('btn-modal-add-subtask').addEventListener('click', () => {
    const input = el('modal-subtask-input');
    const text = input.value.trim();
    if (!text) return;
    modalSubtasks.push({ id: generateId(), text, done: false });
    input.value = '';
    renderModalSubtasks();
    input.focus();
  });
  el('modal-subtask-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      el('btn-modal-add-subtask').click();
    }
  });

  // GitHub Modal
  el('btn-toggle-token').addEventListener('click', () => {
    const input = el('gh-token');
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    el('btn-toggle-token').textContent = isPassword ? 'Hide' : 'Show';
  });

  el('btn-gh-connect').addEventListener('click', handleTestAndConnect);
  el('btn-gh-sync').addEventListener('click', () => {
    readGitHubFormIntoConfig();
    syncMergeAndPush('Manual sync backup');
  });
  el('btn-gh-force-pull').addEventListener('click', handleForcePull);
  el('btn-gh-force-push').addEventListener('click', handleForcePush);
  el('btn-gh-disconnect').addEventListener('click', handleDisconnect);
  el('btn-export-json').addEventListener('click', handleExportJson);
  el('input-import-json').addEventListener('change', handleImportJson);

  el('gh-autosync').addEventListener('change', () => {
    ghConfig.autoSync = el('gh-autosync').checked;
    saveGitHubConfig(ghConfig);
  });

  // Modal close buttons & backdrop clicks
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
  });
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.hidden = true;
    });
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModal('modal-reminder');
      closeModal('modal-github');
      closeModal('modal-backups');
      closeMobileSidebar();
      return;
    }
    const tag = document.activeElement?.tagName?.toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.key.toLowerCase() === 'n' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      openReminderModal();
    }
  });

  window.addEventListener('focus', () => {
    if (isConfigured()) backgroundPullMerge();
  });
  window.addEventListener('online', () => {
    if (isConfigured()) backgroundPullMerge();
  });
}

function init() {
  applyTheme(loadTheme());
  applyUrlHints();
  updateQuickAddPills();
  initEvents();
  render();
  registerServiceWorker();

  if (isConfigured()) {
    backgroundPullMerge();
  }

  setInterval(checkScheduledNotifications, 30000);
  setInterval(() => updateSyncStatusUI(), 60000);
}

init();
