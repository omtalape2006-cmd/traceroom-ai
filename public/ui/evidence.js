import { get, make } from './dom.js';
const evidenceBox = get('#evidence');

export function inspectCitation(id) {
  document.querySelector('.source.highlight')?.classList.remove('highlight');
  const record = document.getElementById('evidence-' + id);
  if (!record) {
    return;
  }
  if (record.hidden) {
    get('#cited-only').checked = false;
    filterEvidence();
  }
  record.classList.add('highlight');
  record.focus({ preventScroll: true });
  record.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function filterEvidence() {
  const citedOnly = get('#cited-only').checked;
  const records = [...evidenceBox.children];
  for (const record of records) {
    record.hidden = citedOnly && !record.classList.contains('cited');
  }
  const visible = records.filter((record) => !record.hidden).length;
  get('#evidence-count').textContent = citedOnly
    ? visible + ' of ' + records.length
    : records.length;
}

get('#cited-only').addEventListener('change', filterEvidence);

export function renderSources(evidence, cited) {
  evidenceBox.className = '';
  evidenceBox.replaceChildren();
  const records = [...evidence];
  if (records.every((item) => item.time)) {
    records.sort((a, b) => a.time.localeCompare(b.time));
  }
  for (const evidence of records) {
    const record = make('article', undefined, 'source');
    record.id = 'evidence-' + evidence.id;
    record.tabIndex = -1;
    record.classList.toggle('cited', cited.has(evidence.id));
    const header = make('header');
    const location = evidence.file
      ? evidence.file + ' · line ' + evidence.line
      : evidence.time
        ? evidence.time + ' UTC'
        : '';
    header.append(make('strong', evidence.id), location + ' · ' + evidence.type);
    if (cited.has(evidence.id)) {
      header.append(make('span', 'Cited', 'cite-label'));
    }
    record.append(header, make('p', evidence.body));
    evidenceBox.append(record);
  }
  get('#filter-wrap').hidden = !cited.size;
  filterEvidence();
}

export function citationButton(id) {
  const button = make('button', id, 'citation');
  button.setAttribute('aria-label', 'Inspect evidence ' + id);
  button.addEventListener('click', () => inspectCitation(id));
  return button;
}
