# Runs the Chunker app from source (React dev server + Electron), using the converter built by Gradle.
# Usage (from the repository root):  .\scripts\dev.ps1
# Build the converter first:          .\gradlew.bat :cli:shadowJar
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# The converter needs Java 25 or newer; prefer an installed JDK 25 over whatever is on PATH.
$jdk = Get-ChildItem 'C:\Program Files\Eclipse Adoptium' -Directory -Filter 'jdk-25*' -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending | Select-Object -First 1
if ($jdk) {
    $env:JAVA_HOME = $jdk.FullName
    $env:Path = "$($jdk.FullName)\bin;$env:Path"
}

if (-not (Get-ChildItem "$root\cli\build\libs\chunker-cli-*.jar" -ErrorAction SilentlyContinue)) {
    Write-Host 'Building the converter first...'
    & "$root\gradlew.bat" -p $root :cli:shadowJar --no-daemon -q
}
if (-not (Test-Path "$root\app\node_modules")) {
    Push-Location "$root\app"; npm ci --no-audit --no-fund; Pop-Location
}

Push-Location "$root\app"
try { npm start } finally { Pop-Location }
