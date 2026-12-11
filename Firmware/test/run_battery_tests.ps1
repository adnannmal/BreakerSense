param([Parameter(Mandatory=$true)][string]$Compiler)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskJson=Join-Path $taskFirmware '.pio\libdeps\esp32dev\ArduinoJson\src'
if (!(Test-Path -LiteralPath $taskJson)) { $taskJson=Join-Path $taskFirmware '.pio\libdeps\esp32dev_dual_demo\ArduinoJson\src' }
if (!(Test-Path -LiteralPath $taskJson)) { throw 'Build esp32dev with PlatformIO first to install ArduinoJson.' }
foreach ($taskName in @('battery_monitor_test','reliability_test','protocol_test','oled_pages_test','dual_demo_test','demo_arm_button_test','wifi_fallback_test','fault_reporting_test')) {
  $taskExe=Join-Path $PSScriptRoot "$taskName.exe"
  $taskFlags=@()
  if($taskName -eq 'fault_reporting_test') { $taskFlags=@('-DBREAKER_FAULT_REPORTING=1','-DBREAKER_REPORT_PARKED_CHANNEL2=1','-DBREAKER_ENABLE_SECOND_PZEM=1') }
  & $Compiler c++ '-target' 'x86_64-windows-gnu' '-std=c++11' '-Wall' '-Wextra' '-Werror' @taskFlags "-I$taskFirmware\include" "-I$taskJson" (Join-Path $PSScriptRoot "$taskName.cpp") '-o' $taskExe
  if($LASTEXITCODE -ne 0){throw "$taskName compile failed"}
  & $taskExe
  if($LASTEXITCODE -ne 0){throw "$taskName failed"}
}
