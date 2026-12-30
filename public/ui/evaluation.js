import { get, make, request } from './dom.js';
let evaluationVersion = 0;
let benchmarkLoaded = false;
async function loadEvaluation() {
  const box = get('#evaluation');
  const version = ++evaluationVersion;
  box.textContent = 'Loading evaluation…';
  try {
    const result = await (await request('/api/evaluation?suite=' + get('#suite').value)).json();
    if (version !== evaluationVersion) {
      return;
    }
    const metrics = make('div', undefined, 'metrics');
    for (const [label, value] of [
      ['Correct diagnoses', result.correct],
      ['Key evidence cited', result.keyEvidence],
      ['Valid citation runs', result.validCitations],
      ['Timestamp baseline diagnoses', result.baselineCorrect]
    ]) {
      const metric = make('div', undefined, 'panel metric');
      metric.append(make('strong', value + '/' + result.total), make('span', label));
      metrics.append(metric);
    }
    const table = make('table');
    const heading = make('tr');
    for (const label of ['Case', 'Expected cause', 'Predicted cause', 'Key evidence', 'Baseline']) {
      const column = make('th', label);
      column.scope = 'col';
      heading.append(column);
    }
    const head = make('thead');
    head.append(heading);
    const body = make('tbody');
    for (const row of result.rows) {
      const line = make('tr');
      for (const value of [
        row.case,
        row.expected,
        row.predicted,
        row.keyEvidence ? 'Found' : 'Missed',
        row.baselineCorrect ? 'Correct' : 'Incorrect'
      ]) {
        line.append(make('td', value));
      }
      body.append(line);
    }
    table.append(head, body);
    const tableWrap = make('div', undefined, 'panel table-wrap');
    tableWrap.append(table);
    box.replaceChildren(
      metrics,
      make(
        'p',
        'The offline rules and these fixtures were developed together. Citation validity checks IDs against the tool trace.',
        'eval-note'
      ),
      tableWrap
    );
    benchmarkLoaded = true;
  } catch (error) {
    if (version === evaluationVersion) {
      box.textContent = error.message;
    }
  }
}

get('#suite').addEventListener('change', loadEvaluation);

for (const button of document.querySelectorAll('.nav')) {
  button.addEventListener('click', () => {
    for (const other of document.querySelectorAll('.nav')) {
      const active = other === button;
      other.classList.toggle('active', active);
      if (active) {
        other.setAttribute('aria-current', 'page');
      } else {
        other.removeAttribute('aria-current');
      }
    }
    get('#investigate').hidden = button.dataset.view !== 'investigate';
    get('#evaluate').hidden = button.dataset.view !== 'evaluate';
    if (button.dataset.view === 'evaluate' && !benchmarkLoaded) {
      void loadEvaluation();
    }
  });
}
