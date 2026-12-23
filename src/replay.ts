import { bisect, releases, type Search } from './history.ts';
import { inspect, type FetchIssues } from './inspector.ts';

/** Run with `await replay({repo, good, bad, protocol, step, probe})` where step
 * comes from workflow(runDir, events, log). Provide a trusted local Git root
 * and a dedicated locked Omega run; resume with the same protocol and refs.
 * The probe receives pinned SHAs, never shell commands. It must build and
 * benchmark outside the source checkout and return good/bad/skip. Confirmation
 * is a separate parent-vs-candidate measurement. No code from Git is executed
 * by this driver. Optional Sonar adapter supplies revision-bound issue data.
 * Release containment is a fresh local refs snapshot, not a claim of impact.
 */
export async function replay(input:Search & {sonar?:{analyzed:string; fetchIssues:FetchIssues}}) {
  const search=await bisect(input);
  const release=search.candidates.length ? releases(input.repo,search.candidates) : undefined;
  const attribution=search.status==='confirmed' && input.sonar
    ? await inspect(input.repo,search.culprit,input.sonar.analyzed,input.sonar.fetchIssues)
    : {status:'not checked' as const,matches:[]};
  return {search,release,attribution};
}
