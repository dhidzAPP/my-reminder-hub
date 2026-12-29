import { mergeReminderState, validateImportData } from './storage.js';

const GITHUB_API_BASE = 'https://api.github.com';
const API_VERSION = '2022-11-28';

export function encodeBase64Utf8(str) {
  const bytes = new TextEncoder().encode(String(str));
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function decodeBase64Utf8(b64) {
  const cleaned = String(b64 ?? '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function buildHeaders(token, includeJson = false) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': API_VERSION,
  };
  if (token) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

function encodeContentPath(path) {
  return String(path || 'reminders.json')
    .replace(/^\/+/, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');
}

async function parseErrorMessage(response) {
  try {
    const data = await response.json();
    if (data && data.message) {
      return `GitHub API (${response.status}): ${data.message}`;
    }
  } catch {
    // ignore json parse failure
  }
  return `GitHub API error (HTTP ${response.status})`;
}

function validateConfig(config) {
  if (!config?.token?.trim()) throw new Error('GitHub Personal Access Token is required.');
  if (!config?.owner?.trim()) throw new Error('GitHub owner/username is required.');
  if (!config?.repo?.trim()) throw new Error('GitHub repository name is required.');
}

export async function getAuthenticatedUser(token) {
  if (!token?.trim()) throw new Error('GitHub Personal Access Token is required.');
  const response = await fetch(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: buildHeaders(token),
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }
  const json = await response.json();
  return {
    login: json.login,
    avatarUrl: json.avatar_url || '',
    name: json.name || json.login,
  };
}

export async function pullReminders(config) {
  validateConfig(config);
  const owner = encodeURIComponent(config.owner.trim());
  const repo = encodeURIComponent(config.repo.trim());
  const path = encodeContentPath(config.path || 'reminders.json');
  const branch = encodeURIComponent((config.branch || 'main').trim());

  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}?ref=${branch}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });

  if (response.status === 404) {
    return { exists: false, sha: null, data: null };
  }
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const json = await response.json();
  const decoded = decodeBase64Utf8(json.content || '');
  const data = validateImportData(JSON.parse(decoded));

  return {
    exists: true,
    sha: json.sha || null,
    data,
  };
}

async function putContentsRequest(config, state, message, sha) {
  const owner = encodeURIComponent(config.owner.trim());
  const repo = encodeURIComponent(config.repo.trim());
  const path = encodeContentPath(config.path || 'reminders.json');
  const branch = (config.branch || 'main').trim();

  const body = {
    message: message || `Backup reminders (${new Date().toISOString()})`,
    content: encodeBase64Utf8(JSON.stringify(state, null, 2) + '\n'),
    branch,
  };
  if (sha) {
    body.sha = sha;
  }

  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}`;
  return fetch(url, {
    method: 'PUT',
    headers: buildHeaders(config.token, true),
    body: JSON.stringify(body),
    cache: 'no-store',
  });
}

export async function pushReminders(config, localState, message, knownSha = null) {
  validateConfig(config);
  let shaToUse = knownSha || null;
  let payloadState = validateImportData(localState);

  let response = await putContentsRequest(config, payloadState, message, shaToUse);

  if (response.status === 409 || response.status === 422) {
    const remote = await pullReminders(config);
    shaToUse = remote.sha;
    if (remote.exists && remote.data) {
      payloadState = mergeReminderState(payloadState, remote.data);
    }
    response = await putContentsRequest(config, payloadState, message, shaToUse);
  }

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const json = await response.json();
  return {
    sha: json.content?.sha || null,
    commitSha: json.commit?.sha || null,
    mergedState: payloadState,
  };
}

export async function listBackupCommits(config, limit = 15) {
  validateConfig(config);
  const owner = encodeURIComponent(config.owner.trim());
  const repo = encodeURIComponent(config.repo.trim());
  const path = encodeURIComponent((config.path || 'reminders.json').replace(/^\/+/, ''));
  const branch = encodeURIComponent((config.branch || 'main').trim());
  const perPage = Math.max(1, Math.min(50, Number(limit) || 15));

  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/commits?path=${path}&sha=${branch}&per_page=${perPage}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });

  if (response.status === 404 || response.status === 409) {
    return [];
  }
  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const list = await response.json();
  if (!Array.isArray(list)) return [];
  return list.map((item) => ({
    sha: item.sha,
    shortSha: String(item.sha || '').slice(0, 7),
    message: item.commit?.message || 'Backup commit',
    date: item.commit?.author?.date || item.commit?.committer?.date || '',
    author: item.commit?.author?.name || item.author?.login || 'Unknown',
  }));
}

export async function fetchBackupAtCommit(config, commitSha) {
  validateConfig(config);
  if (!commitSha?.trim()) throw new Error('Commit SHA is required.');

  const owner = encodeURIComponent(config.owner.trim());
  const repo = encodeURIComponent(config.repo.trim());
  const path = encodeContentPath(config.path || 'reminders.json');
  const ref = encodeURIComponent(commitSha.trim());

  const url = `${GITHUB_API_BASE}/repos/${owner}/${repo}/contents/${path}?ref=${ref}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: buildHeaders(config.token),
    cache: 'no-store',
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response));
  }

  const json = await response.json();
  const decoded = decodeBase64Utf8(json.content || '');
  return validateImportData(JSON.parse(decoded));
}
