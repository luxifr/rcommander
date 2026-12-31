// Polling and process timing make branch coverage vary by about a point between runs.
const coverageTolerance = { lines: 0.5, branches: 1.5 };

const measured = {
  complexity: /complexity of (\d+)\. Maximum allowed is (\d+)/,
  "sonarjs/cognitive-complexity": /from (\d+) to the (\d+) allowed/,
  "max-lines-per-function": /too many lines \((\d+)\)\. Maximum allowed is (\d+)/,
};

// Size rules count the excess over the limit, so splitting a large function
// lowers the total even if the parts are still over. Other rules count findings.
export function weigh({ ruleId, message }) {
  const pattern = measured[ruleId];
  if (!pattern) return 1;
  const match = message.match(pattern);
  if (!match) throw new Error(`Unrecognised ${ruleId} message: ${message}`);
  return Number(match[1]) - Number(match[2]);
}

export function compare(baseline, current) {
  const worse = [];
  const better = [];
  for (const file of new Set([...Object.keys(baseline.lint), ...Object.keys(current.lint)])) {
    const before = baseline.lint[file] ?? {};
    const after = current.lint[file] ?? {};
    for (const rule of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const [was, is] = [before[rule] ?? 0, after[rule] ?? 0];
      if (is !== was) (is > was ? worse : better).push(`${file} ${rule}: ${was} -> ${is}`);
    }
  }
  for (const kind of Object.keys(current.coverage)) {
    const [was, is] = [baseline.coverage[kind], current.coverage[kind]];
    if (Math.abs(is - was) > coverageTolerance[kind])
      (is < was ? worse : better).push(`${kind} coverage: ${was}% -> ${is}%`);
  }
  return { worse, better };
}
