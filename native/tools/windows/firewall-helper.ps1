# TMS offline test. Runs as administrator, once: firewall-helper.ps1 <TMS server's address>
param([Parameter(Mandatory = $true)][string]$Server)
# One firewall rule, "TMS offline test": blocks this PC from TMS (TCP 4100-4101).
# It starts switched off. firewall-cmd.txt next to this script says "block" (on), "unblock" (off)
# or "done" (delete the rule and stop). After 90 minutes it deletes the rule and stops anyway.
$ErrorActionPreference = 'Continue'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$cmdFile = Join-Path $dir 'firewall-cmd.txt'
$logFile = Join-Path $dir 'firewall-log.txt'
$name = 'TMS offline test'
function Log($s) { Add-Content $logFile ("{0:HH:mm:ss} {1}" -f (Get-Date), $s) }
Remove-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $name -Direction Outbound -Action Block -RemoteAddress $Server -Protocol TCP -RemotePort 4100,4101 -Enabled False | Out-Null
Log 'rule made (off)'
$end = (Get-Date).AddMinutes(90)
while ((Get-Date) -lt $end) {
  if (Test-Path $cmdFile) {
    $cmd = (Get-Content $cmdFile -Raw).Trim()
    Remove-Item $cmdFile -Force
    switch ($cmd) {
      'block' { Set-NetFirewallRule -DisplayName $name -Enabled True; Log 'blocked' }
      'unblock' { Set-NetFirewallRule -DisplayName $name -Enabled False; Log 'unblocked' }
      'done' { break }
      default { Log "unknown: $cmd" }
    }
    if ($cmd -eq 'done') { break }
  }
  Start-Sleep -Seconds 1
}
Remove-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue
Log 'rule deleted, stopped'
