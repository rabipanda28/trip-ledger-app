// Reads Markdown files from a GitHub repo. The token is only ever sent to api.github.com.

const API = 'https://api.github.com';

export function parseRepo(input) {
  const s = String(input).trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .replace(/\.git$|\/+$/g, '');
  const m = s.match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null;
}

async function call(path, token, accept, fetcher) {
  const headers = { Accept: accept };
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetcher(`${API}${path}`, { headers, cache: 'no-store' });
  } catch {
    throw new Error('Could not reach GitHub. Check your connection.');
  }
  if (res.ok) return res;
  if (res.status === 401) throw new Error('GitHub rejected the token. It may be mistyped or expired.');
  if (res.status === 409) throw new Error('That repo is empty. Add your itinerary .md file to it first.');
  if (res.status === 404) {
    throw new Error(token
      ? 'Repo not found, or the token has no access to it.'
      : 'Repo not found. A private repo needs a token.');
  }
  if (res.status === 403 || res.status === 429) throw new Error('GitHub refused the request: check the token’s Contents permission, or try again later.');
  throw new Error(`GitHub returned an error (${res.status}).`);
}

export async function listMarkdown(repo, token, fetcher = fetch) {
  const res = await call(`/repos/${repo}/git/trees/HEAD?recursive=1`, token, 'application/vnd.github+json', fetcher);
  const { tree = [] } = await res.json();
  return tree
    .filter((f) => f.type === 'blob' && /\.(md|markdown)$/i.test(f.path) && f.size <= 1_000_000)
    .map((f) => f.path)
    // A README is rarely the itinerary, so list it last.
    .sort((a, b) => /readme\.\w+$/i.test(a) - /readme\.\w+$/i.test(b) || a.localeCompare(b));
}

export async function readMarkdown(repo, path, token, fetcher = fetch) {
  const safe = path.split('/').map(encodeURIComponent).join('/');
  const res = await call(`/repos/${repo}/contents/${safe}`, token, 'application/vnd.github.raw+json', fetcher);
  return res.text();
}
