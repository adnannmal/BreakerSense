param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend=(Join-Path $PSScriptRoot '..\..\Backend')
)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskJson=Join-Path $taskFirmware '.pio\libdeps\esp32dev\ArduinoJson\src'
if (!(Test-Path -LiteralPath $taskJson)) { $taskJson=Join-Path $taskFirmware '.pio\libdeps\esp32dev_dual_demo\ArduinoJson\src' }
if (!(Test-Path -LiteralPath $taskJson)) { throw 'Build a firmware profile first to install ArduinoJson' }
$taskPrefix=@()
if ([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig') { $taskPrefix=@('c++','-target','x86_64-windows-gnu') }
$taskExe=Join-Path $PSScriptRoot 'dual_demo_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' "-I$taskFirmware\include" "-I$taskJson" (Join-Path $PSScriptRoot 'dual_demo_test.cpp') '-o' $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Dual-demo test compilation failed' }
$taskPackets=& $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Dual-demo assertions failed' }
$taskFixtures=Join-Path $PSScriptRoot 'dual_demo_fixtures.json'
[IO.File]::WriteAllLines($taskFixtures,[string[]]$taskPackets,[Text.UTF8Encoding]::new($false))
& node (Join-Path $PSScriptRoot 'dual_command_contract.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixtures
if ($LASTEXITCODE -ne 0) { throw 'Dual-demo disposable backend contract failed' }


$taskButtonExe=Join-Path $PSScriptRoot 'demo_arm_button_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' "-I$taskFirmware\include" (Join-Path $PSScriptRoot 'demo_arm_button_test.cpp') '-o' $taskButtonExe
if ($LASTEXITCODE -ne 0) { throw 'Button test compilation failed' }
& $taskButtonExe
if ($LASTEXITCODE -ne 0) { throw 'Button tests failed' }


$taskWifiExe=Join-Path $PSScriptRoot 'wifi_fallback_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' "-I$taskFirmware\include" (Join-Path $PSScriptRoot 'wifi_fallback_test.cpp') '-o' $taskWifiExe
if ($LASTEXITCODE -ne 0) { throw 'Wi-Fi fallback test compilation failed' }
& $taskWifiExe
if ($LASTEXITCODE -ne 0) { throw 'Wi-Fi fallback tests failed' }
