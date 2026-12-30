import { get, make, request } from './ui/dom.js';
import { drawChart } from './ui/latency.js';
import { citationButton, inspectCitation, renderSources } from './ui/evidence.js';
import { addTrace, exportMarkdown, renderReport } from './ui/report.js';
import { readFiles } from './ui/uploads.js';
import './ui/evaluation.js';

const runButton = get('#run');
const mode = get('#mode');
const reportBox = get('#report');
const exportButton = get('#export');
const canvas = get('#chart');
let selected;
let lastReport;
let running;
let searchVersion = 0;
let conversation = [];
let chatController;
let uploadVersion = 0;

function refreshSources() {
  const cited = new Set([
    ...conversation.flatMap((turn) => turn.citations),
    ...(lastReport?.claims ?? []).flatMap((claim) => claim.citations)
  ]);
  renderSources(selected.evidence, cited);
}

function resetReport() {
  lastReport = null;
  searchVersion++;
  get('#search').hidden = false;
  get('#cited-only').checked = false;
  get('#query').value = '';
  get('#matches').replaceChildren();
  exportButton.hidden = true;
  get('#status').textContent = 'Ready';
  get('#trace').replaceChildren();
  get('#trace').append(make('li', 'Tool calls appear as the run progresses.', 'empty'));
  reportBox.className = 'empty';
  reportBox.textContent = 'Run an investigation to generate a diagnosis with linked evidence.';
  refreshSources();
}

function selectCase(incident) {
  uploadVersion++;
  selected = incident;
  resetChat();
  get('#append-wrap').hidden = !(
    incident.id === 'custom' &&
    !incident.series.length &&
    incident.evidence.every((item) => item.file)
  );
  get('#append').checked = true;
  for (const button of get('#case-list').children) {
    button.setAttribute('aria-pressed', String(button.dataset.id === incident.id));
  }
  get('#service').textContent = incident.service.toUpperCase();
  get('#incident-title').textContent = incident.title;
  get('#import-status').textContent = '';
  get('#evidence-title').textContent = incident.evidence.every((item) => item.time)
    ? 'Evidence timeline'
    : 'Source records';
  get('#origin').textContent =
    incident.id === 'custom' ? 'Source · Imported evidence' : 'Source · Synthetic demo incident';
  get('#prompt').textContent = incident.prompt;
  get('#latency').hidden = !incident.series.length;
  if (incident.series.length) {
    get('#window').textContent =
      incident.series[0].time + '–' + incident.series.at(-1).time + ' UTC';
    const peak = incident.series.reduce((high, point) => (point.value > high.value ? point : high));
    get('#peak').textContent = peak.value.toLocaleString() + ' ms peak at ' + peak.time + ' UTC';
    canvas.setAttribute(
      'aria-label',
      'p95 latency in milliseconds: ' +
        incident.series.map((point) => point.time + ', ' + point.value).join('; ')
    );
    drawChart(canvas, incident.series);
  }
  resetReport();
}

function setBusy(busy) {
  get('#import').disabled = busy;
  get('#run-label').textContent = busy ? 'Cancel investigation' : 'Run investigation';
  mode.disabled = busy;
  chatControls();
  for (const button of get('#case-list').children) {
    button.disabled = busy;
  }
}

async function run() {
  if (chatController) {
    return;
  }
  if (running) {
    running.abort();
    return;
  }
  if (!selected) {
    return;
  }
  running = new AbortController();
  resetReport();
  get('#trace').replaceChildren();
  setBusy(true);
  reportBox.textContent = 'Reading incident evidence…';
  get('#status').textContent = 'Running';
  try {
    const url = '/api/investigate?' + new URLSearchParams({ case: selected.id, mode: mode.value });
    const response = await request(url, { ...caseOptions(), signal: running.signal });
    let buffer = '';
    const stream = response.body.pipeThrough(new TextDecoderStream());
    for await (const chunk of stream) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) {
          continue;
        }
        const { type, value } = JSON.parse(line);
        if (type === 'step') {
          addTrace(value);
        }
        if (type === 'error') {
          throw new Error(value);
        }
        if (type === 'report') {
          lastReport = value;
          renderReport(value);
          refreshSources();
        }
      }
    }
    if (!lastReport) {
      throw new Error('The connection closed before the report arrived.');
    }
    get('#status').textContent = 'Complete';
  } catch (error) {
    const cancelled = running.signal.aborted;
    reportBox.className = cancelled ? 'empty' : 'error';
    reportBox.textContent = cancelled
      ? 'Investigation cancelled. You can start another run.'
      : error.message;
    get('#status').textContent = cancelled ? 'Cancelled' : 'Failed';
  } finally {
    running = undefined;
    setBusy(false);
  }
}

function bubble(role, label, message, citations = []) {
  const card = make('article', undefined, 'bubble ' + role);
  card.append(make('small', label), make('p', message));
  for (const id of citations) {
    card.append(citationButton(id));
  }
  const thread = get('#thread');
  thread.append(card);
  thread.scrollTop = thread.scrollHeight;
}

function chatControls() {
  const busy = Boolean(chatController);
  get('#send').textContent = busy ? 'Cancel' : 'Send';
  get('#send').formNoValidate = busy;
  get('#send').disabled = !selected || Boolean(running);
  get('#ask').readOnly = busy;
  for (const button of document.querySelectorAll('.prompts button')) {
    button.disabled = busy || Boolean(running);
  }
  runButton.disabled = busy || !selected;
}

function resetChat() {
  chatController?.abort();
  chatController = undefined;
  conversation = [];
  get('#ask').value = '';
  get('#thread').replaceChildren();
  get('#chat-status').textContent = '';
  bubble(
    'assistant',
    'TraceRoom',
    'Ask about “' + selected.title + '”. Open a citation in an answer to inspect its source.'
  );
  chatControls();
}

async function askQuestion(event) {
  event.preventDefault();
  if (chatController) {
    chatController.abort();
    return;
  }
  const question = get('#ask').value.trim();
  if (!question || !selected || running) {
    return;
  }
  const controller = new AbortController();
  chatController = controller;
  const activeMode = mode.value;
  bubble('user', 'You', question);
  get('#ask').value = '';
  get('#chat-status').textContent =
    activeMode === 'llm'
      ? 'Reading the incident and generating an answer…'
      : 'Looking up evidence…';
  chatControls();
  try {
    const body = { question, history: conversation.slice(-3) };
    if (selected.id === 'custom') {
      body.incident = selected;
    }
    const url = '/api/chat?' + new URLSearchParams({ case: selected.id, mode: activeMode });
    const response = await request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(body)
    });
    const reply = await response.json();
    if (controller !== chatController) {
      return;
    }
    conversation.push({ question, answer: reply.answer, citations: reply.citations });
    bubble(
      'assistant',
      activeMode === 'llm' ? 'AI answer' : 'Offline evidence lookup',
      reply.answer,
      reply.citations
    );
    refreshSources();
    get('#chat-status').textContent = '';
  } catch (error) {
    if (controller !== chatController) {
      return;
    }
    get('#chat-status').textContent = controller.signal.aborted
      ? 'Answer cancelled.'
      : error.message;
    get('#ask').value = question;
  } finally {
    if (controller === chatController) {
      chatController = undefined;
      chatControls();
    }
  }
}

get('#ask-form').addEventListener('submit', askQuestion);
get('#ask').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!chatController) {
      get('#ask-form').requestSubmit();
    }
  }
});
for (const button of document.querySelectorAll('.prompts button')) {
  button.addEventListener('click', () => {
    get('#ask').value = button.textContent;
    get('#ask-form').requestSubmit();
  });
}

function caseOptions() {
  return selected.id === 'custom'
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(selected)
      }
    : { method: 'POST' };
}

get('#search').addEventListener('submit', async (event) => {
  event.preventDefault();
  const version = ++searchVersion;
  const matches = get('#matches');
  matches.textContent = 'Searching…';
  try {
    const params = new URLSearchParams({ case: selected.id, q: get('#query').value });
    const result = await (await request('/api/search?' + params, caseOptions())).json();
    if (searchVersion !== version) {
      return;
    }
    matches.replaceChildren();
    if (!result.matches.length) {
      matches.textContent = 'Try a query with words from the incident.';
    }
    for (const hit of result.matches) {
      const record = selected.evidence.find((item) => item.id === hit.id);
      const button = make('button', record.id + ' · ' + record.body, 'hit');
      button.type = 'button';
      button.addEventListener('click', () => inspectCitation(record.id));
      matches.append(button);
    }
  } catch (error) {
    if (searchVersion === version) {
      matches.textContent = error.message;
    }
  }
});

function caseButton(incident) {
  const button = make('button', incident.title, 'case');
  button.dataset.id = incident.id;
  button.append(make('small', incident.service));
  button.addEventListener('click', () => selectCase(incident));
  return button;
}

get('#import').addEventListener('click', () => get('#file').click());
async function importFiles(files) {
  if (running || !files.length) {
    return;
  }
  const version = ++uploadVersion;
  const status = get('#import-status');
  try {
    const append = !get('#append-wrap').hidden && get('#append').checked;
    const incident = await readFiles(files, get('#source-type').value, append ? selected : null);
    if (version !== uploadVersion || running) {
      return;
    }
    get('[data-id="custom"]')?.remove();
    get('#case-list').prepend(caseButton(incident));
    selectCase(incident);
    status.textContent = incident.evidence.length +
      ' records ready. ' +
      (incident.omitted
        ? incident.omitted.toLocaleString() + ' repeated or lower-priority lines were left out.'
        : 'Ask a question in chat.');
  } catch (error) {
    if (version === uploadVersion) {
      status.textContent =
        error instanceof SyntaxError ? 'The incident JSON could not be read.' : error.message;
    }
  }
}
get('#file').addEventListener('change', (event) => {
  const files = [...event.target.files];
  event.target.value = '';
  void importFiles(files);
});
const drop = get('#drop');
drop.addEventListener('dragover', (event) => {
  event.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (event) => {
  event.preventDefault();
  drop.classList.remove('over');
  void importFiles([...event.dataTransfer.files]);
});

mode.addEventListener('change', () => {
  get('#mode-note').textContent =
    mode.value === 'llm'
      ? 'Running sends the selected incident to your configured model provider.'
      : 'Local rules identify causes. An embedding model retrieves related evidence.';
  resetChat();
  resetReport();
});
runButton.addEventListener('click', run);
exportButton.addEventListener('click', () => exportMarkdown(selected, lastReport));
new ResizeObserver(() => drawChart(canvas, selected?.series)).observe(canvas);

try {
  const data = await (await request('/api/cases')).json();
  for (const incident of data.cases) {
    get('#case-list').append(caseButton(incident));
  }
  get('#import').disabled = false;
  if (data.model) {
    mode.add(new Option('LLM · ' + data.model, 'llm'));
    if (data.localModel) {
      mode.value = 'llm';
      get('#mode-note').textContent =
        'The local language model answers using records from this incident.';
    }
  } else {
    const unavailable = new Option('LLM · setup needed', 'llm');
    unavailable.disabled = true;
    mode.add(unavailable);
  }
  selectCase(data.cases[0]);
} catch (error) {
  const message = get('#load-error');
  message.textContent = error.message;
  message.hidden = false;
}
