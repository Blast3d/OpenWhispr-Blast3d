param([string]$HelperPath)
$ErrorActionPreference = 'Stop'
$parsed = [System.Management.Automation.Language.Parser]::ParseFile($HelperPath, [ref]$null, [ref]$null)
$session = $parsed.EndBlock.Statements | Where-Object { $_ -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $_.Name -eq 'Invoke-AwayAudioSession' }
if (-not $session) { throw 'Missing production mixer read' }
. ([ScriptBlock]::Create($session.Extent.Text))
function Start-Sleep { param([int]$Milliseconds) }
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic;
public static class FakeVm {
    public static int LoginRc, DirtyRc, TypeRc, VmType, LogoutRc, Logouts;
    public static bool ThrowLogin, ThrowRead;
    public static Dictionary<string, float> Values = new Dictionary<string, float>();
    public static Dictionary<string, int> Codes = new Dictionary<string, int>();
    public static int VBVMR_Login() { if (ThrowLogin) throw new InvalidOperationException("login"); return LoginRc; }
    public static int VBVMR_Logout() { Logouts++; return LogoutRc; }
    public static int VBVMR_IsParametersDirty() { return DirtyRc; }
    public static int VBVMR_GetVoicemeeterType(ref int t) { t = VmType; return TypeRc; }
    public static int VBVMR_GetParameterFloat(string n, ref float v) {
        if (ThrowRead) throw new InvalidOperationException("read");
        float x; int rc;
        if (!Values.TryGetValue(n, out x)) return -3;
        v = x; return Codes.TryGetValue(n, out rc) ? rc : 0;
    }
}
'@

function Reset-Fake([int]$Type = 1, [float]$StripMute = 0, [float]$B1 = 1, [float]$BusMute = 0) {
    [FakeVm]::LoginRc = 0; [FakeVm]::DirtyRc = 0; [FakeVm]::TypeRc = 0; [FakeVm]::VmType = $Type
    [FakeVm]::LogoutRc = 0; [FakeVm]::Logouts = 0; [FakeVm]::ThrowLogin = $false; [FakeVm]::ThrowRead = $false
    [FakeVm]::Values.Clear(); [FakeVm]::Codes.Clear()
    if ($Type -ge 1 -and $Type -le 3) {
        $i = @(2, 3, 5)[$Type - 1]; $j = @(1, 3, 5)[$Type - 1]
        [FakeVm]::Values["Strip[$i].Mute"] = $StripMute
        [FakeVm]::Values["Strip[$i].B1"] = $B1
        [FakeVm]::Values["Bus[$j].Mute"] = $BusMute
    }
}

$script:failed = 0
function Test-Case([string]$Name, [string]$Expect, [int]$Logouts, [scriptblock]$Arrange) {
    Reset-Fake; & $Arrange
    $out = @(Invoke-AwayAudioSession -Native ([FakeVm]))
    $ok = $out.Count -eq 1 -and $out[0] -is [string] -and $out[0] -eq $Expect -and [FakeVm]::Logouts -eq $Logouts
    if (-not $ok) { $script:failed++ }
    '{0} {1} (got {2}, logouts {3})' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $Name, ($out -join ','), [FakeVm]::Logouts
}

Test-Case 'ready type1'          'ready'         1 { }
Test-Case 'ready type2 indices'  'ready'         1 { Reset-Fake -Type 2 }
Test-Case 'ready type3 indices'  'ready'         1 { Reset-Fake -Type 3 }
Test-Case 'B1 off'               'return_off'    1 { Reset-Fake -B1 0 }
Test-Case 'input muted'          'input_muted'   1 { Reset-Fake -StripMute 1 }
Test-Case 'bus muted'            'return_muted'  1 { Reset-Fake -BusMute 1 }
Test-Case 'server absent'        'mixer_stopped' 1 { [FakeVm]::LoginRc = 1 }
Test-Case 'login error'          'unknown'       0 { [FakeVm]::LoginRc = -1 }
Test-Case 'login other positive' 'unknown'       1 { [FakeVm]::LoginRc = 2 }
Test-Case 'login throws'         'unknown'       0 { [FakeVm]::ThrowLogin = $true }
Test-Case 'dirty error'          'unknown'       1 { [FakeVm]::DirtyRc = -1 }
Test-Case 'type read error'      'unknown'       1 { [FakeVm]::TypeRc = -1 }
Test-Case 'unsupported type'     'unknown'       1 { Reset-Fake -Type 4 }
Test-Case 'param read error'     'unknown'       1 { [FakeVm]::Codes['Strip[2].B1'] = -2 }
Test-Case 'non-binary value'     'unknown'       1 { Reset-Fake -B1 0.5 }
Test-Case 'NaN value'            'unknown'       1 { Reset-Fake -BusMute ([float]::NaN) }
Test-Case 'read throws'          'unknown'       1 { [FakeVm]::ThrowRead = $true }
Test-Case 'logout error'         'unknown'       1 { [FakeVm]::LogoutRc = -1 }
Test-Case 'logout error stopped' 'unknown'       1 { [FakeVm]::LoginRc = 1; [FakeVm]::LogoutRc = -1 }

if ($script:failed) { exit 1 }
