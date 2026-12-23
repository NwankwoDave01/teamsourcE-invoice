$ErrorActionPreference = 'Stop'

$expectedBranch = 'feat/crm-phase4-access-control-setup'
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0 -or $branch -ne $expectedBranch) {
    throw "Wrong Git branch. Expected '$expectedBranch'; found '$branch'. No files changed."
}

$scriptPath = Join-Path (Get-Location) 'scripts/test-crm-rls.mjs'
$testPath = Join-Path (Get-Location) 'src/test/crmPhase4AccessControlMigration.test.ts'
foreach ($path in @($scriptPath, $testPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Required file not found: $path. No files changed."
    }
}

# Refuse to overwrite existing user edits in either target file.
git diff --quiet -- scripts/test-crm-rls.mjs src/test/crmPhase4AccessControlMigration.test.ts
if ($LASTEXITCODE -ne 0) {
    throw 'One or both target files already have local changes. Review them before applying this fix. No files changed.'
}

$scriptText = [System.IO.File]::ReadAllText($scriptPath)
$testText = [System.IO.File]::ReadAllText($testPath)
$newline = if ($scriptText.Contains("`r`n")) { "`r`n" } else { "`n" }

$oldFixture = @'
    const override = await crmAdminA.client.from("crm_custom_field_permissions").insert({
      company_id: companyA, module_key: moduleKey, field_key: "event_date", profile: "sales_rep", can_read: false, can_write: false,
    });
    assert(!override.error, `Could not create field-level restriction: ${override.error?.message ?? "unknown error"}`);
    const restrictedRecord = await admin.from("crm_custom_records").insert({
      company_id: companyA, module_key: moduleKey, owner_id: salesRepA.id, created_by: adminA.id,
      values: { title: "Restricted date fixture", event_date: "2026-12-22" },
    }).select("id").single();
    assert(!restrictedRecord.error && restrictedRecord.data, `Could not create field security fixture: ${restrictedRecord.error?.message ?? "no row returned"}`);
'@
$newFixture = @'
    const salesRepCustomRecordWrite = await salesRepA.client.rpc("crm_has_permission", {
      _company_id: companyA, _permission: "crm.custom_records.write", _record_user_id: salesRepA.id,
    });
    assert(!salesRepCustomRecordWrite.error && salesRepCustomRecordWrite.data === true,
      `Sales Rep fixture lacks own custom-record write permission: ${salesRepCustomRecordWrite.error?.message ?? "permission was false"}`);
    const restrictedRecord = await salesRepA.client.rpc("crm_save_custom_record", {
      _company_id: companyA, _module_key: moduleKey, _record_id: null,
      _values: { title: "Restricted date fixture", event_date: "2026-12-22" },
    });
    assert(!restrictedRecord.error && typeof restrictedRecord.data === "string",
      `Could not create field security fixture through the authenticated CRM RPC: ${restrictedRecord.error?.message ?? "no record ID returned"}`);
    const restrictedRecordId = restrictedRecord.data;
    const restrictedRecordOwner = await readField("crm_custom_records", restrictedRecordId, "owner_id");
    assert(restrictedRecordOwner === salesRepA.id,
      "The authenticated Sales Rep custom-record fixture was not owned by that Sales Rep.");

    const override = await crmAdminA.client.from("crm_custom_field_permissions").insert({
      company_id: companyA, module_key: moduleKey, field_key: "event_date", profile: "sales_rep", can_read: false, can_write: false,
    });
    assert(!override.error, `Could not create field-level restriction: ${override.error?.message ?? "unknown error"}`);
'@
$oldFixture = $oldFixture -replace "`r?`n", $newline
$newFixture = $newFixture -replace "`r?`n", $newline

if (-not $scriptText.Contains($oldFixture)) {
    throw 'The expected failing service-role fixture was not found exactly. Your branch may have changed; no files changed.'
}
if (([regex]::Matches($scriptText, [regex]::Escape('restrictedRecord.data.id'))).Count -ne 7) {
    throw 'Expected exactly seven restrictedRecord.data.id references. File differs from the inspected version; no files changed.'
}
$scriptUpdated = $scriptText.Replace($oldFixture, $newFixture)
$scriptUpdated = $scriptUpdated.Replace('restrictedRecord.data.id', 'restrictedRecordId')
if ($scriptUpdated.Contains('admin.from("crm_custom_records").insert') -or
    -not $scriptUpdated.Contains('const restrictedRecord = await salesRepA.client.rpc("crm_save_custom_record"')) {
    throw 'Post-edit runtime fixture validation failed. No files changed.'
}

$oldAnchor = '    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_save_custom_record");'
$newAnchor = @'
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.crm_save_custom_record");
    const fieldSecurityFixture = runtimeRls.slice(
      runtimeRls.indexOf('const restrictedRecord = await salesRepA.client.rpc("crm_save_custom_record"'),
      runtimeRls.indexOf('const partialUpdate = await crmAdminA.client.rpc("crm_save_custom_record"'),
    );
    expect(fieldSecurityFixture).toContain('salesRepA.client.rpc("crm_save_custom_record"');
    expect(fieldSecurityFixture).toContain('restrictedRecordOwner === salesRepA.id');
    expect(fieldSecurityFixture).not.toContain('admin.from("crm_custom_records").insert');
    expect(fieldSecurityFixture.indexOf("crm_save_custom_record"))
      .toBeLessThan(fieldSecurityFixture.indexOf("crm_custom_field_permissions"));
'@
$newAnchor = $newAnchor -replace "`r?`n", $newline
if (([regex]::Matches($testText, [regex]::Escape($oldAnchor))).Count -ne 1) {
    throw 'The expected static-test insertion point was not found exactly once. No files changed.'
}
$testUpdated = $testText.Replace($oldAnchor, $newAnchor)
if (-not $testUpdated.Contains('expect(fieldSecurityFixture).not.toContain') -or
    -not $testUpdated.Contains('expect(fieldSecurityFixture).toContain')) {
    throw 'Post-edit static-test validation failed. No files changed.'
}

# Both edited versions have been built and validated in memory. Keep temporary
# backups outside the repository, then write both files as UTF-8 without BOM.
$backupDir = Join-Path $env:TEMP ('crm-phase4-owner-fixture-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backupDir | Out-Null
Copy-Item -LiteralPath $scriptPath -Destination (Join-Path $backupDir 'test-crm-rls.mjs')
Copy-Item -LiteralPath $testPath -Destination (Join-Path $backupDir 'crmPhase4AccessControlMigration.test.ts')
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
try {
    [System.IO.File]::WriteAllText($scriptPath, $scriptUpdated, $utf8NoBom)
    [System.IO.File]::WriteAllText($testPath, $testUpdated, $utf8NoBom)
} catch {
    Copy-Item -LiteralPath (Join-Path $backupDir 'test-crm-rls.mjs') -Destination $scriptPath -Force
    Copy-Item -LiteralPath (Join-Path $backupDir 'crmPhase4AccessControlMigration.test.ts') -Destination $testPath -Force
    throw "Could not complete both file writes; original files were restored. $($_.Exception.Message)"
}

Write-Host ''
Write-Host 'Applied CRM Phase 4 RLS fixture correction.' -ForegroundColor Green
Write-Host 'Changed files:'
Write-Host '  scripts/test-crm-rls.mjs'
Write-Host '  src/test/crmPhase4AccessControlMigration.test.ts'
Write-Host "Temporary backups: $backupDir"
Write-Host ''
Write-Host 'The test now creates the Sales Rep-owned custom record via crm_save_custom_record,'
Write-Host 'verifies the persisted owner, then adds the field restriction and runs the existing security assertions.'
