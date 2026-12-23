# Catchpole

Catchpole compares a formatter with its parent revision, records the evidence behind each slowdown and asks Tirion for a local repair when a regression clears the noise threshold.

[SonarQube Cloud](https://sonarcloud.io/dashboard?id=TheWeirdDee_catchpole&branch=main) · [Night report](runs/prettier-20261223/report.md) · [Run log](runs/prettier-20261223/run.log.jsonl)

> **Limitation: the run does not show six hours before the deadline.** The unattended run started at 14:10:09 UTC on 23 December 2026 and submissions closed at 18:29 UTC, so at most 4 h 19 min could fall inside the event. The timestamps are real and nothing was backdated, padded or combined from other runs.

The published run files are a snapshot. Local paths are redacted and the hash chain is recomputed over the redacted lines; `night.json` records the original tail hash and every redacted line number. No film is attached yet.

## Pull the plug

Use Node 24.13.1 (minimum Node 22.18) and npm. In a new checkout:

```sh
npm ci && npm run plug
```

Installation needs registry access or a populated npm cache. The drill itself needs no keys or network. It times a CPU fixture with planted extra sorting, kills the worker during the fifth activity and starts a new process. The keeper checks the actual execution counts. The first local drill recorded 23.1 seconds from the first event to the last, excluding initial startup. Four completed measurements were reused, one interrupted measurement restarted and no completed measurement repeated. Tirion and SonarQube are stand-ins **only in the drill**. This is not evidence of a real Prettier regression.

## Evidence map

| Question | Evidence |
| --- | --- |
| Did Tirion and SonarQube check the work? | [Repair adapter](src/repair.ts), [revision-bound gate lookup](src/sonar.ts), [CI](.github/workflows/gate-zero.yml) |
| Does Omega recover without repeating finished work? | [Activity journals](src/workflow.ts), [keeper](src/keeper.ts), `npm run plug` |
| How is a fix checked? | [Local proof](src/prover.ts); no automatic publication or merge |
| What was measured? | [Historical issue](https://github.com/prettier/prettier/issues/12261), [benchmarks](src/bench.ts), [verdicts](src/stats.ts) |
| Can I watch a demo? | No video published yet. |

## How it works

Bench measures the same tracked input in fresh CLI processes. Alert consumes the saved samples and decides whether the result clears the threshold. Both run as code-only Omega activities. On the first regression, Fix asks Tirion for a source patch in a detached worktree. Prover rebuilds the parent, the regressed revision and the patch, runs the same integration tests on all three, and remeasures the triggering case only if they pass. Gatekeeper reads the **Catchpole** quality gate for the exact Git revision. Reporter writes progress and a final Markdown report.

The target is a replay of [Prettier #12261](https://github.com/prettier/prettier/issues/12261). The reporter identified `14a952aafbe26c43d0d3855f492debf99c1abe20` by bisection. Catchpole compares that built CLI against `c2599d47145f7b4bd310f66edd69d9ca14b2c60d`. It measures cold formatting time including startup, not just parser throughput. It does not independently discover the culprit.

Each unique source or test input gets ten alternating A/A pairs and ten alternating A/B pairs. Different output or CLI failures skip that input. The median absolute A/A log ratio establishes a noise floor. Above 10% noise the input is not judged. A regression requires the entire seeded 10,000-resample interval to exceed the larger of 3% and twice the noise. The interval uses a corpus-size correction; for a large corpus the available bootstrap resolution limits it to the observed resample extremes. Individual files are not independent historical regressions.

## Run and verify

```sh
npm run smoke -- smoke-local
npm run night -- my-night
npm run verify-log -- runs/my-night
```

Use a new ID for a new run. After an interruption, use the **same ID, Node version, checkout and built worktrees**. Do not switch commits or delete `runs/<id>/private/` while the run is active. Keep the machine plugged in and awake. Do not run other benchmarks or model work concurrently. The keeper arms three actual kills at randomly chosen input boundaries during A/A sampling. It waits for the worker to exit before restarting it. Omega replays completed activities and reclaims interrupted ones. An interrupted sample is discarded.

`runs/<id>/` contains `manifest.json`, `samples-*.json`, `run.log.jsonl`, `night.json` and `report.md`. Private journals and proposed patches are not checked in. The verifier checks the chain, tail, count and whether any finished measurement restarted. Verify after completion; the progress snapshot can lag the live log. Hashes detect changes relative to the saved report, not independently trusted timestamps. The time target is six hours of successful measurement, without padding. Exhausting the corpus can end a run early. Check the actual start, finish and interruptions before claiming six hours.

## Prepare the target on Windows

Use Git 2.54, Corepack 0.34.6 and PowerShell. From a fresh pool, run:

```powershell
$pool = Join-Path $HOME 'catchpole-work'
$bad = Join-Path $pool 'prettier-bad'
$parent = Join-Path $pool 'prettier-parent'
git clone --depth=2 --revision=14a952aafbe26c43d0d3855f492debf99c1abe20 https://github.com/prettier/prettier.git $bad
git -C $bad worktree add --detach $parent c2599d47145f7b4bd310f66edd69d9ca14b2c60d
$env:COREPACK_ENABLE_AUTO_PIN='0'
foreach ($dir in $parent,$bad) {
  Push-Location $dir
  try {
    corepack.cmd yarn@1.22.22 install --frozen-lockfile --ignore-scripts --non-interactive
    if ($LASTEXITCODE) { throw 'Install failed' }
    node --openssl-legacy-provider --max-old-space-size=3072 ./scripts/build/build.mjs
    if ($LASTEXITCODE) { throw 'Build failed' }
    node ./dist/bin-prettier.js --version
  } finally { Pop-Location }
}
```

The compatibility switch is for the historical webpack build only. Both builds report `2.4.0-dev`; check Git SHAs, not version strings. The adapter assumes Git for Windows in Program Files and Tirion installed under the current user's Local AppData. Use Tirion 0.6.0 or later with the `chatgpt` profile configured for Codex subscription authentication. No model API key is needed. Copy `.env.example` to `.env` locally and set `SONAR_TOKEN` for the configured project. The other names are reserved for integrations; the current workflow does not use a GitHub token for writes. Never commit credentials. CI needs a `SONAR_TOKEN` repository secret.

## Development

Run `npm run typecheck` and `npm test`. The root workflow checks the core and the original prerequisite checks, runs the keyless drill and waits for the unchanged SonarQube Cloud gate. Versions: Omega 1.9.0, TypeScript 7.1.2, Vitest and V8 coverage 5.1.2, checkout 7.0.1, setup-node 7.2.0 and SonarQube Scan Action 9.0.0.

Built with Tirion. The local repair state records the assigned session ID and attempt count. Fix allows a bounded number of sessions per case and parks when the subscription quota runs out. Other tools used: Git, GitHub CLI and Actions, Node, npm, Corepack, Yarn Classic, Vitest, SonarQube Cloud and Vercel CLI for an isolated connectivity probe. Omega references: [crash-safe workflow](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs) and [nightly scheduled agent](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs).

## What went wrong with the first repair

The unattended run parked Tirion's patch because the integration step exited 1. A manual follow-up, outside that run, showed the fault was in Catchpole's proof setup:

- Prettier's production tests call `yarn`, which was not on PATH. Jest stopped before running a test.
- The proof linked `node_modules` with a junction. Rollup then emitted different parser bundles, even from unpatched source, and TypeScript parsing broke.

| Build | Integration tests passed | Cold CLI time against parent |
| --- | ---: | --- |
| Parent | 1,333 of 1,334 | baseline |
| Regressed | 1,333 of 1,334 | +166.7% [+101.2%, +236.4%], 10 pairs, from the run |
| Patched, copied dependencies | 1,333 of 1,334 | +3.9% [-0.3%, +11.5%], 10 pairs: not proven, threshold 10.1% |
| Patched, second sample | same build | -1.4% [-4.2%, +1.9%], 40 pairs: recovered, threshold 8.0% |

All three builds fail the same test, which expects an older Node JSON error message. Timings cover one input, `tests/format/flow-repo/new_spread/type_optional.js`. Both samples are in [follow-up.json](runs/prettier-20261223/follow-up.json) and the change is in [repair.patch](runs/prettier-20261223/repair.patch). The prover now copies dependencies and installs with npm. It still parks any failure, including this shared one, so an automatic run would not accept the patch on Node 24. Nothing was merged or sent upstream.

## Evidence site

`node web/build.ts` writes a static site to `web/out` from the published files under `runs/`. It makes no network requests while building.

## Honest limits

This is a one-machine historical replay, not a watch of current Prettier main. It does not establish production impact. Failed or noisy measurements are not proof of a regression. The target has no separate verified SonarQube project here; a passing Catchpole gate does **not** certify a proposed Prettier patch. The history search, release lookup, issue attribution and GitHub publishing modules have unit tests but were not used in the published run. No target PR, upstream action, automatic merge, release backport, broad replay score or scheduled service was produced. The live run started too late to demonstrate six hours before the event deadline. It ran partly on battery, and builds and tests ran at idle priority on the same machine from about 15:10 UTC; the A/A control absorbs some of that noise, not all of it. The original Gate Zero benchmark qualification was shortened by the owner.

## Licence

MIT. Prettier remains under its own licence; its source is obtained separately.
