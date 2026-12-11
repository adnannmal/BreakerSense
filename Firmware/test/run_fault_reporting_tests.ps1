param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend=(Join-Path $PSScriptRoot '..\..\Backend'),
    [string]$ArduinoJson=(Join-Path $PSScriptRoot '..\.pio\libdeps\esp32dev_dual_fault\ArduinoJson\src')
)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskPrefix=@()
if([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig'){$taskPrefix=@('c++','-target','x86_64-windows-gnu')}
$taskExe=Join-Path $PSScriptRoot 'fault_reporting_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' '-DBREAKER_FAULT_REPORTING=1' '-DBREAKER_REPORT_PARKED_CHANNEL2=1' '-DBREAKER_ENABLE_SECOND_PZEM=1' "-I$taskFirmware\include" "-I$ArduinoJson" (Join-Path $PSScriptRoot 'fault_reporting_test.cpp') '-o' $taskExe
if($LASTEXITCODE -ne 0){throw 'Fault-reporting test compilation failed'}
$taskPackets=& $taskExe
if($LASTEXITCODE -ne 0){throw 'Fault-reporting assertions failed'}
$taskFixtures=Join-Path $PSScriptRoot 'fault_reporting_fixtures.json'
[IO.File]::WriteAllLines($taskFixtures,[string[]]$taskPackets,[Text.UTF8Encoding]::new($false))
& node (Join-Path $PSScriptRoot 'fault_event_contract.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixtures
if($LASTEXITCODE -ne 0){throw 'Fault-reporting disposable backend contract failed'}
