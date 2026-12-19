# Export the project's MongoDB databases into one zip file.
#
# Run from the project folder, while Docker is running:
#     docker compose up -d
#     powershell -ExecutionPolicy Bypass -File database\export-database.ps1
#
# Result: database\campusfind-database.zip
#   dump\campusfind\      mongodump of Eman's CampusFind database
#   scripts\              seed.js, add_data.js, queries.js
#   README.txt            how to restore it
#
# Add -IncludeWebsite to also export the website's database (lost_and_found).
# It holds the real emails people typed into the site, so do not put that
# version in a public repository.

param([switch]$IncludeWebsite)

$ErrorActionPreference = "Stop"
$root    = Split-Path -Parent $PSScriptRoot
$work    = Join-Path $env:TEMP "campusfind-export"
$zipFile = Join-Path $PSScriptRoot "campusfind-database.zip"

Set-Location $root
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force (Join-Path $work "scripts") | Out-Null

Write-Host "1. Dumping databases inside the mongo container..."
$dumpCommand = "rm -rf /tmp/dump && mongodump --quiet --db campusfind --out /tmp/dump"
if ($IncludeWebsite) { $dumpCommand += " && mongodump --quiet --db lost_and_found --out /tmp/dump" }
docker compose exec -T mongo sh -c $dumpCommand
if ($LASTEXITCODE -ne 0) { throw "mongodump failed. Is 'docker compose up -d' running?" }

Write-Host "2. Copying the dump out of the container..."
docker cp lostfound-mongo:/tmp/dump (Join-Path $work "dump") | Out-Null
if ($LASTEXITCODE -ne 0) { throw "docker cp failed." }

Write-Host "3. Adding the CampusFind scripts and restore notes..."
Copy-Item campusfind\*.js (Join-Path $work "scripts")
Copy-Item (Join-Path $PSScriptRoot "RESTORE.txt") (Join-Path $work "README.txt")

Write-Host "4. Creating the zip..."
if (Test-Path $zipFile) { Remove-Item $zipFile -Force }
# Each file is added by hand with "/" in its path, so the zip also unpacks
# correctly on macOS and Linux (Compress-Archive in Windows PowerShell writes "\").
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open($zipFile, "Create")
try {
  foreach ($file in Get-ChildItem $work -Recurse -File) {
    $entry = $file.FullName.Substring($work.Length + 1).Replace("\", "/")
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $entry) | Out-Null
  }
} finally {
  $zip.Dispose()
}
Remove-Item $work -Recurse -Force

Write-Host "Done: $zipFile"
