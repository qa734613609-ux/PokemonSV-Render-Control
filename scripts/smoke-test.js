const { spawn } = require('child_process');

const port = 3111;
const token = 'test-token';
const child = spawn(process.execPath, ['server.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    CONTROL_TOKEN: token,
    DATA_DIR: `${process.cwd()}\\data-smoke`
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

let output = '';
child.stdout.on('data', (chunk) => {
  output += chunk.toString();
});
child.stderr.on('data', (chunk) => {
  output += chunk.toString();
});

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  child.kill();
});

async function main() {
  await waitForServer();
  const headers = { Authorization: `Bearer ${token}` };
  const health = await request('/api/health');
  const presets = await request('/api/presets', { headers });
  const created = await request('/api/tasks', {
    method: 'POST',
    headers,
    body: {
      title: 'smoke',
      target: 'default',
      repeat: 1,
      speed: 100,
      script: 'PRESS A 120\nWAIT 100\n'
    }
  });
  const poll = await request('/api/agent/poll', {
    method: 'POST',
    headers,
    body: {
      agentId: 'smoke-agent',
      target: 'default',
      mode: 'sysbot',
      status: 'online'
    }
  });
  if (!health.ok || presets.presets.length < 1 || created.task.status !== 'queued' || poll.task.status !== 'running') {
    throw new Error('smoke test assertion failed');
  }
  console.log(`ok presets=${presets.presets.length} task=${poll.task.id}`);
}

async function waitForServer() {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    if (child.exitCode != null) {
      throw new Error(`server exited early: ${output}`);
    }
    try {
      await request('/api/health');
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`server did not start: ${output}`);
}

async function request(path, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.headers || {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || response.statusText);
  }
  return data;
}
