export const localProvider = {
  base: 'http://127.0.0.1:18173/v1',
  model: 'traceroom-qwen'
};

export function modelConfig(env = process.env) {
  if (!env.OPENAI_API_KEY && !env.OPENAI_BASE_URL) {
    return null;
  }
  return {
    key: env.OPENAI_API_KEY,
    base: (env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: env.OPENAI_MODEL || 'gpt-4.1-mini'
  };
}

export async function requestCompletion(config, body, signal, transport) {
  const response = await transport(config.base + '/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    headers: {
      'Content-Type': 'application/json',
      ...(config.key ? { Authorization: 'Bearer ' + config.key } : {})
    },
    body: JSON.stringify({ model: config.model, ...body })
  });
  if (!response.ok) {
    throw new Error('Model provider returned HTTP ' + response.status + '.');
  }
  const payload = await response.json();
  const message = payload.choices?.[0]?.message;
  if (!message) {
    throw new Error('Model provider returned an empty response.');
  }
  if (message.refusal) {
    throw new Error('The model declined the request.');
  }
  return message;
}
