export const SCHEMA_VERSION = 1;

export const CATEGORIES = [
  'Content & Social',
  'Community',
  'Marketing & Ops',
  'AI & Content',
  'TDLC Dev',
  'Trading',
  'Personal',
];

export const DEFAULT_REMINDERS = [
  {
    id: 'rem-01-yt-channel',
    title: 'BOOST my YT CHANNEL',
    category: 'Content & Social',
    kind: 'daily',
    priority: 'high',
    pinned: true,
    order: 1,
  },
  {
    id: 'rem-02-fb-reel',
    title: 'Make consistent REEL in FB',
    category: 'Content & Social',
    kind: 'daily',
    priority: 'high',
    pinned: true,
    order: 2,
  },
  {
    id: 'rem-03-tiktok',
    title: 'upload and check tiktok',
    category: 'Content & Social',
    kind: 'daily',
    priority: 'medium',
    pinned: false,
    order: 3,
  },
  {
    id: 'rem-04-telegram-task',
    title: 'TELEGRAM TASK',
    category: 'Community',
    kind: 'daily',
    priority: 'medium',
    pinned: false,
    order: 4,
  },
  {
    id: 'rem-05-sleeping-email',
    title: 'Sleeping Email',
    category: 'Marketing & Ops',
    kind: 'daily',
    priority: 'medium',
    pinned: false,
    order: 5,
  },
  {
    id: 'rem-06-tdlc-group',
    title: 'enhanced TDLC Group',
    category: 'Community',
    kind: 'project',
    priority: 'high',
    pinned: false,
    order: 6,
  },
  {
    id: 'rem-07-ai-drama-fb',
    title: 'build Ai Drama FB page (google flow)',
    category: 'AI & Content',
    kind: 'project',
    priority: 'high',
    pinned: false,
    order: 7,
  },
  {
    id: 'rem-08-tdlc-trading-hub',
    title: 'Finish the TDLC TRADING HUB APP',
    category: 'TDLC Dev',
    kind: 'project',
    priority: 'urgent',
    pinned: true,
    order: 8,
  },
  {
    id: 'rem-09-tdlc-ai-studio',
    title: 'Finish the TDLC TRADING AI Studio',
    category: 'TDLC Dev',
    kind: 'project',
    priority: 'urgent',
    pinned: true,
    order: 9,
  },
  {
    id: 'rem-10-backtest-scalping',
    title: 'backtest ULTRA FAST SCALPING BIG LOT SIZE',
    category: 'Trading',
    kind: 'project',
    priority: 'urgent',
    pinned: true,
    order: 10,
  },
];

export function createSeededStore() {
  const now = new Date().toISOString();
  return {
    version: SCHEMA_VERSION,
    updatedAt: now,
    reminders: DEFAULT_REMINDERS.map((item) => createReminder({ ...item, createdAt: now, updatedAt: now })),
    deletedIds: {},
  };
}

export const PRIORITIES = ['urgent', 'high', 'medium', 'low'];

export const STORAGE_KEYS = {
  STATE: 'reminder_hub_state_v1',
  GITHUB_CONFIG: 'reminder_hub_github_config_v1',
  THEME: 'reminder_hub_theme_v2',
  NOTIFIED: 'reminder_hub_notified_v1',
};

function getLocalStorage() {
  if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
    return globalThis.localStorage;
  }
  return null;
}

export function generateId() {
  if (typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getTodayKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return getTodayKey(dt);
}

export function createEmptyStore() {
  return {
    version: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    reminders: [],
    deletedIds: {},
  };
}

function normalizeSubtask(subtask, index = 0) {
  if (typeof subtask === 'string') {
    return {
      id: `sub_${Date.now().toString(36)}_${index}_${Math.random().toString(36).slice(2, 6)}`,
      text: subtask.trim(),
      done: false,
    };
  }
  return {
    id: typeof subtask?.id === 'string' && subtask.id.trim() ? subtask.id.trim() : generateId(),
    text: String(subtask?.text ?? '').trim(),
    done: Boolean(subtask?.done),
  };
}

export function createReminder(input = {}) {
  const now = new Date().toISOString();
  const kind = input.kind === 'daily' ? 'daily' : 'project';
  const priority = PRIORITIES.includes(input.priority) ? input.priority : 'medium';
  const category = typeof input.category === 'string' && input.category.trim()
    ? input.category.trim()
    : 'Personal';
  const subtasks = Array.isArray(input.subtasks)
    ? input.subtasks.map(normalizeSubtask).filter((s) => s.text.length > 0)
    : [];
  const completedDates = Array.isArray(input.completedDates)
    ? [...new Set(input.completedDates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort()
    : [];
  const numericProgress = Number.isFinite(Number(input.progress))
    ? Math.max(0, Math.min(100, Math.round(Number(input.progress))))
    : 0;
  const numericOrder = Number.isFinite(Number(input.order)) ? Number(input.order) : Date.now();
  const remindTime = typeof input.remindTime === 'string' && /^\d{2}:\d{2}$/.test(input.remindTime.trim())
    ? input.remindTime.trim()
    : '';

  return {
    id: typeof input.id === 'string' && input.id.trim() ? input.id.trim() : generateId(),
    title: String(input.title ?? '').trim() || 'Untitled reminder',
    category,
    kind,
    priority,
    done: Boolean(input.done),
    completedDates,
    progress: numericProgress,
    remindTime,
    notes: typeof input.notes === 'string' ? input.notes : '',
    subtasks,
    pinned: Boolean(input.pinned),
    order: numericOrder,
    createdAt: typeof input.createdAt === 'string' && !Number.isNaN(Date.parse(input.createdAt))
      ? input.createdAt
      : now,
    updatedAt: typeof input.updatedAt === 'string' && !Number.isNaN(Date.parse(input.updatedAt))
      ? input.updatedAt
      : now,
  };
}

export function isDoneForDisplay(reminder, todayKey = getTodayKey()) {
  if (!reminder) return false;
  if (reminder.kind === 'daily') {
    return Array.isArray(reminder.completedDates) && reminder.completedDates.includes(todayKey);
  }
  return Boolean(reminder.done);
}

export function computeStreak(completedDates = [], todayKey = getTodayKey()) {
  if (!Array.isArray(completedDates) || completedDates.length === 0) return 0;
  const dateSet = new Set(completedDates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)));
  let cursor = dateSet.has(todayKey) ? todayKey : shiftDateKey(todayKey, -1);
  if (!dateSet.has(cursor)) return 0;

  let streak = 0;
  while (dateSet.has(cursor)) {
    streak += 1;
    cursor = shiftDateKey(cursor, -1);
  }
  return streak;
}

export function computeProgress(reminder) {
  if (!reminder) return 0;
  if (Array.isArray(reminder.subtasks) && reminder.subtasks.length > 0) {
    const doneCount = reminder.subtasks.filter((s) => s.done).length;
    return Math.round((doneCount / reminder.subtasks.length) * 100);
  }
  if (reminder.done) return 100;
  const val = Number(reminder.progress);
  return Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : 0;
}

function toTimestamp(iso) {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? 0 : t;
}

export function mergeReminderState(localState, remoteState) {
  const local = validateImportData(localState);
  const remote = validateImportData(remoteState);

  const mergedDeleted = {};
  const allDeletedKeys = new Set([
    ...Object.keys(local.deletedIds || {}),
    ...Object.keys(remote.deletedIds || {}),
  ]);
  for (const id of allDeletedKeys) {
    const lTs = toTimestamp(local.deletedIds?.[id]);
    const rTs = toTimestamp(remote.deletedIds?.[id]);
    if (lTs >= rTs && local.deletedIds?.[id]) {
      mergedDeleted[id] = local.deletedIds[id];
    } else if (remote.deletedIds?.[id]) {
      mergedDeleted[id] = remote.deletedIds[id];
    }
  }

  const localMap = new Map(local.reminders.map((r) => [r.id, r]));
  const remoteMap = new Map(remote.reminders.map((r) => [r.id, r]));
  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

  const mergedReminders = [];
  for (const id of allIds) {
    const lItem = localMap.get(id);
    const rItem = remoteMap.get(id);
    let chosen;

    if (lItem && !rItem) {
      chosen = { ...lItem };
    } else if (!lItem && rItem) {
      chosen = { ...rItem };
    } else {
      const lTs = toTimestamp(lItem.updatedAt);
      const rTs = toTimestamp(rItem.updatedAt);
      chosen = lTs >= rTs ? { ...lItem } : { ...rItem };

      if (chosen.kind === 'daily' || lItem.kind === 'daily' || rItem.kind === 'daily') {
        const unionDates = new Set([
          ...(Array.isArray(lItem.completedDates) ? lItem.completedDates : []),
          ...(Array.isArray(rItem.completedDates) ? rItem.completedDates : []),
        ]);
        chosen.completedDates = [...unionDates].sort();
      }
    }

    const deletedTs = toTimestamp(mergedDeleted[id]);
    const chosenTs = toTimestamp(chosen.updatedAt);
    if (mergedDeleted[id] && deletedTs >= chosenTs) {
      continue;
    }
    if (mergedDeleted[id] && chosenTs > deletedTs) {
      delete mergedDeleted[id];
    }

    mergedReminders.push(chosen);
  }

  mergedReminders.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return toTimestamp(a.createdAt) - toTimestamp(b.createdAt);
  });

  const latestTs = Math.max(
    toTimestamp(local.updatedAt),
    toTimestamp(remote.updatedAt),
    ...mergedReminders.map((r) => toTimestamp(r.updatedAt)),
    ...Object.values(mergedDeleted).map((d) => toTimestamp(d))
  );

  return {
    version: SCHEMA_VERSION,
    updatedAt: latestTs > 0 ? new Date(latestTs).toISOString() : new Date().toISOString(),
    reminders: mergedReminders,
    deletedIds: mergedDeleted,
  };
}

export function validateImportData(raw) {
  if (!raw) return createEmptyStore();
  if (typeof raw === 'string') {
    raw = JSON.parse(raw);
  }

  if (Array.isArray(raw)) {
    return {
      version: SCHEMA_VERSION,
      updatedAt: new Date().toISOString(),
      reminders: raw.map((item, idx) => createReminder({ ...item, order: item?.order ?? idx + 1 })),
      deletedIds: {},
    };
  }

  if (typeof raw !== 'object') {
    throw new Error('Invalid reminder backup format.');
  }

  const list = Array.isArray(raw.reminders) ? raw.reminders : [];
  const deletedIds = {};
  if (raw.deletedIds && typeof raw.deletedIds === 'object' && !Array.isArray(raw.deletedIds)) {
    for (const [key, val] of Object.entries(raw.deletedIds)) {
      if (typeof key === 'string' && typeof val === 'string' && !Number.isNaN(Date.parse(val))) {
        deletedIds[key] = val;
      }
    }
  }

  return {
    version: SCHEMA_VERSION,
    updatedAt: typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : new Date().toISOString(),
    reminders: list.map((item, idx) => createReminder({ ...item, order: item?.order ?? idx + 1 })),
    deletedIds,
  };
}

export function getAllCategories(reminders = []) {
  const set = new Set(CATEGORIES);
  for (const r of reminders) {
    if (r?.category && typeof r.category === 'string' && r.category.trim()) {
      set.add(r.category.trim());
    }
  }
  return [...set];
}

export function loadLocalState() {
  const storage = getLocalStorage();
  if (!storage) return createSeededStore();
  try {
    const raw = storage.getItem(STORAGE_KEYS.STATE);
    if (!raw) {
      const seeded = createSeededStore();
      storage.setItem(STORAGE_KEYS.STATE, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = validateImportData(JSON.parse(raw));
    if (parsed.reminders.length === 0 && Object.keys(parsed.deletedIds || {}).length === 0) {
      const seeded = createSeededStore();
      storage.setItem(STORAGE_KEYS.STATE, JSON.stringify(seeded));
      return seeded;
    }
    return parsed;
  } catch {
    return createSeededStore();
  }
}

export function saveLocalState(state) {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEYS.STATE, JSON.stringify(state));
}

export function loadGitHubConfig() {
  const defaults = {
    token: '',
    owner: '',
    repo: 'my-reminder-hub-data',
    branch: 'main',
    path: 'reminders.json',
    autoSync: true,
    lastSyncAt: '',
    lastCommitSha: '',
    lastSha: '',
    userLogin: '',
  };
  const storage = getLocalStorage();
  if (!storage) return defaults;
  try {
    const raw = storage.getItem(STORAGE_KEYS.GITHUB_CONFIG);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return { ...defaults, ...parsed };
  } catch {
    return defaults;
  }
}

export function saveGitHubConfig(cfg) {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEYS.GITHUB_CONFIG, JSON.stringify(cfg));
}

export function clearGitHubConfig() {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.removeItem(STORAGE_KEYS.GITHUB_CONFIG);
}

export function loadTheme() {
  const storage = getLocalStorage();
  if (!storage) return 'light';
  const theme = storage.getItem(STORAGE_KEYS.THEME);
  return theme === 'dark' ? 'dark' : 'light';
}

export function saveTheme(theme) {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEYS.THEME, theme === 'light' ? 'light' : 'dark');
}

export function loadNotifiedMap() {
  const storage = getLocalStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEYS.NOTIFIED);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function saveNotifiedMap(map) {
  const storage = getLocalStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEYS.NOTIFIED, JSON.stringify(map));
}
