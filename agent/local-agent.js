const { setTimeout: sleep } = require('timers/promises');
const net = require('net');

const config = {
  baseUrl: required('RENDER_URL').replace(/\/+$/, ''),
  token: required('CONTROL_TOKEN'),
  agentId: process.env.AGENT_ID || `win-${require('os').hostname()}`,
  target: process.env.TARGET || 'default',
  mode: (process.env.CONTROL_MODE || 'sysbot').toLowerCase(),
  serialPort: process.env.SERIAL_PORT || '',
  baudRate: Number(process.env.BAUD_RATE || 115200),
  sysbotHost: process.env.SYSBOT_HOST || '',
  sysbotPort: Number(process.env.SYSBOT_PORT || 6000)
};

const buttonAliases = new Map(Object.entries({
  A: 'A',
  B: 'B',
  X: 'X',
  Y: 'Y',
  L: 'L',
  R: 'R',
  ZL: 'ZL',
  ZR: 'ZR',
  PLUS: 'PLUS',
  '+': 'PLUS',
  START: 'PLUS',
  MINUS: 'MINUS',
  '-': 'MINUS',
  SELECT: 'MINUS',
  HOME: 'HOME',
  CAPTURE: 'CAPTURE',
  DUP: 'DUP',
  DDOWN: 'DDOWN',
  DLEFT: 'DLEFT',
  DRIGHT: 'DRIGHT',
  UP: 'DUP',
  DOWN: 'DDOWN',
  LEFT: 'DLEFT',
  RIGHT: 'DRIGHT',
  LCLICK: 'LCLICK',
  RCLICK: 'RCLICK',
  确认: 'A',
  确定: 'A',
  取消: 'B',
  返回: 'B',
  上: 'DUP',
  下: 'DDOWN',
  左: 'DLEFT',
  右: 'DRIGHT',
  主页: 'HOME',
  截图: 'CAPTURE'
}));

let transport;

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

async function main() {
  console.log(`[agent] ${config.agentId} target=${config.target} mode=${config.mode}`);
  transport = await createTransport();
  await transport.connect();

  while (true) {
    try {
      const result = await api('/api/agent/poll', {
        method: 'POST',
        body: {
          agentId: config.agentId,
          target: config.target,
          mode: config.mode,
          status: 'online'
        }
      });

      if (result.task) {
        await runTask(result.task);
      } else {
        await sleep(Number(result.waitMs || 1500));
      }
    } catch (error) {
      console.error('[agent] poll error:', error.message);
      await sleep(3000);
    }
  }
}

async function runTask(task) {
  const logs = [];
  const log = (line) => {
    const text = String(line);
    logs.push(text);
    console.log(`[task ${task.id}] ${text}`);
  };

  try {
    const steps = parseScript(task.script);
    log(`start ${task.title || task.id}; steps=${steps.length}; repeat=${task.repeat}; speed=${task.speed}`);
    await updateTask(task.id, 'running', 'started', logs);

    const repeat = Number(task.repeat || 1);
    const speed = Number(task.speed || 100);
    let round = 1;
    while (repeat === 0 || round <= repeat) {
      log(`round ${round}`);
      for (const step of steps) {
        const stop = await shouldStop(task.id);
        if (stop) {
          await transport.stop();
          await updateTask(task.id, 'cancelled', 'cancelled', logs);
          return;
        }
        await executeStep(step, speed, log);
      }
      round += 1;
    }

    await transport.stop();
    await updateTask(task.id, 'done', 'done', logs);
  } catch (error) {
    try {
      await transport.stop();
    } catch {
      // ignore stop failure while reporting original failure
    }
    log(`failed: ${error.message}`);
    await updateTask(task.id, 'failed', error.message, logs);
  }
}

async function executeStep(step, speed, log) {
  switch (step.command) {
    case 'WAIT':
      await sleep(scaleMs(toInt(step.args[0], step.line, '等待时间'), speed));
      return;
    case 'LOG':
      log(step.args.join(' '));
      return;
    case 'RAW':
      await transport.raw(step.args.join(' '));
      log(`RAW ${step.args.join(' ')}`);
      return;
    case 'STOP':
      await transport.stop();
      log('STOP');
      return;
    case 'PRESS': {
      const button = normalizeButton(step.args[0], step.line);
      const ms = scaleMs(step.args[1] ? toInt(step.args[1], step.line, '按下时间') : 120, speed);
      await transport.press(button, ms);
      log(`PRESS ${button} ${ms}`);
      return;
    }
    case 'DOWN': {
      const button = normalizeButton(step.args[0], step.line);
      await transport.down(button);
      log(`DOWN ${button}`);
      return;
    }
    case 'UP': {
      const button = normalizeButton(step.args[0], step.line);
      await transport.up(button);
      log(`UP ${button}`);
      return;
    }
    case 'HOLD': {
      const button = normalizeButton(step.args[0], step.line);
      const ms = scaleMs(toInt(step.args[1], step.line, '保持时间'), speed);
      await transport.down(button);
      await sleep(ms);
      await transport.up(button);
      log(`HOLD ${button} ${ms}`);
      return;
    }
    case 'LSTICK':
    case 'RSTICK': {
      const x = toInt(step.args[0], step.line, '摇杆X');
      const y = toInt(step.args[1], step.line, '摇杆Y');
      const ms = scaleMs(toInt(step.args[2], step.line, '摇杆时间'), speed);
      await transport.stick(step.command, x, y);
      await sleep(ms);
      await transport.stick(step.command, 0, 0);
      log(`${step.command} ${x} ${y} ${ms}`);
      return;
    }
    default:
      throw new Error(`第 ${step.line} 行: 未知命令 ${step.command}`);
  }
}

function parseScript(text) {
  const steps = [];
  const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    const trimmed = stripComment(lines[index]).trim();
    if (!trimmed) {
      continue;
    }
    const parts = splitTokens(trimmed);
    if (!parts.length) {
      continue;
    }
    let command = parts[0].toUpperCase();
    let args = parts.slice(1);
    if (command === 'TAP') command = 'PRESS';
    if (command === 'DELAY') command = 'WAIT';
    if (command === 'STICK') command = 'LSTICK';
    if (!['PRESS', 'WAIT', 'HOLD', 'DOWN', 'UP', 'LSTICK', 'RSTICK', 'RAW', 'LOG', 'STOP'].includes(command)) {
      if (buttonAliases.has(parts[0].toUpperCase()) || buttonAliases.has(parts[0])) {
        command = 'PRESS';
        args = parts;
      } else {
        throw new Error(`第 ${line} 行: 未知命令 ${parts[0]}`);
      }
    }
    validateStep(command, args, line);
    steps.push({ line, command, args });
  }
  return steps;
}

function validateStep(command, args, line) {
  if (command === 'PRESS') {
    if (args.length < 1 || args.length > 2) throw new Error(`第 ${line} 行: PRESS 用法 PRESS A 120`);
    normalizeButton(args[0], line);
    if (args[1]) checkRange(args[1], line, '按下时间', 1, 60000);
    return;
  }
  if (command === 'WAIT') {
    if (args.length !== 1) throw new Error(`第 ${line} 行: WAIT 用法 WAIT 500`);
    checkRange(args[0], line, '等待时间', 1, 3600000);
    return;
  }
  if (command === 'HOLD') {
    if (args.length !== 2) throw new Error(`第 ${line} 行: HOLD 用法 HOLD ZL 1000`);
    normalizeButton(args[0], line);
    checkRange(args[1], line, '保持时间', 1, 3600000);
    return;
  }
  if (command === 'DOWN' || command === 'UP') {
    if (args.length !== 1) throw new Error(`第 ${line} 行: ${command} 需要一个按键`);
    normalizeButton(args[0], line);
    return;
  }
  if (command === 'LSTICK' || command === 'RSTICK') {
    if (args.length !== 3) throw new Error(`第 ${line} 行: ${command} 用法 ${command} 100 0 900`);
    checkRange(args[0], line, '摇杆X', -100, 100);
    checkRange(args[1], line, '摇杆Y', -100, 100);
    checkRange(args[2], line, '摇杆时间', 1, 3600000);
    return;
  }
  if (command === 'RAW' || command === 'LOG') {
    return;
  }
  if (command === 'STOP') {
    if (args.length !== 0) throw new Error(`第 ${line} 行: STOP 不需要参数`);
  }
}

function normalizeButton(value, line) {
  const raw = String(value);
  const mapped = buttonAliases.get(raw.toUpperCase()) || buttonAliases.get(raw);
  if (!mapped) {
    throw new Error(`第 ${line} 行: 未知按键 ${value}`);
  }
  return mapped;
}

function checkRange(value, line, name, min, max) {
  const number = toInt(value, line, name);
  if (number < min || number > max) {
    throw new Error(`第 ${line} 行: ${name} 必须在 ${min} 到 ${max} 之间`);
  }
}

function toInt(value, line, name) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) {
    throw new Error(`第 ${line} 行: ${name} 必须是整数`);
  }
  return number;
}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quote) {
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '#') return line.slice(0, i);
    if (char === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

function splitTokens(line) {
  const result = [];
  let current = '';
  let quote = null;
  for (const char of line) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        result.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current) result.push(current);
  return result;
}

function scaleMs(ms, speed) {
  return Math.max(1, Math.round(ms * 100 / Math.max(1, speed)));
}

async function createTransport() {
  if (config.mode === 'serial') {
    if (!config.serialPort) {
      throw new Error('CONTROL_MODE=serial requires SERIAL_PORT=COMx');
    }
    return new SerialTransport(config.serialPort, config.baudRate);
  }
  if (!config.sysbotHost) {
    throw new Error('CONTROL_MODE=sysbot requires SYSBOT_HOST=Switch IP');
  }
  return new SysBotTransport(config.sysbotHost, config.sysbotPort);
}

class SerialTransport {
  constructor(portName, baudRate) {
    this.portName = portName;
    this.baudRate = baudRate;
    this.port = null;
  }

  async connect() {
    const { SerialPort } = require('serialport');
    const { ReadlineParser } = require('@serialport/parser-readline');
    this.port = new SerialPort({ path: this.portName, baudRate: this.baudRate });
    this.port.pipe(new ReadlineParser({ delimiter: '\n' })).on('data', (line) => {
      console.log(`[serial] ${String(line).trim()}`);
    });
    await new Promise((resolve, reject) => {
      this.port.once('open', resolve);
      this.port.once('error', reject);
    });
    console.log(`[serial] connected ${this.portName} @ ${this.baudRate}`);
  }

  async raw(line) {
    await this.write(line);
  }

  async press(button, ms) {
    await this.write(`PRESS ${button} ${ms}`);
  }

  async down(button) {
    await this.write(`DOWN ${button}`);
  }

  async up(button) {
    await this.write(`UP ${button}`);
  }

  async stick(stick, x, y) {
    await this.write(`${stick} ${x} ${y}`);
  }

  async stop() {
    await this.write('STOP');
  }

  async write(line) {
    await new Promise((resolve, reject) => {
      this.port.write(`${line}\n`, (error) => {
        if (error) reject(error);
        else this.port.drain(resolve);
      });
    });
  }
}

class SysBotTransport {
  constructor(host, port) {
    this.host = host;
    this.port = port;
    this.socket = null;
  }

  async connect() {
    this.socket = net.createConnection({ host: this.host, port: this.port });
    await new Promise((resolve, reject) => {
      this.socket.once('connect', resolve);
      this.socket.once('error', reject);
    });
    this.socket.on('error', (error) => console.error('[sysbot]', error.message));
    console.log(`[sysbot] connected ${this.host}:${this.port}`);
  }

  async raw(line) {
    await this.write(line);
  }

  async press(button, ms) {
    const mapped = mapSysBotButton(button);
    await this.write(`press ${mapped}`);
    await sleep(ms);
    await this.write(`release ${mapped}`);
  }

  async down(button) {
    await this.write(`press ${mapSysBotButton(button)}`);
  }

  async up(button) {
    await this.write(`release ${mapSysBotButton(button)}`);
  }

  async stick(stick, x, y) {
    const side = stick === 'RSTICK' ? 'RIGHT' : 'LEFT';
    await this.write(`setStick ${side} ${percentToSysBotAxis(x)} ${percentToSysBotAxis(y)}`);
  }

  async stop() {
    const buttons = ['A', 'B', 'X', 'Y', 'L', 'R', 'ZL', 'ZR', 'PLUS', 'MINUS', 'LSTICK', 'RSTICK', 'DUP', 'DDOWN', 'DLEFT', 'DRIGHT', 'HOME', 'CAPTURE'];
    for (const button of buttons) {
      await this.write(`release ${button}`);
    }
    await this.write('setStick LEFT 0 0');
    await this.write('setStick RIGHT 0 0');
  }

  async write(line) {
    await new Promise((resolve, reject) => {
      this.socket.write(`${line}\r\n`, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }
}

function mapSysBotButton(button) {
  if (button === 'LCLICK') return 'LSTICK';
  if (button === 'RCLICK') return 'RSTICK';
  return button;
}

function percentToSysBotAxis(value) {
  const clamped = Math.max(-100, Math.min(100, Number(value)));
  const max = clamped < 0 ? 0x8000 : 0x7fff;
  return Math.trunc(clamped * max / 100);
}

async function updateTask(id, status, message, log) {
  await api(`/api/agent/tasks/${encodeURIComponent(id)}/update`, {
    method: 'POST',
    body: { status, message, log: log.splice(0, log.length) }
  });
}

async function shouldStop(id) {
  const result = await api(`/api/agent/tasks/${encodeURIComponent(id)}/should-stop`, { method: 'POST' });
  return Boolean(result.stop);
}

async function api(route, options = {}) {
  const response = await fetch(`${config.baseUrl}${route}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${config.token}`,
      'Content-Type': 'application/json'
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || response.statusText);
  }
  return data;
}

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable ${name}`);
  }
  return value;
}
