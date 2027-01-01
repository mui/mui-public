/**
 * @typedef {import('./types.js').SizeSnapshot} SizeSnapshot
 * @typedef {import('./types.js').SnapshotChange} SnapshotChange
 * @typedef {import('./types.js').SnapshotComparison} SnapshotComparison
 * @typedef {import('./types.js').SavingLimits} SavingLimits
 */

/**
 * Checks whether the head snapshot is a bundle size saving worth a pull request.
 *
 * It is when at least one entry shrinks by `minSaving` gzipped bytes, no entry grows by more than
 * `maxGrowth` times the largest saving, and both snapshots measure the same entries. An entry that
 * appears or disappears is an export or a lazy-loaded chunk changing, which a person should judge.
 * @param {SizeSnapshot} base
 * @param {SizeSnapshot} head
 * @param {SavingLimits} limits
 * @returns {SnapshotComparison}
 */
export function compareSnapshots(base, head, { minSaving, maxGrowth }) {
  // Ids starting with "_" are reserved for metadata.
  const ids = [...new Set([...Object.keys(base), ...Object.keys(head)])].filter(
    (id) => !id.startsWith('_'),
  );
  const added = ids.filter((id) => !Object.hasOwn(base, id));
  const removed = ids.filter((id) => !Object.hasOwn(head, id));

  /** @type {SnapshotChange[]} */
  const changes = ids
    .filter((id) => Object.hasOwn(base, id) && Object.hasOwn(head, id))
    .map((id) => ({
      id,
      parsed: head[id].parsed - base[id].parsed,
      gzip: head[id].gzip - base[id].gzip,
      baseGzip: base[id].gzip,
      headGzip: head[id].gzip,
    }))
    .filter((change) => change.parsed !== 0 || change.gzip !== 0)
    .sort((a, b) => a.gzip - b.gzip || a.id.localeCompare(b.id));

  const saving = Math.max(0, -(changes[0]?.gzip ?? 0));
  const grown = changes.filter((change) => change.gzip > saving * maxGrowth);

  /** @type {string[]} */
  const problems = [];
  if (saving < minSaving) {
    problems.push(`The largest saving is ${saving} B gzip, below the minimum of ${minSaving} B.`);
  }
  for (const change of grown) {
    problems.push(
      `${change.id} grows by ${change.gzip} B gzip, more than ${maxGrowth * 100}% of the largest saving.`,
    );
  }
  for (const id of added) {
    problems.push(`${id} is only in the head snapshot.`);
  }
  for (const id of removed) {
    problems.push(`${id} is only in the base snapshot.`);
  }

  return { passed: problems.length === 0, saving, changes, problems };
}

/**
 * Formats a comparison as Markdown, for a terminal or a pull request body.
 * @param {SnapshotComparison} comparison
 * @param {number} [maxRows] - Changes to list; the ones in the middle are left out first, so the
 *   largest savings and every growth that fits stay visible
 * @returns {string}
 */
export function formatComparison({ passed, changes, problems }, maxRows = 20) {
  const grown = changes.filter((change) => change.gzip > 0).slice(-maxRows);
  const others = changes.filter((change) => change.gzip <= 0).slice(0, maxRows - grown.length);
  const rows = [...others, ...grown];
  const lines = [];

  if (rows.length > 0) {
    lines.push('| Entry point | Before (gzip) | After (gzip) | Change |', '| :- | -: | -: | -: |');
    for (const { id, baseGzip, headGzip, gzip } of rows) {
      lines.push(`| ${id} | ${baseGzip} B | ${headGzip} B | ${gzip > 0 ? '+' : ''}${gzip} B |`);
    }
    if (rows.length < changes.length) {
      lines.push('', `${changes.length - rows.length} more changed entry points not shown.`);
    }
    lines.push('');
  }

  lines.push(passed ? 'Passed the size check.' : 'Failed the size check:');
  for (const problem of problems) {
    lines.push(`- ${problem}`);
  }
  return lines.join('\n');
}
