import { createHash } from 'node:crypto';

export type Publication = {
  base: string; allowedBases: string[]; sha: string; key: string; requestedAt: string;
  title: string; body: string; files: Record<string, string>; comment?: string;
};
export type Rest = (method: 'GET' | 'POST', path: string, body?: object) => Promise<unknown>;
const owner = 'TheWeirdDee';
const oid = /^[0-9a-f]{40}$/;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('GitHub publication refused.');
}
function object(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}
const github: Rest = async (method, path, body) => {
  const token = process.env.GITHUB_TOKEN;
  check(token);
  const response = await fetch(`https://api.github.com${path}`, {
    method, redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
    body: body && JSON.stringify(body),
  });
  check(response.ok);
  return response.json();
};

// Only read lists from the fixed API origin, never follow server-provided URLs.
async function find(rest: Rest, path: string, matches: (row: Record<string, unknown>) => boolean) {
  for (let page = 1; page <= 100; page++) {
    const rows = await rest('GET', `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    check(Array.isArray(rows));
    const match = rows.map(object).find(matches);
    if (match || rows.length < 100) return match;
  }
  throw new Error('Could not establish absence.');
}

/** Only call after all proof gates pass. Files are complete UTF-8 replacements, not diffs. */
export async function publish(input: Publication, rest: Rest = github) {
  try {
    const { base, sha, key, title, body, comment } = input;
    const repo = process.env.CATCHPOLE_TARGET_FORK;
    check(repo && /^TheWeirdDee\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(repo) &&
      !repo.endsWith('.') && repo.toLowerCase() !== 'theweirddee/catchpole');
    check(Array.isArray(input.allowedBases) && input.allowedBases.includes(base) && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*(?:\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)*$/.test(base)
      && !base.includes('..') && !base.endsWith('.') && !base.startsWith('catchpole/') && oid.test(sha) && key.trim());
    const tree = Object.entries(input.files).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([path, content]) => {
        check(/^src\/(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/.test(path) && typeof content === 'string' && !content.includes('\0'));
        return { path, mode: '100644', type: 'blob', content };
      });
    check(tree.length);
    const root = `/repos/${repo}`;
    const get = async (path: string) => object(await rest('GET', root + path));
    const post = async (path: string, data: object) => object(await rest('POST', root + path, data));
    const target = await get('');
    check(target.full_name === repo && target.fork === true && object(target.owner).login === owner);
    const pinned = async () => check(object((await get(`/git/ref/heads/${base}`)).object).sha === sha);
    await pinned();
    const id = hash(JSON.stringify([repo, base, key]));
    const branch = `catchpole/${id.slice(0, 24)}`;
    const marker = `<!-- catchpole:${id} -->`;
    // Git objects are content-addressed. Pin both identities and timestamps so a retry
    // after a lost response produces the identical tree and commit, even before a ref exists.
    const parent = await get(`/git/commits/${sha}`);
    // Use the durable publication request time, never the historical parent date.
    const date = input.requestedAt;
    check(new Date(date).toISOString() === date && Date.parse(date) <= Date.now());
    const baseTree = object(parent.tree).sha;
    check(parent.sha === sha && typeof date === 'string' && typeof baseTree === 'string' && oid.test(baseTree));
    const identity = { name: owner, email: '125990615+TheWeirdDee@users.noreply.github.com', date };
    const treeSha = (await post('/git/trees', { base_tree: baseTree, tree })).sha;
    check(typeof treeSha === 'string' && oid.test(treeSha) && treeSha !== baseTree);
    const message = `${title}\n\n${marker}`;
    const ref = `refs/heads/${branch}`;
    const refs = await rest('GET', `${root}/git/matching-refs/heads/${branch}`);
    check(Array.isArray(refs));
    const existing = refs.map(object).find(row => row.ref === ref);
    const commit = existing ? object(existing.object).sha : (await post('/git/commits', {
      message, tree: treeSha, parents: [sha], author: identity, committer: identity,
    })).sha;
    check(typeof commit === 'string' && oid.test(commit));
    if (existing) {
      const priorCommit = await get(`/git/commits/${commit}`);
      check(priorCommit.sha === commit && priorCommit.message === message && object(priorCommit.tree).sha === treeSha &&
        Array.isArray(priorCommit.parents) && priorCommit.parents.length === 1 && object(priorCommit.parents[0]).sha === sha);
    }
    await pinned();
    const saved = existing ?? await post('/git/refs', { ref, sha: commit });
    check(saved.ref === ref && object(saved.object).sha === commit);
    const pulls = `${root}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}`;
    const prior = await find(rest, pulls, row => object(row.head).ref === branch);
    const pull = prior ?? await post('/pulls', { head: branch, base, title, body: `${body}\n\n${marker}` });
    const head = object(pull.head), targetBase = object(pull.base);
    check(head.sha === commit && head.ref === branch && object(head.repo).full_name === repo &&
      targetBase.ref === base && targetBase.sha === sha && object(targetBase.repo).full_name === repo &&
      typeof pull.body === 'string' && pull.body.includes(marker));
    const pr = pull.number;
    check(typeof pr === 'number' && Number.isSafeInteger(pr) && pr > 0);
    if (comment) {
      const path = `/issues/${pr}/comments`;
      const found = await find(rest, root + path, row => typeof row.body === 'string' && row.body.includes(marker));
      if (!found) await post(path, { body: `${comment}\n\n${marker}` });
    }
    return { branch, commit, pr, url: `https://github.com/${repo}/pull/${pr}` };
  } catch {
    // Never expose credentials, request bodies or remote diagnostic text to the ledger.
    throw new Error('GitHub publication refused or incomplete.');
  }
}
