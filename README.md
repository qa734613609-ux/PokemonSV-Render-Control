# Pokemon SV Render Control

这是 Render 版《宝可梦 朱/紫》自动控制工具。

它的结构是：

```text
浏览器控制台 -> Render Web 服务 -> 本地 Windows agent -> Switch
```

Render 负责网页、任务队列和日志。本地 Windows agent 负责真正执行按键，因为 Switch 的 USB 控制板或 sys-botbase 都只能由你本地电脑访问。

## 功能

- Render 网页控制台。
- Token 保护的 API。
- 预设脚本：对话循环、孵蛋移动、太晶团体战确认、连接交换助手、全松开。
- 本地 agent 轮询任务并执行。
- 支持两种本地执行模式：
  - `sysbot`：连接已运行 sys-botbase 的 Switch。
  - `serial`：连接 Arduino Leonardo / Pro Micro 控制板固件。

## 部署到 Render

1. 把本目录上传到 GitHub 仓库。
2. 打开 Render，选择 New -> Blueprint。
3. 选择你的仓库，Render 会读取 `render.yaml`。
4. 部署完成后，在 Render 服务 Environment 里找到 `CONTROL_TOKEN`。
5. 打开 Render 给你的域名，例如：

```text
https://pokemon-sv-render-control.onrender.com
```

6. 在网页里填入 `CONTROL_TOKEN`，点击“保存并刷新”。

Render 免费实例可能会休眠，第一次打开需要等待几十秒。

## 本地 agent：sys-botbase 模式

适合你的 Switch 已经安装并运行 sys-botbase。

编辑 `agent/run-agent.ps1`：

```powershell
$env:RENDER_URL = "https://your-render-service.onrender.com"
$env:CONTROL_TOKEN = "Render 里的 CONTROL_TOKEN"
$env:TARGET = "default"
$env:CONTROL_MODE = "sysbot"
$env:SYSBOT_HOST = "192.168.31.108"
$env:SYSBOT_PORT = "6000"
```

运行：

```powershell
cd agent
powershell.exe -ExecutionPolicy Bypass -File .\run-agent.ps1
```

agent 在线后，网页控制台会显示本地 agent。

## 本地 agent：串口控制板模式

适合没有 sys-botbase，只用 USB 模拟手柄。

硬件建议：

- Arduino Leonardo
- Pro Micro
- 其他 ATmega32U4 且能模拟 USB HID 的板子

固件：

- `firmware/SwitchSerialController/SwitchSerialController.ino`
- 需要安装 `NintendoSwitchControlLibrary`
- 库地址：`https://github.com/lefmarna/NintendoSwitchControlLibrary`

编辑 `agent/run-agent.ps1`：

```powershell
$env:RENDER_URL = "https://your-render-service.onrender.com"
$env:CONTROL_TOKEN = "Render 里的 CONTROL_TOKEN"
$env:TARGET = "default"
$env:CONTROL_MODE = "serial"
$env:SERIAL_PORT = "COM3"
$env:BAUD_RATE = "115200"
```

运行同上。

## 脚本语法

每行一个命令，`#` 或 `//` 后面是注释。

```text
PRESS A 120
WAIT 650
LSTICK 100 0 900
STOP
```

支持：

- `PRESS A 120`
- `WAIT 1000`
- `HOLD ZL 800`
- `DOWN A`
- `UP A`
- `LSTICK 100 0 900`
- `RSTICK 0 -100 500`
- `STOP`
- `RAW ...`
- `LOG 文本`

按键：

```text
A B X Y L R ZL ZR PLUS MINUS HOME CAPTURE
DUP DDOWN DLEFT DRIGHT LCLICK RCLICK
```

中文别名：

```text
确认 确定 取消 返回 上 下 左 右 主页 截图
```

循环次数：

- `1`：执行一次。
- `10`：执行十次。
- `0`：无限循环，直到网页取消任务或本地 agent 关闭。

## 注意

- Render 云端不能直接控制你的 Switch。必须运行本地 agent。
- 联网交换、团体战等流程受网络速度影响，需要调整 `WAIT`。
- 先用循环次数 `1` 测试脚本，确认没问题再增加次数。
- 不要用它做违反游戏服务条款或影响其他玩家体验的自动化。
