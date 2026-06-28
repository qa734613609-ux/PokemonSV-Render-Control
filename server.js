const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const port = Number(process.env.PORT || 3000);
const controlToken = process.env.CONTROL_TOKEN || 'dev-token';
const dataDir = process.env.DATA_DIR || path.join(__dirname, 'data');
const dbPath = path.join(dataDir, 'state.json');

const presets = [
  {
    id: 'dialog-loop',
    name: '对话/领取循环',
    description: '已经站在 NPC、道具或确认按钮前时，重复按 A。',
    script: 'PRESS A 120\nWAIT 650\n'
  },
  {
    id: 'egg-ride-loop',
    name: '孵蛋移动循环',
    description: '在开阔区域让角色绕圈移动，适合孵蛋。需要先手动调整好位置。',
    script: 'LSTICK 100 0 900\nLSTICK 0 100 900\nLSTICK -100 0 900\nLSTICK 0 -100 900\nWAIT 120\n'
  },
  {
    id: 'raid-confirm-helper',
    name: '太晶团体战确认',
    description: '只做确认和等待，不识别画面。网络慢时请加长 WAIT。',
    script: 'PRESS A 120\nWAIT 2500\nPRESS A 120\nWAIT 3500\nPRESS B 120\nWAIT 1200\n'
  },
  {
    id: 'link-trade-helper',
    name: '连接交换等待助手',
    description: '建议手动输入密码后，从开始搜索前运行。',
    script: 'PRESS A 120\nWAIT 15000\nPRESS A 120\nWAIT 3000\nPRESS A 120\nWAIT 35000\n'
  },
  {
    id: 'stop-release',
    name: '全松开',
    description: '松开所有按键并让摇杆回中。',
    script: 'STOP\nWAIT 1000\n'
  }
];

fs.mkdirSync(dataDir, { recursive: true });

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, now: new Date().toISOString() });
});

app.get('/api/presets', requireAuth, (req, res) => {
  res.json({ presets });
});

app.get('/api/tasks', requireAuth, (req, res) => {
  const state = loadState();
  res.json({ tasks: state.tasks.slice(0, 100), agents: state.agents });
});

app.post('/api/tasks', requireAuth, (req, res) => {
  const body = req.body || {};
  const script = String(body.script || '').trim();
  const repeat = clampInt(body.repeat, 0, 999999, 1);
  const speed = clampInt(body.speed, 25, 300, 100);
  const target = sanitizeText(body.target || 'default', 64);
  const title = sanitizeText(body.title || '手动脚本', 80);

  if (!script) {
    res.status(400).json({ error: 'script is required' });
    return;
  }

  const task = {
    id: createId(),
    title,
    target,
    script,
    repeat,
    speed,
    status: 'queued',
    createdAt: new Date().toISOString(),
    startedAt: null,
    finishedAt: null,
    claimedBy: null,
    message: '',
    log: []
  };

  const state = loadState();
  state.tasks.unshift(task);
  trimState(state);
  saveState(state);
  res.status(201).json({ task });
});

app.post('/api/tasks/:id/cancel', requireAuth, (req, res) => {
  const state = loadState();
  const task = state.tasks.find((item) => item.id === req.params.id);
  if (!task) {
    res.status(404).json({ error: 'task not found' });
    return;
  }
  if (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled') {
    res.json({ task });
    return;
  }
  task.status = 'cancelled';
  task.finishedAt = new Date().toISOString();
  task.message = 'cancelled by dashboard';
  pushLog(task, 'cancelled by dashboard');
  saveState(state);
  res.json({ task });
});

app.post('/api/agent/poll', requireAuth, (req, res) => {
  const body = req.body || {};
  const agentId = sanitizeText(body.agentId || 'agent', 64);
  const target = sanitizeText(body.target || 'default', 64);

  const state = loadState();
  state.agents[agentId] = {
    target,
    mode: sanitizeText(body.mode || '', 40),
    status: sanitizeText(body.status || 'online', 80),
    lastSeenAt: new Date().toISOString()
  };

  const running = state.tasks.find((task) => task.claimedBy === agentId && task.status === 'running');
  if (running) {
    saveState(state);
    res.json({ task: null, waitMs: 1500 });
    return;
  }

  const task = state.tasks
    .slice()
    .reverse()
    .find((item) => item.status === 'queued' && (item.target === target || item.target === 'all'));

  if (!task) {
    saveState(state);
    res.json({ task: null, waitMs: 1500 });
    return;
  }

  task.status = 'running';
  task.startedAt = new Date().toISOString();
  task.claimedBy = agentId;
  task.message = 'claimed by ' + agentId;
  pushLog(task, 'claimed by ' + agentId);
  saveState(state);
  res.json({ task, waitMs: 200 });
});

app.post('/api/agent/tasks/:id/update', requireAuth, (req, res) => {
  const body = req.body || {};
  const state = loadState();
  const task = state.tasks.find((item) => item.id === req.params.id);
  if (!task) {
    res.status(404).json({ error: 'task not found' });
    return;
  }

  const status = sanitizeText(body.status || task.status, 32);
  if (['queued', 'running', 'done', 'failed', 'cancelled'].includes(status)) {
    task.status = status;
  }
  if (body.message) {
    task.message = sanitizeText(body.message, 240);
    pushLog(task, task.message);
  }
  if (Array.isArray(body.log)) {
    for (const line of body.log.slice(-20)) {
      pushLog(task, sanitizeText(line, 300));
    }
  }
  if (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled') {
    task.finishedAt = task.finishedAt || new Date().toISOString();
  }

  saveState(state);
  res.json({ task });
});

app.post('/api/agent/tasks/:id/should-stop', requireAuth, (req, res) => {
  const state = loadState();
  const task = state.tasks.find((item) => item.id === req.params.id);
  res.json({ stop: !task || task.status === 'cancelled' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'not found' });
});

app.listen(port, () => {
  console.log(`Pokemon SV Render Control listening on ${port}`);
});

function requireAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.get('x-control-token') || '');
  if (!safeEqual(token, controlToken)) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }
  next();
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) {
    return false;
  }
  return crypto.timingSafeEqual(left, right);
}

function loadState() {
  try {
    const raw = fs.readFileSync(dbPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      agents: parsed.agents && typeof parsed.agents === 'object' ? parsed.agents : {}
    };
  } catch {
    return { tasks: [], agents: {} };
  }
}

function saveState(state) {
  trimState(state);
  fs.writeFileSync(dbPath, JSON.stringify(state, null, 2), 'utf8');
}

function trimState(state) {
  state.tasks = state.tasks.slice(0, 200);
  for (const task of state.tasks) {
    if (!Array.isArray(task.log)) {
      task.log = [];
    }
    task.log = task.log.slice(-80);
  }
}

function pushLog(task, line) {
  task.log = Array.isArray(task.log) ? task.log : [];
  task.log.push({
    at: new Date().toISOString(),
    line
  });
  task.log = task.log.slice(-80);
}

function createId() {
  return 'task_' + Date.now().toString(36) + '_' + crypto.randomBytes(4).toString('hex');
}

function clampInt(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, number));
}

function sanitizeText(value, maxLength) {
  return String(value || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, maxLength);
}
