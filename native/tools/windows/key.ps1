# Presses a key in RetroArch's window, only when that window is in front:
# key.ps1 46 (F), 1B (Escape). Brings it to the front first (the Alt trick).
param([string]$Vk, [switch]$NoFocus, [int]$Hold = 120)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@
$ra = Get-Process retroarch -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $ra) { 'no RetroArch'; exit 1 }
function FrontPid { $p = 0; [void][K]::GetWindowThreadProcessId([K]::GetForegroundWindow(), [ref]$p); $p }
if (-not $NoFocus -and (FrontPid) -ne $ra.Id) {
  [K]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
  [void][K]::SetForegroundWindow($ra.MainWindowHandle)
  [K]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 400
}
if ((FrontPid) -ne $ra.Id) { "RetroArch isn't in front; key not pressed"; exit 1 }
$code = [Convert]::ToByte($Vk, 16)
$scan = [byte][K]::MapVirtualKey($code, 0)
# Arrows and the keys around them are "extended" keys (else they read as the number pad's)
$ext = if (@(0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E) -contains $code) { 1 } else { 0 }
[K]::keybd_event($code, $scan, $ext, [UIntPtr]::Zero)
Start-Sleep -Milliseconds $Hold
[K]::keybd_event($code, $scan, 2 -bor $ext, [UIntPtr]::Zero)
"pressed $Vk"
