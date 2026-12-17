# Memasang SmartBin sebagai aplikasi Windows:
#  - muncul di Start Menu dan di pencarian Windows. Tekan Windows + S lalu ketik: smartbin
#  - terbuka di jendela sendiri (tanpa tab dan address bar) memakai Chrome, atau Edge kalau Chrome tidak ada
#  - yang dibuka adalah website online https://<project-id>.web.app (diambil dari .firebaserc)
#
# Pakai (dari folder proyek):
#   powershell -NoProfile -ExecutionPolicy Bypass -File alat\pasang-aplikasi.ps1            # pasang
#   powershell -NoProfile -ExecutionPolicy Bypass -File alat\pasang-aplikasi.ps1 -Desktop   # + ikon di desktop
#   powershell -NoProfile -ExecutionPolicy Bypass -File alat\pasang-aplikasi.ps1 -Hapus     # hapus lagi
param([switch]$Hapus, [switch]$Desktop)
$ErrorActionPreference = 'Stop'

$nama       = 'SmartBin'
$namaLama   = @('Smart Dustbin', 'SmartBin - Tong Sampah Pintar')
$akar       = Split-Path -Parent $PSScriptRoot
$folderMenu = [Environment]::GetFolderPath('Programs')
$folderDesk = [Environment]::GetFolderPath('Desktop')
$folderApp  = Join-Path $env:LOCALAPPDATA 'Programs\SmartBin'
$ikon       = Join-Path $folderApp 'smartbin.ico'
$lnkStart   = Join-Path $folderMenu "$nama.lnk"
$lnkDesktop = Join-Path $folderDesk "$nama.lnk"

function Remove-Shortcuts([string[]]$daftar) {
  foreach ($n in $daftar) {
    foreach ($d in @($folderMenu, $folderDesk)) {
      $f = Join-Path $d "$n.lnk"
      if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force; "Dihapus: $f" }
    }
  }
}

if ($Hapus) {
  Remove-Shortcuts (@($nama) + $namaLama)
  foreach ($f in @($folderApp, (Join-Path $env:LOCALAPPDATA 'Programs\Smart Dustbin'))) {
    if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Recurse -Force }
  }
  'Aplikasi SmartBin sudah dihapus dari Windows.'
  return
}

# Alamat website dari .firebaserc
$rc = Get-Content -LiteralPath (Join-Path $akar '.firebaserc') -Raw | ConvertFrom-Json
$id = $rc.projects.default
if (-not $id -or $id -match 'GANTI') {
  throw 'Project Firebase belum diisi di .firebaserc. Online-kan website dulu (README bagian 5).'
}
$url = "https://$id.web.app/"

# Cari browser: Chrome dulu, lalu Edge (selalu ada di Windows 10/11)
function Find-BrowserPath([string]$exe) {
  foreach ($root in 'HKCU:\SOFTWARE', 'HKLM:\SOFTWARE', 'HKLM:\SOFTWARE\WOW6432Node') {
    $kunci = "$root\Microsoft\Windows\CurrentVersion\App Paths\$exe"
    if (Test-Path -LiteralPath $kunci) {
      $p = (Get-Item -LiteralPath $kunci).GetValue('')
      if ($p) { $p = $p.Trim('"') }
      if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
  }
  return $null
}
$browser = Find-BrowserPath 'chrome.exe'
if (-not $browser) { $browser = Find-BrowserPath 'msedge.exe' }
if (-not $browser) { throw 'Chrome atau Microsoft Edge tidak ditemukan di laptop ini.' }

Remove-Shortcuts $namaLama
New-Item -ItemType Directory -Force -Path $folderApp | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'smartbin.ico') -Destination $ikon -Force

$shell  = New-Object -ComObject WScript.Shell
$tujuan = @($lnkStart)
if ($Desktop) { $tujuan += $lnkDesktop }
foreach ($f in $tujuan) {
  $l = $shell.CreateShortcut($f)
  $l.TargetPath       = $browser
  $l.Arguments        = "--app=$url"
  $l.WorkingDirectory = Split-Path -Parent $browser
  $l.IconLocation     = "$ikon,0"
  $l.Description      = 'SmartBin: pantau tong sampah pintar (sampah basah dan kering)'
  $l.Save()
  "Dibuat: $f"
}
"Browser : $browser"
"Alamat  : $url"
'Selesai. Tekan Windows + S lalu ketik: smartbin'
