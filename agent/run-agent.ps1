$ErrorActionPreference = "Stop"

# Fill these values before running.
$env:RENDER_URL = "https://your-render-service.onrender.com"
$env:CONTROL_TOKEN = "paste-your-render-control-token"
$env:AGENT_ID = "$env:COMPUTERNAME-sv"
$env:TARGET = "default"

# sysbot mode talks to a Switch already running sys-botbase.
$env:CONTROL_MODE = "sysbot"
$env:SYSBOT_HOST = "192.168.31.108"
$env:SYSBOT_PORT = "6000"

# serial mode talks to the Arduino/Pro Micro firmware in ../firmware.
# $env:CONTROL_MODE = "serial"
# $env:SERIAL_PORT = "COM3"
# $env:BAUD_RATE = "115200"

Push-Location $PSScriptRoot
try {
  npm.cmd install
  if ($env:CONTROL_MODE -eq "serial") {
    npm.cmd run install:serial
  }
  npm.cmd start
} finally {
  Pop-Location
}
