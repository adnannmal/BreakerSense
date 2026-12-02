param(
    [Parameter(Mandatory=$true)][string]$Compiler,
    [string]$Backend=(Join-Path $PSScriptRoot '..\..\Backend')
)
$ErrorActionPreference='Stop'
$taskFirmware=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$taskJsonInclude=Join-Path $taskFirmware '.pio\libdeps\esp32dev\ArduinoJson\src'
if (!(Test-Path -LiteralPath $taskJsonInclude)) { $taskJsonInclude=Join-Path $taskFirmware '.pio\libdeps\esp32dev_two_pzem\ArduinoJson\src' }
if (!(Test-Path -LiteralPath $taskJsonInclude)) { throw 'Build the firmware profile first to install ArduinoJson' }
$taskPrefix=@()
if ([IO.Path]::GetFileNameWithoutExtension($Compiler) -eq 'zig') { $taskPrefix=@('c++','-target','x86_64-windows-gnu') }
$taskExe=Join-Path $PSScriptRoot 'two_pzem_test.exe'
& $Compiler @taskPrefix '-std=c++11' '-Wall' '-Wextra' '-Werror' '-DBREAKER_REPORT_PARKED_CHANNEL2=1' '-DBREAKER_ENABLE_SECOND_PZEM=1' "-I$taskFirmware\include" "-I$taskJsonInclude" (Join-Path $PSScriptRoot 'two_pzem_test.cpp') '-o' $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Two-meter protocol/sampling/OLED compilation failed' }
$taskPackets=& $taskExe
if ($LASTEXITCODE -ne 0) { throw 'Two-meter protocol/sampling/OLED assertions failed' }
$taskFixturePath=Join-Path $PSScriptRoot 'two_pzem_protocol_fixtures.json'
[IO.File]::WriteAllLines($taskFixturePath,[string[]]$taskPackets,[Text.UTF8Encoding]::new($false))
& node (Join-Path $PSScriptRoot 'two_pzem_backend_contract.cjs') ([IO.Path]::GetFullPath($Backend)) $taskFixturePath
if ($LASTEXITCODE -ne 0) { throw 'Two-meter backend contract failed' }
