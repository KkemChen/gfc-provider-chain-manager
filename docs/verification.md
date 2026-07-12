# Verification

After saving plugin rules or generating/applying the config, check the real local subscription:

```powershell
rg -n "ID_provider_chain_virtual|链式出口" "C:\Program Files\GUI.for.Clash\data\subscribes.yaml"
Get-Content "C:\Program Files\GUI.for.Clash\data\subscribes\ID_provider_chain_virtual.yaml"
```

Expected:

```text
- id: ID_provider_chain_virtual
  name: 链式出口
  type: File
  path: data/subscribes/ID_provider_chain_virtual.yaml
```

Then check the generated config. The chain nodes should be under top-level `proxies`, their names should be listed in the related group's `proxies`, and the virtual ID should not remain under `proxy-providers` or group `use`:

```powershell
rg -n "ID_provider_chain_virtual|链式出口|dialer-proxy" "C:\Program Files\GUI.for.Clash\data\mihomo\config.yaml"
```

```powershell
$secret = '<external-controller secret>'
$data = Invoke-RestMethod -Headers @{Authorization="Bearer $secret"} -Uri 'http://127.0.0.1:20113/proxies'
$data.proxies.PSObject.Properties |
  Where-Object { $_.Name -match ' ← ' } |
  ForEach-Object { $_.Value } |
  Select-Object name,type,alive
```

Expected: the generated node exists in the top-level API response with its real name and protocol type. The generated config entry—not the API summary—contains the selected front proxy:

```text
name: <generated chain name>
type: <outlet protocol>
```

The original outlet node should still exist unchanged. The generated chain node should appear as a normal named card in the related GUI.for.Clash strategy groups; there should be no blank `0` card for it.
