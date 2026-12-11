param(
 [Parameter(Mandatory=$true)][string]$Compiler,
 [string]$ArduinoJson=(Join-Path $PSScriptRoot '..\.pio\libdeps\esp32dev_remote_control_local\ArduinoJson\src')
)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskPrefix=@()
if([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig'){$taskPrefix=@('c++','-target','x86_64-windows-gnu')}
$taskExe=Join-Path $PSScriptRoot 'remote_control_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' '-DBREAKER_REMOTE_CONTROL=1' '-DBREAKER_LOCAL_PROTECTION=1' '-DBREAKER_FAULT_REPORTING=1' '-DBREAKER_REPORT_PARKED_CHANNEL2=1' '-DBREAKER_ENABLE_SECOND_PZEM=1' "-I$taskFirmware\include" "-I$ArduinoJson" (Join-Path $PSScriptRoot 'remote_control_test.cpp') '-o' $taskExe
if($LASTEXITCODE -ne 0){throw 'Remote-control tests did not compile'}
& $taskExe
if($LASTEXITCODE -ne 0){throw 'Remote-control assertions failed'}
