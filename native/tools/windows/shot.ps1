# Screenshot of the main screen, and which window is in front: shot.ps1 <out.png>
param([string]$Out)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class Front {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
}
"@
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$small = New-Object System.Drawing.Bitmap $bmp, ([int]($b.Width / 2)), ([int]($b.Height / 2))
$small.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$h = [Front]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 256
[void][Front]::GetWindowText($h, $sb, 256)
$procId = 0
[void][Front]::GetWindowThreadProcessId($h, [ref]$procId)
$r = New-Object Front+RECT
[void][Front]::GetWindowRect($h, [ref]$r)
"front: '$($sb.ToString())' pid=$procId ($((Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName)) rect=$($r.L),$($r.T),$($r.R),$($r.B) screen=$($b.Width)x$($b.Height)"
