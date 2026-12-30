import { answerQuestion } from './chat.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { cases, publicCase } from './cases.mjs';
import { modelConfig, localProvider } from './provider.mjs';
import { investigate } from './agent.mjs';
import { evaluate } from './evaluate.mjs';
import { challengeCases } from './challenges.mjs';
import { InputError, maxInputBytes, parseIncident } from './incident-input.mjs';
import { rankEvidence } from './retrieval.mjs';

const staticFiles = new Map([
  ['/', ['public/index.html', 'text/html']],
  ['/style.css', ['public/style.css', 'text/css']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/incident-input.mjs', ['incident-input.mjs', 'text/javascript']],
  ['/sampling.mjs', ['sampling.mjs', 'text/javascript']],
  ['/signals.mjs', ['signals.mjs', 'text/javascript']],
  ['/example.json', ['examples/incident.json', 'application/json']]
]);
for (const view of ['dom', 'evidence', 'evaluation', 'latency', 'report', 'uploads']) {
  const path = '/ui/' + view + '.js';
  staticFiles.set(path, ['public' + path, 'text/javascript']);
}

const evaluationResults = new Map();
function getEvaluation(suite) {
  const name = suite === 'challenge' ? 'challenge' : 'development';
  if (!evaluationResults.has(name)) {
    const incidents = name === 'challenge' ? challengeCases() : cases;
    evaluationResults.set(
      name,
      evaluate('offline', {}, incidents).catch((error) => {
        evaluationResults.delete(name);
        throw error;
      })
    );
  }
  return evaluationResults.get(name);
}

async function readJson(request, limit = maxInputBytes) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new InputError('Send the incident as application/json.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      throw new InputError('The JSON request exceeds its size limit.');
    }
    chunks.push(chunk);
  }
  let input;
  try {
    input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new InputError('The incident file must contain valid JSON.');
  }
  return input;
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function streamInvestigation(response, incident, mode, config, signal) {
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
  response.flushHeaders();
  const send = (type, value) => {
    if (!response.destroyed) {
      response.write(JSON.stringify({ type, value }) + '\n');
    }
  };
  try {
    const result = await investigate(incident, {
      mode,
      config,
      signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
      emit: (step) => send('step', step)
    });
    send('report', result);
  } catch (error) {
    send(
      'error',
      mode === 'llm' && error instanceof TypeError
        ? 'Could not reach the model provider. Verify the configured endpoint.'
        : error.message
    );
  }
  response.end();
}

export function createApp(config = modelConfig()) {
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'"
    );
    try {
      const host = request.headers.host || '';
      if (!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(host)) {
        return json(response, 403, { error: 'Use the local TraceRoom address.' });
      }
      const url = new URL(request.url, 'http://localhost');
      if (['GET', 'HEAD'].includes(request.method) && staticFiles.has(url.pathname)) {
        const [file, type] = staticFiles.get(url.pathname);
        const content = await readFile(new URL(file, import.meta.url));
        if (url.pathname === '/example.json') {
          response.setHeader(
            'Content-Disposition',
            'attachment; filename="traceroom-example.json"'
          );
        }
        response.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
        response.end(content);
      } else if (request.method === 'GET' && url.pathname === '/api/cases') {
        json(response, 200, {
          cases: cases.map((incident) => ({
            ...publicCase(incident),
            evidence: incident.evidence
          })),
          model: config?.model ?? null,
          localModel: config?.base === localProvider.base
        });
      } else if (request.method === 'GET' && url.pathname === '/api/evaluation') {
        json(response, 200, await getEvaluation(url.searchParams.get('suite')));
      } else if (
        request.method === 'POST' &&
        ['/api/investigate', '/api/search', '/api/chat'].includes(url.pathname)
      ) {
        if (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) {
          return json(response, 403, { error: 'Open the app directly to run an investigation.' });
        }
        const chat =
          url.pathname === '/api/chat' ? await readJson(request, maxInputBytes + 32768) : null;
        if (url.pathname === '/api/chat' && (!chat || typeof chat !== 'object')) {
          throw new InputError('Send a chat question.');
        }
        const incident =
          url.searchParams.get('case') === 'custom'
            ? parseIncident(chat ? chat.incident : await readJson(request))
            : cases.find((item) => item.id === url.searchParams.get('case'));
        const mode = url.searchParams.get('mode') ?? 'offline';
        if (!incident || !['offline', 'llm'].includes(mode) || (mode === 'llm' && !config)) {
          return json(response, 400, {
            error: 'Choose a valid incident and available investigation mode.'
          });
        }
        if (url.pathname === '/api/search') {
          const query = url.searchParams.get('q')?.trim();
          if (!query || query.length > 300) {
            throw new InputError('Enter a search of 1–300 characters.');
          }
          return json(response, 200, {
            matches: rankEvidence(query, incident.evidence).slice(0, 3)
          });
        }
        const controller = new AbortController();
        response.on('close', () => controller.abort());
        if (chat) {
          try {
            const reply = await answerQuestion(incident, chat, {
              mode,
              config,
              signal: controller.signal
            });
            return json(response, 200, reply);
          } catch (error) {
            if (error instanceof InputError) {
              throw error;
            }
            return json(response, 502, {
              error: 'Chat could not complete this answer. ' + error.message
            });
          }
        }
        await streamInvestigation(response, incident, mode, config, controller.signal);
      } else {
        json(response, 404, { error: 'Page not found.' });
      }
    } catch (error) {
      if (error instanceof InputError) {
        return json(response, 400, { error: error.message });
      }
      console.error(error.message);
      if (!response.headersSent) {
        json(response, 500, { error: 'The server could not complete the request.' });
      } else {
        response.end();
      }
    }
  });
}

export function startServer(config = modelConfig()) {
  const app = createApp(config);
  app.once('error', (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? 'The configured port is already in use. Set PORT to choose another.'
        : error.message
    );
    process.exitCode = 1;
  });
  app.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', function () {
    console.log('TraceRoom is running at http://127.0.0.1:' + this.address().port);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer();
}
