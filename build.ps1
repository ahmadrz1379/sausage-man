# Windows build. -Test builds sausage-man-test.exe with the smoke-test hook.
param([switch]$Test)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
New-Item -ItemType Directory -Force "$root\build" | Out-Null

# one self-contained page: scripts are inlined into ui.html
$utf8 = New-Object Text.UTF8Encoding $false
$js = ('core.js', 'sandbox.js', 'app.js' | ForEach-Object { [IO.File]::ReadAllText("$root\src\$_", $utf8) }) -join "`n"
$page = [IO.File]::ReadAllText("$root\src\ui.html", $utf8).Replace('<!--SCRIPTS-->', "<script>`n$js`n</script>")
[IO.File]::WriteAllText("$root\build\ui.html", $page, $utf8)
Copy-Item "$root\src\app.rc", "$root\src\app.ico" "$root\build"

$name = if ($Test) { 'sausage-man-test' } else { 'sausage-man' }
$define = if ($Test) { '/DSAUSAGE_TEST' } else { '' }
$include = "/I`"$root\deps\webview\webview-master\core\include`" /I`"$root\deps\webview2\build\native\include`""
$bat = @"
@set "PATH=%PATH%;%ProgramFiles(x86)%\Microsoft Visual Studio\Installer"
@call "$vs\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
@cd /d "$root\build"
rc /nologo /i . /fo app.res app.rc || exit /b 1
cl /nologo /std:c++17 /EHsc /O1 /GL /MT /utf-8 /DNDEBUG $define $include "$root\src\main.cpp" app.res /Fe:$name.exe /link /LTCG /OPT:REF /OPT:ICF /SUBSYSTEM:WINDOWS advapi32.lib ole32.lib shell32.lib shlwapi.lib user32.lib version.lib comdlg32.lib crypt32.lib ws2_32.lib winhttp.lib
"@
Set-Content "$root\build\build.bat" $bat -Encoding Default
cmd /c "$root\build\build.bat"
if ($LASTEXITCODE) { throw 'Build failed' }
'{0}: {1:N0} KB' -f "$name.exe", ((Get-Item "$root\build\$name.exe").Length / 1KB)
