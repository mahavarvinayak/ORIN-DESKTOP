Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = "Stop"

$root = "D:\ORIN\ORIN"
$srcPath = "C:\Users\mahav\Downloads\Minimal Ghost Orbit App Icon.png"
$src = [System.Drawing.Bitmap]::FromFile($srcPath)
$rect = New-Object System.Drawing.Rectangle(507, 170, 571, 571)
$crop = $src.Clone($rect, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

function Resize-Icon([System.Drawing.Bitmap]$bmp, [int]$size) {
  $out = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($out)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.DrawImage($bmp, 0, 0, $size, $size)
  $g.Dispose()
  return $out
}

function Png-Bytes([System.Drawing.Bitmap]$bmp) {
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  return $ms.ToArray()
}

$images = @()
foreach ($s in 16, 24, 32, 48, 64, 128, 256) {
  $b = Resize-Icon $crop $s
  $images += [pscustomobject]@{ size = $s; data = (Png-Bytes $b) }
  $b.Dispose()
}
$count = $images.Count
$header = New-Object byte[] 6
$header[2] = 1
$header[4] = [byte]$count
$dir = New-Object byte[] (16 * $count)
$offset = 6 + $dir.Length
for ($i = 0; $i -lt $count; $i++) {
  $size = $images[$i].size
  $data = $images[$i].data
  $at = $i * 16
  $dim = if ($size -ge 256) { 0 } else { $size }
  $dir[$at] = [byte]$dim
  $dir[$at + 1] = [byte]$dim
  $dir[$at + 4] = 1
  $dir[$at + 6] = 32
  [BitConverter]::GetBytes([uint32]$data.Length).CopyTo($dir, $at + 8)
  [BitConverter]::GetBytes([uint32]$offset).CopyTo($dir, $at + 12)
  $offset += $data.Length
}
$ico = New-Object System.IO.MemoryStream
$ico.Write($header, 0, 6)
$ico.Write($dir, 0, $dir.Length)
foreach ($entry in $images) { $ico.Write($entry.data, 0, $entry.data.Length) }
[System.IO.File]::WriteAllBytes("$root\build\icon.ico", $ico.ToArray())

$body = New-Object System.IO.MemoryStream
foreach ($pair in @(@("ic11", 32), @("ic12", 64), @("ic07", 128), @("ic08", 256), @("ic09", 512), @("ic10", 1024))) {
  $b = Resize-Icon $crop $pair[1]
  $data = Png-Bytes $b
  $b.Dispose()
  $type = [Text.Encoding]::ASCII.GetBytes($pair[0])
  $len = [BitConverter]::GetBytes([uint32]($data.Length + 8))
  [Array]::Reverse($len)
  $body.Write($type, 0, 4)
  $body.Write($len, 0, 4)
  $body.Write($data, 0, $data.Length)
}
$icns = New-Object System.IO.MemoryStream
$head = [Text.Encoding]::ASCII.GetBytes("icns")
$total = [BitConverter]::GetBytes([uint32]($body.Length + 8))
[Array]::Reverse($total)
$icns.Write($head, 0, 4)
$icns.Write($total, 0, 4)
$bodyBytes = $body.ToArray()
$icns.Write($bodyBytes, 0, $bodyBytes.Length)
[System.IO.File]::WriteAllBytes("$root\build\icon.icns", $icns.ToArray())

(Resize-Icon $crop 1024).Save("$root\build\icon-1024.png", [System.Drawing.Imaging.ImageFormat]::Png)
(Resize-Icon $crop 512).Save("$root\build\icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
(Resize-Icon $crop 512).Save("$root\electron\resources\app-icon.png", [System.Drawing.Imaging.ImageFormat]::Png)
(Resize-Icon $crop 192).Save("$root\public\app-icon-192.png", [System.Drawing.Imaging.ImageFormat]::Png)
(Resize-Icon $crop 512).Save("$root\public\app-icon-512.png", [System.Drawing.Imaging.ImageFormat]::Png)
(Resize-Icon $crop 180).Save("$root\public\apple-touch-icon.png", [System.Drawing.Imaging.ImageFormat]::Png)

$fav = Resize-Icon $crop 512
$b64 = [Convert]::ToBase64String((Png-Bytes $fav))
$fav.Dispose()
$svg = "<svg xmlns=`"http://www.w3.org/2000/svg`" viewBox=`"0 0 512 512`"><image width=`"512`" height=`"512`" href=`"data:image/png;base64,$b64`"/></svg>"
[System.IO.File]::WriteAllText("$root\public\app-icon.svg", $svg)
[System.IO.File]::WriteAllText("$root\build\icon.svg", $svg)

"ORIN icons rebuilt from the supplied PNG"
