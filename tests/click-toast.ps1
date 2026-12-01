param([Parameter(Mandatory)][string]$Body, [Parameter(Mandatory)][string]$Button)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public static class ShijiToastKeys {
    [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, System.UIntPtr info);
    public static void OpenHistory() {
        keybd_event(0x5B, 0, 0, System.UIntPtr.Zero); keybd_event(0x4E, 0, 0, System.UIntPtr.Zero);
        keybd_event(0x4E, 0, 2, System.UIntPtr.Zero); keybd_event(0x5B, 0, 2, System.UIntPtr.Zero);
    }
}
"@
$root = [Windows.Automation.AutomationElement]::RootElement
$name = [Windows.Automation.AutomationElement]::NameProperty
$walker = [Windows.Automation.TreeWalker]::ControlViewWalker
$bodyMatch = New-Object Windows.Automation.PropertyCondition -ArgumentList $name, $Body
$buttonMatch = New-Object Windows.Automation.PropertyCondition -ArgumentList $name, $Button
function Find-ToastButton {
    $node = $root.FindFirst([Windows.Automation.TreeScope]::Descendants, $bodyMatch)
    if ($null -eq $node) { return $null }
    for ($level = 0; $level -lt 5 -and $null -ne $node -and -not $node.Equals($root); $level++) {
        $match = $node.FindFirst([Windows.Automation.TreeScope]::Descendants, $buttonMatch)
        if ($null -ne $match) { return $match }
        $node = $walker.GetParent($node)
    }
}
$buttonElement = Find-ToastButton
if (-not $buttonElement) {
    [ShijiToastKeys]::OpenHistory()
    for ($try = 0; $try -lt 12 -and -not $buttonElement; $try++) {
        Start-Sleep -Milliseconds 300
        $buttonElement = Find-ToastButton
    }
}
if (-not $buttonElement) { throw 'The test notification button could not be found in Windows UI Automation.' }
$invoke = $buttonElement.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern)
$invoke.Invoke()
Write-Output 'Windows toast button invoked'