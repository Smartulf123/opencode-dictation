// A pop-up on the screen when OpenCode is done, so it is noticed from another
// window. OpenCode's own notifications don't show on Windows, so this uses
// the system's: Windows toast notifications, macOS Notification Center,
// notify-send on Linux. The text always goes in on stdin, never on a command
// line, so a reply can't run anything.
import { spawn } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { SPAWN_CWD, powershell } from './speaker'

type Command = [string, string[]]

const WINDOWS_TOAST = [
  '$ErrorActionPreference = "Stop"',
  '[Console]::InputEncoding = [Text.Encoding]::UTF8',
  '$data = [Console]::In.ReadToEnd() | ConvertFrom-Json',
  '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null',
  '[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null',
  '$xml = New-Object Windows.Data.Xml.Dom.XmlDocument',
  '$toast = $xml.CreateElement("toast"); [void]$xml.AppendChild($toast)',
  '$visual = $xml.CreateElement("visual"); [void]$toast.AppendChild($visual)',
  '$binding = $xml.CreateElement("binding"); $binding.SetAttribute("template", "ToastGeneric"); [void]$visual.AppendChild($binding)',
  'foreach ($line in @($data.title, $data.message)) { $t = $xml.CreateElement("text"); [void]$t.AppendChild($xml.CreateTextNode([string]$line)); [void]$binding.AppendChild($t) }',
  '$app = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe"',
  '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show((New-Object Windows.UI.Notifications.ToastNotification $xml))',
].join('; ')

// osascript reads the title and message from stdin as JSON, through JavaScript for Automation.
const MAC_SCRIPT =
  'ObjC.import("Foundation"); var d = JSON.parse($.NSString.alloc.initWithDataEncoding($.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile, $.NSUTF8StringEncoding).js); var a = Application.currentApplication(); a.includeStandardAdditions = true; a.displayNotification(d.message, { withTitle: d.title })'

export function popupCommands(platform: string): Command[] {
  if (platform === 'win32') {
    return [[powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_TOAST]]]
  }
  if (platform === 'darwin') {
    return [['osascript', ['-l', 'JavaScript', '-e', MAC_SCRIPT]]]
  }
  // notify-send takes the text as arguments; xargs passes them from stdin, never through a shell.
  return [['xargs', ['-0', 'notify-send', '--app-name=OpenCode', '--']]]
}

/** What goes on stdin for each platform. */
export function popupInput(platform: string, title: string, message: string): string {
  if (platform === 'linux' || (platform !== 'win32' && platform !== 'darwin')) {
    return `${title.replace(/\0/g, '')}\0${message.replace(/\0/g, '')}`
  }
  return JSON.stringify({ title, message })
}

/** Shows a pop-up; resolves false when no way to show one was found. */
export function showPopup(title: string, message: string, platform: string = process.platform): Promise<boolean> {
  const log = process.env.OPENCODE_DICTATION_POPUP_LOG
  if (log) {
    appendFileSync(log, `${title} | ${message}\n`)
    return Promise.resolve(true)
  }
  const [command, args] = popupCommands(platform)[0]!
  return new Promise(resolve => {
    const child = spawn(command, args, { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true, cwd: SPAWN_CWD })
    child.on('error', () => resolve(false))
    child.on('close', code => resolve(code === 0))
    child.stdin?.on('error', () => {})
    child.stdin?.end(popupInput(platform, title, message))
  })
}
