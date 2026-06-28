const state = {
  presets: [],
  tasks: [],
  agents: {}
};

const els = {
  status: document.getElementById('connectionStatus'),
  token: document.getElementById('tokenInput'),
  target: document.getElementById('targetInput'),
  saveToken: document.getElementById('saveTokenButton'),
  preset: document.getElementById('presetSelect'),
  presetCount: document.getElementById('presetCount'),
  repeat: document.getElementById('repeatInput'),
  speed: document.getElementById('speedInput'),
  title: document.getElementById('titleInput'),
  script: document.getElementById('scriptInput'),
  form: document.getElementById('taskForm'),
  stop: document.getElementById('stopButton'),
  refresh: document.getElementById('refreshButton'),
  agents: document.getElementById('agents'),
  tasks: document.getElementById('tasks'),
  taskCount: document.getElementById('taskCount')
};

init();

function init() {
  els.token.value = localStorage.getItem('controlToken') || '';
  els.target.value = localStorage.getItem('controlTarget') || 'default';
  els.saveToken.addEventListener('click', saveSettings);
  els.refresh.addEventListener('click', refreshAll);
  els.preset.addEventListener('change', applyPreset);
  els.form.addEventListener('submit', submitTask);
  els.stop.addEventListener('click', submitStop);
  refreshAll();
  setInterval(refreshAll, 3000);
}

function saveSettings() {
  localStorage.setItem('controlToken', els.token.value.trim());
  localStorage.setItem('controlTarget', els.target.value.trim() || 'default');
  refreshAll();
}

async function refreshAll() {
  if (!token()) {
    setStatus('需要 Token', 'err');
    return;
  }
  try {
    const [presets, tasks] = await Promise.all([
      api('/api/presets'),
      api('/api/tasks')
    ]);
    state.presets = presets.presets || [];
    state.tasks = tasks.tasks || [];
    state.agents = tasks.agents || {};
    renderPresets();
    renderAgents();
    renderTasks();
    setStatus('已连接', 'ok');
  } catch (error) {
    setStatus(error.message, 'err');
  }
}

function renderPresets() {
  if (els.preset.options.length === state.presets.length) {
    return;
  }
  els.preset.innerHTML = '';
  for (const preset of state.presets) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = preset.name;
    els.preset.appendChild(option);
  }
  els.presetCount.textContent = `${state.presets.length} 个预设`;
  applyPreset();
}

function applyPreset() {
  const preset = state.presets.find((item) => item.id === els.preset.value);
  if (!preset) {
    return;
  }
  els.title.value = preset.name;
  els.script.value = preset.script;
}

function renderAgents() {
  const entries = Object.entries(state.agents);
  els.agents.innerHTML = '';
  if (!entries.length) {
    els.agents.appendChild(empty('没有在线 agent。先在本地运行 agent/run-agent.ps1。'));
    return;
  }
  for (const [id, agent] of entries) {
    const item = document.createElement('article');
    item.className = 'agent';
    item.innerHTML = `
      <div class="agent-title">
        <span>${escapeHtml(id)}</span>
        <span class="badge running">${escapeHtml(agent.status || 'online')}</span>
      </div>
      <div class="meta">目标: ${escapeHtml(agent.target || '-')}; 模式: ${escapeHtml(agent.mode || '-')}</div>
      <div class="meta">最后在线: ${formatTime(agent.lastSeenAt)}</div>
    `;
    els.agents.appendChild(item);
  }
}

function renderTasks() {
  els.tasks.innerHTML = '';
  els.taskCount.textContent = `${state.tasks.length} 个任务`;
  if (!state.tasks.length) {
    els.tasks.appendChild(empty('任务队列为空。'));
    return;
  }
  for (const task of state.tasks) {
    const item = document.createElement('article');
    item.className = 'task';
    const log = (task.log || []).slice(-6).map((entry) => `[${formatTime(entry.at)}] ${entry.line}`).join('\n');
    item.innerHTML = `
      <div class="task-title">
        <span>${escapeHtml(task.title || task.id)}</span>
        <span class="badge ${escapeHtml(task.status)}">${escapeHtml(task.status)}</span>
      </div>
      <div class="meta">目标: ${escapeHtml(task.target)}; 循环: ${task.repeat}; 速度: ${task.speed}%; Agent: ${escapeHtml(task.claimedBy || '-')}</div>
      <div class="meta">创建: ${formatTime(task.createdAt)}; ${escapeHtml(task.message || '')}</div>
      <pre>${escapeHtml(log || task.script || '')}</pre>
    `;
    if (task.status === 'queued' || task.status === 'running') {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '取消';
      button.addEventListener('click', () => cancelTask(task.id));
      item.appendChild(button);
    }
    els.tasks.appendChild(item);
  }
}

async function submitTask(event) {
  event.preventDefault();
  saveSettings();
  const body = {
    title: els.title.value.trim() || '手动脚本',
    target: els.target.value.trim() || 'default',
    repeat: Number(els.repeat.value || 1),
    speed: Number(els.speed.value || 100),
    script: els.script.value
  };
  await api('/api/tasks', { method: 'POST', body });
  await refreshAll();
}

async function submitStop() {
  saveSettings();
  await api('/api/tasks', {
    method: 'POST',
    body: {
      title: '全松开',
      target: els.target.value.trim() || 'default',
      repeat: 1,
      speed: 100,
      script: 'STOP\nWAIT 1000\n'
    }
  });
  await refreshAll();
}

async function cancelTask(id) {
  await api(`/api/tasks/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  await refreshAll();
}

async function api(url, options = {}) {
  const init = {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${token()}`
    }
  };
  if (options.body) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(url, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || response.statusText);
  }
  return data;
}

function token() {
  return els.token.value.trim();
}

function setStatus(text, kind) {
  els.status.textContent = text;
  els.status.className = `status ${kind || ''}`;
}

function empty(text) {
  const node = document.createElement('div');
  node.className = 'empty';
  node.textContent = text;
  return node;
}

function formatTime(value) {
  if (!value) {
    return '-';
  }
  return new Date(value).toLocaleString('zh-CN');
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
