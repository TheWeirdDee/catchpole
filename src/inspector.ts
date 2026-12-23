import { attributionSource } from './history.ts';

/** Normalized, one-based Sonar locations. The adapter must fetch the complete
 * issue set for the requested analysis (not whatever HEAD happens to be) and
 * reject on failure. Function bounds, if supplied, are inclusive at that SHA. */
export interface Issue {
  key:string;
  path:string;
  line:number;
  enclosingFunction?:{start:number; end:number};
}
export type FetchIssues = (revision:string)=>Promise<readonly Issue[]>;

function addedLines(diff:string) {
  const added=new Set<number>();
  for (const match of diff.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start=Number(match[1]), count=Number(match[2]??1);
    for (let i=0;i<count;i++) added.add(start+i);
  }
  return added;
}

/** Trace surviving additions through line shifts and whole-file renames.
 * Match BOTH the original line in the culprit diff and its blame identity;
 * never attribute a later replacement just because it occupies the same line. */
function mapLines(source:ReturnType<typeof attributionSource>, path:string) {
  const mapped:number[]=[];
  const additions=new Map<string,Set<number>>();
  let original=0, current=0;
  for (const line of source.blame(path).split('\n')) {
    const header=/^([a-f0-9]{40,64}) (\d+) (\d+)(?: \d+)?$/.exec(line);
    if (header) {
      original=header[1]===source.commit ? Number(header[2]) : 0;
      current=Number(header[3]);
    } else if (original && line.startsWith('filename ')) {
      const filename=line.slice('filename '.length);
      if (filename.startsWith('"')) throw new Error('Unsupported quoted blame path');
      if (!additions.has(filename)) additions.set(filename,addedLines(source.diff(filename)));
      if (additions.get(filename)!.has(original)) mapped.push(current);
    }
  }
  return mapped;
}

/** Function proximity is weaker evidence, not proof the issue was introduced.
 * No issue content or exception text is returned on incomplete coverage. */
export async function inspect(repo:string, culprit:string, analyzed:string, fetchIssues:FetchIssues) {
  try {
    const source=attributionSource(repo,culprit,analyzed);
    const issues=await fetchIssues(source.revision);
    const files=new Map<string,number[]>();
    const matches=[];
    for (const {key,path,line,enclosingFunction:fn} of issues) {
      if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..') ||
          !Number.isSafeInteger(line) || line<1 || (fn && (!Number.isSafeInteger(fn.start) ||
          !Number.isSafeInteger(fn.end) || fn.start<1 || fn.start>line || fn.end<line))) {
        throw new Error('Invalid issue location');
      }
      if (!files.has(path)) files.set(path,mapLines(source,path));
      const mapped=files.get(path)!;
      const direct=mapped.includes(line);
      const changedLine=direct ? line : fn && mapped.find(n=>n>=fn.start && n<=fn.end);
      if (changedLine) matches.push({key,path,line,changedLine,match:direct?'line':'function'});
    }
    return {status:'checked' as const,revision:source.revision,culprit:source.commit,matches};
  } catch {
    return {status:'not checked' as const,matches:[]};
  }
}
