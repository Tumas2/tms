# The window in front, and which window has the keyboard (in the front window's thread)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class F {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize, flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public int l, t, r, b; }
  [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
}
"@
$h = [F]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256; [void][F]::GetWindowText($h, $sb, 256)
$procId = 0; $thread = [F]::GetWindowThreadProcessId($h, [ref]$procId)
$info = New-Object F+GUITHREADINFO; $info.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($info)
[void][F]::GetGUIThreadInfo($thread, [ref]$info)
$fpid = 0; [void][F]::GetWindowThreadProcessId($info.hwndFocus, [ref]$fpid)
$cls = New-Object System.Text.StringBuilder 128; [void][F]::GetClassName($info.hwndFocus, $cls, 128)
"'$($sb.ToString())' ($((Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName)) keyboard=$($cls.ToString()) ($((Get-Process -Id $fpid -ErrorAction SilentlyContinue).ProcessName))"
