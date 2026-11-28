# Minimal static file server for smoke testing. Serves the project root so the
# smoke-test.html can import /extension/src/background/heatmap-analyzer.js as
# an ES module (extension/ is the Chrome "Load unpacked" target dir).
# Note: .claude/launch.json runs this server inline (no -File flag) to avoid
# requiring -ExecutionPolicy Bypass. This stand-alone file is for direct use:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools/smoke/server.ps1
param([int]$Port = 8765)

$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()
Write-Host "Listening on http://localhost:$Port/  (root=$root)"

$mime = @{
  ".html" = "text/html; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".mjs"  = "application/javascript; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      $rel = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath).TrimStart('/')
      if ([string]::IsNullOrEmpty($rel)) { $rel = "tools/smoke/smoke-test.html" }
      $path = Join-Path $root $rel
      if (-not (Test-Path $path -PathType Leaf)) {
        $res.StatusCode = 404
        $bytes = [Text.Encoding]::UTF8.GetBytes("not found: $rel")
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $ext = [IO.Path]::GetExtension($path).ToLower()
        $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { "application/octet-stream" }
        $bytes = [IO.File]::ReadAllBytes($path)
        $res.ContentLength64 = $bytes.Length
        $res.OutputStream.Write($bytes, 0, $bytes.Length)
      }
    } catch {
      $res.StatusCode = 500
      $msg = $_.Exception.Message
      $bytes = [Text.Encoding]::UTF8.GetBytes("err: $msg")
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } finally {
      $res.Close()
    }
  }
} finally {
  $listener.Stop()
}
