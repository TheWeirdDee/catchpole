# Catchpole

**A night crew of agents that catches performance regressions, proves they are real and asks Tirion for a fix.**

A code formatter can still give the right output while taking more than twice as long. Normal tests don't notice. Catchpole does: it times two builds, rules out the machine's own noise, gets a patch, tests it, and leaves a report for the morning. If its worker is killed halfway, it carries on without repeating finished work.

[![Watch the demo: measured slowdown on a real Prettier regression](docs/demo.jpg)](https://www.youtube.com/watch?v=9S8nOFstDQs)

**[Watch the demo (2:23)](https://www.youtube.com/watch?v=9S8nOFstDQs)** · [Morning report](runs/prettier-20261223/report.md) · [Run log](runs/prettier-20261223/run.log.jsonl) · [SonarQube Cloud](https://sonarcloud.io/dashboard?id=TheWeirdDee_catchpole&branch=main) · [CI](https://github.com/TheWeirdDee/catchpole/actions/workflows/gate-zero.yml)

> **Limitation: the run does not show six hours before the deadline.** The unattended run started at 14:10:09 UTC on 23 December 2026 and submissions closed at 18:29 UTC, so at most 4 h 19 min could fall inside the event. The timestamps are real and nothing was backdated, padded or combined from other runs.

## Results

From the published snapshot of a live run against a real regression, [Prettier #12261](https://github.com/prettier/prettier/issues/12261):

| Measure | Result |
| --- | --- |
| Inputs checked | 148 |
| Confirmed slower | 99, with a median slowdown of 167.5% |
| Too noisy to judge | 48 |
| Refused | 1 |
| Planned worker kills | 3 |
| Unplanned crashes survived | 2 |
| Finished measurements repeated | **0** |
| Tirion's patch | Parked overnight. A later manual check found it [back to baseline speed on the one input timed](#what-went-wrong-with-the-first-repair) |

These are 148 inputs to one known regression, not 148 separate bugs.

## Try it: pull the plug

You need Node 24.13.1 (22.18 at minimum) and npm. The drill needs no keys.

```sh
git clone https://github.com/TheWeirdDee/catchpole.git
cd catchpole
npm ci
npm run plug
```

It takes about half a minute after installing. The drill times a small CPU workload, kills the worker during the fifth measurement and starts a new one. It should end with:

```text
4 measurements reused, 1 rerun in flight, 0 finished measurements repeated. PASS
```

The process kill and the recovery are real. The workload is synthetic, and Tirion and SonarQube are stand-ins **only in this drill**. CI runs it on every push.

## The crew

| Agent | Job | Code |
| --- | --- | --- |
| **Bench** | Times the same input on both builds, in fresh processes | [bench.ts](src/bench.ts) |
| **Alert** | Decides whether the slowdown is bigger than the noise | [stats.ts](src/stats.ts) |
| **Fix** | Gives the first confirmed case to a headless Tirion session | [repair.ts](src/repair.ts) |
| **Prover** | Rebuilds, runs the integration tests, then times the patch | [prover.ts](src/prover.ts) |
| **Gatekeeper** | Reads the SonarQube Cloud gate for the exact commit, and lets Fix call Tirion only if it passed | [sonar.ts](src/sonar.ts) |
| **Reporter** | Writes the morning report, failures included | [report.ts](src/report.ts) |

```text
Keeper  starts the worker, and restarts it after a crash
  |
  v
Bench -> Alert -> Gatekeeper (SonarQube) -> Fix (Tirion) -> Prover -> Reporter
  |        |          |                         |             |
  +--------+----------+-------------------------+-------------+
                                    |
                                    v
                     Omega journal: saved, reusable results
```

- **Tirion** helped build Catchpole and is part of it. Fix runs it headlessly in a detached worktree, saves the session ID and limits retries. If the quota runs out, the case is parked.
- **Omega** saves each of these steps, except the report itself, as a durable activity. After a crash, the [keeper](src/keeper.ts) starts a new worker with the same run ID. Finished steps are replayed from the [journal](src/workflow.ts), and only interrupted ones restart.
- **SonarQube Cloud** checks every push, and CI waits for its gate. Among other issues, it flagged [unsafe file path access](https://github.com/TheWeirdDee/catchpole/commit/69f1202), which was then fixed.
- **Gatekeeper acts on that result.** If the gate passed for the exact commit that is running, Fix may call Tirion. If it failed, or SonarQube still has no answer after repeated checks, the repair is parked and the report says why. This was added after the published run started, so that run does not show it: its Gatekeeper asked once, found no analysis yet and only recorded that.

Catchpole never merges a patch or opens a pull request on its own.

## How a slowdown is judged

1. Each input is timed in ten pairs of the original build against itself. This measures the machine's noise.
2. It is then timed in ten pairs of the original against the changed build, alternating the order.
3. If the outputs differ or the CLI fails, the input is skipped.
4. If noise is above 10%, the input is not judged.
5. It counts as a regression only if the whole confidence interval is above 3% and above twice the noise.

The noise level is the median absolute log ratio of the first set of pairs. The interval comes from 10,000 seeded bootstrap resamples, corrected for the number of inputs. With many inputs, that correction limits it to the most extreme resamples seen. Timings cover a cold start of the whole CLI, not only parsing.

The original reporter had already identified the culprit commit, `14a952a`. Catchpole compares it with its parent, `c2599d4`, and does not claim to have discovered it.

## Run it for real

[Prepare the target](#prepare-the-target-on-windows) first. Copy `.env.example` to `.env` and set `SONAR_TOKEN` (the other values are optional). Then:

```sh
npm run smoke -- smoke-local
npm run night -- my-night
npm run verify-log -- runs/my-night
```

- Use a new ID for each new run. To resume one, keep the same ID, Node version, checkout and builds.
- Keep the machine plugged in and awake, and avoid other heavy work.
- Don't switch commits or delete `runs/<id>/private/` during a run.
- The keeper makes three real kills at random points, to test recovery.
- A run aims for six hours of successful measurement, but can end sooner if it runs out of inputs.

Results go to `runs/<id>/`: `report.md`, `night.json`, `run.log.jsonl`, `manifest.json` and the raw timings in `samples-*.json`. `verify-log` checks the log's hash chain and entry count, and that no finished measurement ran twice. Run it after the run ends.

The published files are a snapshot. Local paths are redacted, and the hash chain is recomputed over the redacted lines. `night.json` keeps the original final hash and lists every redacted line. The hashes show whether a log was changed later, but they can't independently prove the time.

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

## Honest limits

- This is a replay of one historical regression on one machine. It does not watch the current Prettier code or measure impact on users.
- The passing SonarQube gate covers Catchpole, **not** Tirion's Prettier patch.
- The history search, release lookup, issue attribution and GitHub publishing modules have unit tests, but the published run did not use them.
- The run was partly on battery. From about 15:10 UTC, other builds and tests ran on the same machine at idle priority. The noise check absorbs some of that, not all.
- The original benchmark qualification step was shortened by the owner.

## Development

```sh
npm run typecheck
npm test
node web/build.ts
```

The last command builds the evidence website into `web/out` from the published files in `runs/`, without network requests.

Main versions: Omega 1.9.0, TypeScript 7.1.2 and Vitest 5.1.2.

## Tools used

**AI tools**

- **Tirion**: built the core crew and writes the repair patches.
- **Claude Code**: helped with late fixes, the manual repair check, documentation and the demo video.
- **Cartesia**: the voice in the demo video.

**Other tools:** Omega, SonarQube Cloud, Git, GitHub CLI and Actions, Node, npm, Corepack, Yarn Classic, Vitest, and Vercel CLI for a separate connectivity test.

Omega examples used as references: [crash-safe workflow](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/39-crash-safe-workflow/index.mjs) and [nightly scheduled agent](https://github.com/future-agi/omega/blob/v1.0.1/examples/cookbook/41-nightly-scheduled-agent/index.mjs).

## Licence

[MIT](LICENSE). Prettier keeps its own licence, and its source is downloaded separately.
