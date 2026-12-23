import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { publish, type Rest } from '../src/github.ts';

const repo = 'TheWeirdDee/prettier';
const sha = 'a'.repeat(40), commit = 'b'.repeat(40), tree = 'c'.repeat(40);
const input = { sha, requestedAt: new Date().toISOString(), base: 'main', allowedBases: ['main'], key: 'issue:123', title: 'Restore startup time',
  body: 'Evidence', files: { 'src/x.js': 'export default 1;' }, comment: 'Proof passed' };
beforeEach(() => { vi.stubEnv('CATCHPOLE_TARGET_FORK', repo); });
afterEach(() => { vi.unstubAllEnvs(); });

function fake(drop = '', fork = true, tip = sha) {
  const refs: object[] = [], pulls: object[] = [], comments: object[] = [];
  const writes: string[] = [];
  let message: unknown;
  const rest: Rest = async (method, path, data) => {
    const root = `/repos/${repo}`;
    if (!path.startsWith(root)) throw new Error('wrong target');
    const suffix = path.slice(root.length).split('?')[0];
    if (method === 'GET') {
      if (!suffix) return { full_name: repo, owner: { login: 'TheWeirdDee' }, fork };
      if (suffix === '/git/ref/heads/main') return { object: { sha: tip } };
      if (suffix === `/git/commits/${sha}`) return { sha, tree: { sha: 'd'.repeat(40) }, committer: { date: '2024-01-01T00:00:00Z' } };
      if (suffix === `/git/commits/${commit}`) return { sha: commit, message, tree: { sha: tree }, parents: [{ sha }] };
      if (suffix.startsWith('/git/matching-refs/heads/catchpole/')) return refs;
      if (suffix === '/pulls') return pulls;
      if (suffix === '/issues/17/comments') return comments;
      throw new Error('unexpected read');
    }
    writes.push(suffix);
    const payload = data as Record<string, unknown>;
    let response: object;
    if (suffix === '/git/trees') response = { sha: tree };
    else if (suffix === '/git/commits') {
      expect(payload.committer).toMatchObject({name:'TheWeirdDee',date:input.requestedAt});
      message = payload.message;
      response = { sha: commit };
    } else if (suffix === '/git/refs') {
      response = { ref: payload.ref, object: { sha: payload.sha } };
      refs.push(response);
    } else if (suffix === '/pulls') {
      const target = { full_name: repo };
      response = { number: 17, body: payload.body, head: { ref: payload.head, sha: commit, repo: target },
        base: { ref: payload.base, sha, repo: target } };
      pulls.push(response);
    } else if (suffix === '/issues/17/comments') {
      response = payload;
      comments.push(payload);
    } else throw new Error('unexpected write');
    if (drop === suffix) {
      drop = '';
      throw new Error('private diagnostics after remote success');
    }
    return response;
  };
  return { rest, writes, refs, pulls, comments };
}

it.each(['/git/commits', '/git/refs', '/pulls', '/issues/17/comments'])('converges after lost %s response', async drop => {
  const service = fake(drop);
  await expect(publish(input, service.rest)).rejects.toThrow(/^GitHub publication refused or incomplete\.$/);
  const result = await publish(input, service.rest);
  expect(result).toMatchObject({ pr: 17, commit, url: `https://github.com/${repo}/pull/17` });
  expect(result.branch).toMatch(/^catchpole\/[a-f0-9]{24}$/);
  expect(await publish(input, service.rest)).toEqual(result);
  expect(service.refs).toHaveLength(1);
  expect(service.pulls).toHaveLength(1);
  expect(service.comments).toHaveLength(1);
  expect(service.writes.filter(path => path === '/git/commits')).toHaveLength(drop === '/git/commits' ? 2 : 1);
});

it.each(['', 'prettier/prettier', 'TheWeirdDee/Catchpole', 'TheWeirdDee/../prettier', 'TheWeirdDee/x?org=bad'])('refuses target %s before access', async target => {
  vi.stubEnv('CATCHPOLE_TARGET_FORK', target);
  const request = vi.fn();
  await expect(publish(input, request)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it('rejects non-forks, moved bases, unauthorized bases and non-source edits before writing', async () => {
  for (const service of [fake('', false), fake('', true, commit)]) {
    await expect(publish(input, service.rest)).rejects.toThrow();
    expect(service.writes).toEqual([]);
  }
  const request = vi.fn();
  await expect(publish({ ...input, allowedBases: [] }, request)).rejects.toThrow();
  await expect(publish({ ...input, files: { 'src/../run': 'text' } }, request)).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it('never force-updates or trusts an unexpected existing commit', async () => {
  const service = fake();
  await publish(input, service.rest);
  await expect(publish({ ...input, title: 'different' }, service.rest)).rejects.toThrow();
  expect(service.refs).toHaveLength(1);
  expect(service.writes.filter(path => path === '/git/commits')).toHaveLength(1);
});
