import { get, make } from './dom.js';
import { citationButton } from './evidence.js';
const reportBox = get('#report');
const toolLabels = {
  logs: 'Read service logs',
  metrics: 'Compare metrics',
  changes: 'Inspect deployments and config'
};
export function addTrace(step) {
  const item = get('#trace-item').content.cloneNode(true);
  item.querySelector('strong').textContent = toolLabels[step.tool];
  item.querySelector('small').textContent =
    step.count + (step.count === 1 ? ' record' : ' records');
  get('#trace').append(item);
}

export function renderReport(result) {
  const meta = result.mode === 'llm' ? 'LLM investigation' : 'Offline evidence rules';
  reportBox.className = '';
  reportBox.replaceChildren(
    make('div', meta + ' · ' + result.elapsedMs + ' ms', 'result-meta'),
    make('h3', result.headline, 'result-heading')
  );
  const claims = make('ul', undefined, 'claims');
  for (const claim of result.claims) {
    const item = make('li', claim.text);
    for (const id of claim.citations) {
      item.append(citationButton(id));
    }
    claims.append(item);
  }
  const next = make('div', undefined, 'next');
  next.append(make('strong', 'Next verification step'), result.nextStep);
  reportBox.append(claims, next);
  get('#export').hidden = false;
}

function literal(text) {
  return text
    .replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])
    .replace(/([\\\x60*_{}\[\]()#!|~])/g, '\\$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function exportMarkdown(selected, result) {
  const lines = [
    '# ' + literal(selected.title),
    '',
    '**Engine:** ' + (result.mode === 'llm' ? 'LLM' : 'Offline evidence rules'),
    '',
    '## ' + result.headline,
    '',
    ...result.claims.map(
      (claim) => '- ' + literal(claim.text) + ' [' + claim.citations.join(', ') + ']'
    ),
    '',
    '## Next verification step',
    '',
    literal(result.nextStep),
    '',
    '## Tool trace',
    '',
    ...result.trace.map((step) => '- ' + toolLabels[step.tool] + ' (' + step.ids.join(', ') + ')'),
    '',
    '## Evidence',
    '',
    ...(selected.omitted
      ? ['*Sampled upload: ' + selected.omitted + ' other lines were left out.*', '']
      : []),
    ...result.evidence.map(
      (item) =>
        '- **' +
        item.id +
        '** · ' +
        (item.file
          ? literal(item.file) + ' · line ' + item.line
          : item.time
            ? item.time + ' UTC'
            : item.type) +
        ' · ' +
        literal(item.body)
    )
  ];
  const url = URL.createObjectURL(new Blob([lines.join('\n') + '\n'], { type: 'text/markdown' }));
  const link = make('a');
  link.href = url;
  link.download = selected.id + '-investigation.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
