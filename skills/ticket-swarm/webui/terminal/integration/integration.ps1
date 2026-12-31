$global:__dl = @{
  Secret  = $env:DELAMAIN_TERM_MARK
  Style   = $env:DELAMAIN_TERM_PROMPT
  First   = $true
  LastId  = -1
  Prompt  = $function:prompt
  Read    = $null
  Escape  = [string][char]27
  Bell    = [string][char]7
}
if ($env:DELAMAIN_TERM_HISTORY -and (Get-Command Set-PSReadLineOption -ErrorAction SilentlyContinue)) {
  Set-PSReadLineOption -HistorySavePath (Join-Path $env:DELAMAIN_TERM_HISTORY 'powershell.txt')
}
Remove-Item Env:DELAMAIN_TERM_MARK, Env:DELAMAIN_TERM_PROMPT, Env:DELAMAIN_TERM_HISTORY, Env:DELAMAIN_TERM_DIR -ErrorAction SilentlyContinue

function global:__dl_mark([string]$body) {
  "$($global:__dl.Escape)]6973;$($global:__dl.Secret);$body$($global:__dl.Bell)"
}

function global:__dl_base64([string]$text) {
  [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text))
}

function global:__dl_branch {
  try {
    $dir = (Get-Location -PSProvider FileSystem).ProviderPath
    while ($dir) {
      $mark = [IO.Path]::Combine($dir, '.git')
      $head = $null
      if ([IO.Directory]::Exists($mark)) {
        $head = [IO.Path]::Combine($mark, 'HEAD')
      } elseif ([IO.File]::Exists($mark)) {
        $link = [IO.File]::ReadAllText($mark).Trim() -replace '^gitdir: ', ''
        $head = [IO.Path]::Combine([IO.Path]::GetFullPath([IO.Path]::Combine($dir, $link)), 'HEAD')
      }
      if ($head) {
        $text = [IO.File]::ReadAllText($head).Trim() -replace '[\x00-\x1f\x7f-\x9f]', ''
        if ($text.StartsWith('ref: refs/heads/')) {
          return $text.Substring(16)
        }
        return $text.Substring(0, [Math]::Min(8, $text.Length))
      }
      $dir = [IO.Path]::GetDirectoryName($dir)
    }
  } catch {
    return $null
  }
}

function global:__dl_took($span) {
  if ($span.TotalSeconds -lt 2) {
    return $null
  }
  if ($span.TotalMinutes -lt 1) {
    return $span.TotalSeconds.ToString('0.0', [Globalization.CultureInfo]::InvariantCulture) + ' s'
  }
  return "$([Math]::Floor($span.TotalMinutes)) min $($span.Seconds) s"
}

function global:__dl_folder([string]$path) {
  $slash = [IO.Path]::DirectorySeparatorChar
  $home1 = $HOME.TrimEnd($slash)
  if ($path -eq $home1) {
    return '~'
  }
  if ($path.StartsWith("$home1$slash", [StringComparison]::OrdinalIgnoreCase)) {
    $path = '~' + $path.Substring($home1.Length)
  }
  $parts = $path.Split($slash)
  if ($path.Length -gt 60 -and $parts.Length -gt 5) {
    $path = @($parts[0], '...') + $parts[-3..-1] -join $slash
  }
  return $path
}

function global:__dl_face([int]$code, [string]$took, [string]$path) {
  $e = $global:__dl.Escape
  $face = "$e[34m$([char]0xf07c)  $e[1m$(__dl_folder $path)$e[0m"
  if ($env:VIRTUAL_ENV) {
    $face += "  $e[33m$([char]0xe73c)  $(Split-Path $env:VIRTUAL_ENV -Leaf)$e[0m"
  }
  $branch = __dl_branch
  if ($branch) {
    $face += "  $e[35m$([char]0xf418)  $branch$e[0m"
  }
  if ($took) {
    $face += "  $e[33m$([char]0xf017)  $took$e[0m"
  }
  $tone = 32
  if ($code -ne 0) {
    $face += "  $e[31m$([char]0xf00d)  $code$e[0m"
    $tone = 31
  }
  "$face`n$e[${tone}m$([char]0x276f)$e[0m "
}

function global:prompt {
  $ok = $global:?
  $native = $global:LASTEXITCODE
  $code = 0
  if (-not $ok) {
    $code = if ($native) { $native } else { 1 }
  }
  $last = Get-History -Count 1
  $took = $null
  $out = ''
  if (-not $global:__dl.First) {
    $ran = $last -and $last.Id -ne $global:__dl.LastId
    if ($ran) {
      $took = __dl_took ($last.EndExecutionTime - $last.StartExecutionTime)
      $out += __dl_mark "D;$code"
    } else {
      $code = 0
      $out += __dl_mark 'D;'
    }
  }
  $global:__dl.First = $false
  if ($last) {
    $global:__dl.LastId = $last.Id
  }
  $path = (Get-Location).ProviderPath
  $out += __dl_mark "P;$path"
  $out += __dl_mark 'A'
  if ($global:__dl.Style -eq 'own') {
    $out += & $global:__dl.Prompt
  } else {
    $out += __dl_face $code $took $path
  }
  $out += __dl_mark 'B'
  $global:LASTEXITCODE = $native
  $out
}

if (Get-Module PSReadLine) {
  $global:__dl.Read = $function:PSConsoleHostReadLine
  function global:PSConsoleHostReadLine {
    $line = & $global:__dl.Read
    [Console]::Write((__dl_mark "C;$(__dl_base64 $line)"))
    $line
  }
  if ($global:__dl.Style -ne 'own') {
    Set-PSReadLineOption -ExtraPromptLineCount 1
  }
  Set-PSReadLineOption -ContinuationPrompt "$([char]0x2026) "
  Set-PSReadLineKeyHandler -Chord 'Tab' -Function MenuComplete
  Set-PSReadLineKeyHandler -Chord 'F12,e' -BriefDescription 'Delamain completions' -ScriptBlock {
    $line = $null
    $cursor = $null
    [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$cursor)
    $from = $cursor
    $length = 0
    $items = @()
    try {
      $found = TabExpansion2 -inputScript $line -cursorColumn $cursor
      if ($found) {
        $from = $found.ReplacementIndex
        $length = $found.ReplacementLength
        $items = @($found.CompletionMatches | Select-Object -First 300 | ForEach-Object {
            , @($_.CompletionText, $_.ListItemText, [string]$_.ResultType, [string]$_.ToolTip.Substring(0, [Math]::Min(160, $_.ToolTip.Length)))
          })
      }
    } catch {
      $items = @()
    }
    $json = ConvertTo-Json -Compress -Depth 4 @{ from = $from; length = $length; items = $items }
    [Console]::Write((__dl_mark "K;json;$(__dl_base64 $json)"))
  }
}
