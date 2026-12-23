$ErrorActionPreference = 'Stop'

# Apply from the root of teamsourcE-invoice. This fixes declaration order only.
$repoRoot = (Get-Location).Path
$expectedBranch = 'feat/crm-phase4-access-control-setup'
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not determine the current Git branch.' }
if ($branch -ne $expectedBranch) {
    throw "Wrong branch '$branch'. Switch to $expectedBranch before applying this fix."
}

$relative = 'src/pages/tenant/crm/CrmActivities.tsx'
$path = Join-Path $repoRoot $relative
if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required file not found: $relative" }
$content = [System.IO.File]::ReadAllText($path)
$newline = if ($content.Contains("`r`n")) { "`r`n" } else { "`n" }

$oldBlock = @'
  const canCreateLeadActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile));
  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");
  const canOpenActivityDialog = canCreateLeadActivity || canCreateCustomerActivity || canCreateContactActivity;
  useEffect(() => {
    if ((initialLeadId && canCreateLeadActivity) || (initialContactId && canCreateContactActivity)) setDialogOpen(true);
  }, [initialLeadId, initialContactId, canCreateLeadActivity, canCreateContactActivity]);
  const canCreateContactActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
'@
$newBlock = @'
  const canCreateLeadActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile));
  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");
  const canCreateContactActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile));
  const canOpenActivityDialog = canCreateLeadActivity || canCreateCustomerActivity || canCreateContactActivity;
  useEffect(() => {
    if ((initialLeadId && canCreateLeadActivity) || (initialContactId && canCreateContactActivity)) setDialogOpen(true);
  }, [initialLeadId, initialContactId, canCreateLeadActivity, canCreateContactActivity]);
'@
$oldBlock = $oldBlock -replace "`r?`n", $newline
$newBlock = $newBlock -replace "`r?`n", $newline
$count = ([regex]::Matches($content, [regex]::Escape($oldBlock))).Count
if ($count -ne 1) {
    throw "Expected one exact Activities permission block in its current v3 form; found $count. No files have been written."
}

$updated = $content.Replace($oldBlock, $newBlock)
if (([regex]::Matches($updated, 'const canCreateContactActivity =')).Count -ne 1) {
    throw 'Post-edit check failed: expected exactly one contact-activity capability declaration. No files have been written.'
}
if ($updated.IndexOf('const canCreateContactActivity =') -gt $updated.IndexOf('const canOpenActivityDialog =')) {
    throw 'Post-edit check failed: contact activity capability still appears after its first use. No files have been written.'
}

$backupDir = Join-Path $env:TEMP 'teamsource-crm-phase4-pr49-backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupName = 'src_pages_tenant_crm_CrmActivities.tsx.' + $stamp + '.pre-order-fix.bak'
Copy-Item -LiteralPath $path -Destination (Join-Path $backupDir $backupName) -Force
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
[System.IO.File]::WriteAllText($path, $updated, $utf8NoBom)

Write-Host 'CRM Activities permission declaration order fixed.' -ForegroundColor Green
Write-Host "Updated: $relative"
Write-Host "Backup: $(Join-Path $backupDir $backupName)"
Write-Host 'Next: git diff --check; then run the focused Vitest suite, npm run typecheck, and npm run build.'
