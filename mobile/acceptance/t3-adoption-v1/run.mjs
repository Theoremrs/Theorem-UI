#!/usr/bin/env node
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve, dirname, join } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { expandedSuite, scenarios, properties } from './scenarios.mjs';
import { Blocked } from './oracles.mjs';

const args = process.argv.slice(2);
const option = (key, fallback) => { const i = args.indexOf(key); return i < 0 ? fallback : args[i + 1]; };
if (args.includes('--list')) {
  console.log(JSON.stringify([...scenarios, ...properties].map(({ id, title, fixture }) => ({ id, title, fixture })), null, 2));
  process.exit(0);
}
const adapterPath = option('--adapter', process.env.THEOREM_MOBILE_ACCEPTANCE_ADAPTER);
const specPath = option('--spec');
const seed = Number(option('--seed', '20261206'));
const cases = Number(option('--cases', '12'));
const selected = option('--only');
if (!Number.isInteger(seed) || !Number.isInteger(cases) || cases < 1 || cases > 100) {
  console.error('Seed must be an integer; cases must be 1..100.'); process.exit(2);
}
const suite = expandedSuite(seed, cases);
const runId = randomUUID();
const evidenceDir = resolve(option('--evidence-dir', join(process.cwd(), 'acceptance-evidence', runId)));
const baseline = [...scenarios, ...properties].map(t => ({ id: t.id, status: 'not-run' }));
const report = { schema: 'theorem-mobile-acceptance-report/1', runId, startedAt: new Date().toISOString(),
  claim: 'diagnostic; independently governed feature acceptance is separate', seed, generatedCasesPerProperty: cases,
  criteria: baseline, adapter: null, runs: [], humanAssessment: 'not-assessed' };
await mkdir(evidenceDir, { recursive: true });
const finish = async code => {
  report.completedAt = new Date().toISOString();
  report.counts = Object.fromEntries(['passed', 'failed', 'blocked', 'not-run'].map(s => [s, report.criteria.filter(c => c.status === s).length]));
  const destination = join(evidenceDir, 'report.json'); await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ report: destination, counts: report.counts, claim: report.claim }, null, 2)); process.exitCode = code;
};

if (!adapterPath) {
  report.criteria.forEach(c => { c.status = 'blocked'; c.reason = 'No native/owner/Git acceptance adapter supplied.'; });
  console.error('BLOCKED: authoring package has no production adapter. No product scenario executed.');
  await finish(2);
} else {
  let driver;
  try {
    if (!specPath) throw new Blocked('Supply --spec with the exact reviewed specification file.');
    report.specSha256 = createHash('sha256').update(await readFile(resolve(specPath))).digest('hex');
    report.adapterSha256 = createHash('sha256').update(await readFile(resolve(adapterPath))).digest('hex');
    const adapterModule = await import(pathToFileURL(resolve(adapterPath)).href);
    if (typeof adapterModule.createAcceptanceDriver !== 'function') throw new Blocked('Adapter must export createAcceptanceDriver.');
    driver = await adapterModule.createAcceptanceDriver({ runId, seed, evidenceDir, Blocked });
    const metadata = await driver.metadata();
    for (const key of ['candidateCommits', 'buildId', 'environment', 'specSha256', 'adapterRevision', 'witnessDescription']) {
      if (!metadata[key]) throw new Blocked(`Missing evidence binding: ${key}`);
    }
    if (metadata.productBoundary !== 'native-ios-and-real-theorem-owners') throw new Blocked('Adapter does not exercise the required product boundary.');
    if (!Object.keys(metadata.candidateCommits).length) throw new Blocked('No candidate commits bound.');
    if (metadata.specSha256 !== report.specSha256) throw new Blocked('Adapter is bound to a different specification revision.');
    for (const name of ['Theorem', 'Theorem-UI']) {
      if (!/^[0-9a-f]{40}$/.test(metadata.candidateCommits[name] ?? '')) throw new Blocked(`Exact candidate commit missing for ${name}.`);
    }
    report.adapter = metadata;
    const directory = dirname(fileURLToPath(import.meta.url));
    const hash = createHash('sha256');
    for (const name of ['run.mjs', 'scenarios.mjs', 'oracles.mjs', 'ADAPTER.md']) hash.update(name).update(await readFile(join(directory, name)));
    report.suiteSha256 = hash.digest('hex');
    for (const scenario of suite.filter(t => !selected || t.id === selected)) {
      const row = { id: scenario.id, caseIndex: scenario.caseIndex ?? null, input: scenario.input ?? null, startedAt: new Date().toISOString() };
      let fixture;
      try {
        fixture = await driver.openFixture({ name: scenario.fixture, seed: scenario.input?.seed ?? seed, testId: scenario.id });
        for (const method of ['ui', 'observe', 'owner', 'git', 'host', 'fault', 'settle', 'dispose']) {
          if (typeof fixture[method] !== 'function') throw new Blocked(`Fixture lacks ${method}; see ADAPTER.md.`);
        }
        await scenario.run(fixture, scenario.input); row.status = 'passed';
      } catch (error) {
        row.status = error instanceof Blocked || error.name === 'Blocked' ? 'blocked' : 'failed';
        row.error = { name: error.name, message: error.message, stack: error.stack };
      } finally {
        if (fixture) {
          try { await fixture.dispose(); } catch (error) { row.cleanupError = error.message; if (row.status === 'passed') row.status = 'blocked'; }
        }
      }
      row.completedAt = new Date().toISOString(); report.runs.push(row);
      console.log(`${row.status.toUpperCase()} ${row.id}${row.caseIndex === null ? '' : ` [case ${row.caseIndex}]`}`);
    }
    for (const criterion of report.criteria) {
      const runs = report.runs.filter(r => r.id === criterion.id);
      if (runs.length) criterion.status = runs.some(r => r.status === 'failed') ? 'failed' : runs.some(r => r.status === 'blocked') ? 'blocked' : 'passed';
    }
    if (selected && !report.runs.length) throw new Blocked(`Unknown test ID ${selected}.`);
  } catch (error) {
    report.setupError = { name: error.name, message: error.message };
    report.criteria.filter(c => c.status === 'not-run').forEach(c => { c.status = 'blocked'; c.reason = error.message; });
  } finally {
    if (driver?.close) { try { await driver.close(); } catch (error) { report.cleanupError = error.message; } }
  }
  const failed = report.criteria.some(c => c.status === 'failed');
  const incomplete = report.criteria.some(c => c.status !== 'passed') || report.cleanupError;
  await finish(failed ? 1 : incomplete ? 2 : 0);
}
