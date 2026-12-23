$ErrorActionPreference = 'Stop'

$repoRoot = (Get-Location).Path
$scriptPath = Join-Path $repoRoot 'scripts\test-crm-rls.mjs'
if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
    throw "Run this script from the repository root. File not found: $scriptPath"
}

$source = [System.IO.File]::ReadAllText($scriptPath)
$newline = if ($source.Contains("`r`n")) { "`r`n" } else { "`n" }

# Track the company automatically provisioned by handle_new_user() for every
# disposable auth fixture. Otherwise auth-user deletion can leave tenant rows.
$userTrackingNeedle = '  fixtures.users.push(data.user.id);'
$userTrackingCount = ([regex]::Matches($source, [regex]::Escape($userTrackingNeedle))).Count
if ($userTrackingCount -ne 1) {
    throw "Expected exactly one createUser fixture-registration anchor; found $userTrackingCount. No files were changed."
}

if ($source.Contains('const provisionedCompany = await admin.from("companies")')) {
    throw 'Automatic company tracking already exists. No files were changed; inspect the current patch before rerunning.'
}

$userTrackingReplacement = @'
  fixtures.users.push(data.user.id);
  const provisionedCompany = await admin.from("companies").select("id")
    .eq("created_by", data.user.id).maybeSingle();
  if (provisionedCompany.error || !provisionedCompany.data?.id) {
    throw new Error(`Could not locate the isolated company provisioned for auth fixture (${label}): ${provisionedCompany.error?.message ?? "company not found"}`);
  }
  if (!fixtures.companies.includes(provisionedCompany.data.id)) {
    fixtures.companies.push(provisionedCompany.data.id);
  }
'@
$userTrackingReplacement = $userTrackingReplacement -replace "`r?`n", $newline
$updated = $source.Replace($userTrackingNeedle, $userTrackingReplacement.TrimEnd([char[]]@("`r", "`n")))

# Match the function terminator independently of LF/CRLF line endings. The
# previous patch incorrectly searched for a literal LF/LF separator, which
# does not exist in a CRLF-encoded Windows checkout.
$cleanupPattern = '(?ms)^async function cleanup\(\) \{\r?\n.*?^\}(?=\r?\n\r?\ntry\s*\{)'
$cleanupMatch = [regex]::Match($updated, $cleanupPattern)
if (-not $cleanupMatch.Success) {
    throw 'Could not safely locate cleanup() using the current file structure. No files were changed.'
}

$cleanupBlock = @'
async function cleanup() {
  const failures = [];
  const errorDescription = (error) => [
    error?.code,
    error?.message,
    error?.details,
    error?.hint,
  ].filter(Boolean).join(" | ") || "unknown error";

  const remove = async (label, query) => {
    const { error } = await query;
    if (error) failures.push(`${label} (${errorDescription(error)})`);
  };

  for (const companyId of fixtures.companies) {
    // Remove activity/deal records before their customer, contact and pipeline parents.
    await remove("CRM activities", admin.from("crm_activities").delete().eq("company_id", companyId));
    await remove("CRM deals", admin.from("crm_deals").delete().eq("company_id", companyId));

    // Phase 3B tables reference pipelines/stages and must be cleared first.
    await remove("CRM pipeline stage requirements", admin.from("crm_pipeline_stage_requirements").delete().eq("company_id", companyId));
    await remove("CRM pipeline board preferences", admin.from("crm_pipeline_board_preferences").delete().eq("company_id", companyId));
    await remove("CRM pipelines", admin.from("crm_pipelines").delete().eq("company_id", companyId));

    // Saved-view favourites reference saved views.
    await remove("CRM saved-view favourites", admin.from("crm_saved_view_preferences").delete().eq("company_id", companyId));
    await remove("CRM saved views", admin.from("crm_saved_views").delete().eq("company_id", companyId));

    // Phase 4 custom records and permissions depend on the custom metadata.
    await remove("CRM custom records", admin.from("crm_custom_records").delete().eq("company_id", companyId));
    await remove("CRM custom-field permissions", admin.from("crm_custom_field_permissions").delete().eq("company_id", companyId));
    await remove("CRM custom layouts", admin.from("crm_layouts").delete().eq("company_id", companyId));
    await remove("CRM custom fields", admin.from("crm_custom_fields").delete().eq("company_id", companyId));
    await remove("CRM custom modules", admin.from("crm_custom_modules").delete().eq("company_id", companyId));

    // Profile/team rows have settings-audit triggers and user foreign keys.
    await remove("CRM team members", admin.from("crm_team_members").delete().eq("company_id", companyId));
    await remove("CRM teams", admin.from("crm_teams").delete().eq("company_id", companyId));
    await remove("CRM profile assignments", admin.from("crm_profile_assignments").delete().eq("company_id", companyId));

    // Clear converted lead references before deleting contact/customer parents.
    await remove("reset converted CRM lead links", admin.from("crm_leads").update({
      email: null,
      status: "Qualified",
      converted_customer_id: null,
      converted_contact_id: null,
      converted_at: null,
    }).eq("company_id", companyId).eq("status", "Converted"));
    await remove("CRM contacts", admin.from("crm_contacts").delete().eq("company_id", companyId));
    await remove("CRM leads", admin.from("crm_leads").delete().eq("company_id", companyId));
    await remove("customers", admin.from("customers").delete().eq("company_id", companyId));

    // Invitations may retain auth-user references; remove them before deleting users.
    await remove("company invitations", admin.from("company_invitations").delete().eq("company_id", companyId));
    await remove("company audit rows", admin.from("audit_logs").delete().eq("company_id", companyId));
    await remove("company memberships", admin.from("company_members").delete().eq("company_id", companyId));
    await remove("company roles", admin.from("user_roles").delete().eq("company_id", companyId));

    // Deletes above can emit settings-audit events. Remove the audit rows only
    // after all audited CRM settings/team/profile changes have been cleaned.
    await remove("CRM settings audit rows", admin.from("crm_settings_audit").delete().eq("company_id", companyId));

    // New companies seed accounting defaults; these tables use RESTRICT FKs.
    await remove("seeded inventory locations", admin.from("accounting_inventory_locations").delete().eq("company_id", companyId));
    await remove("seeded accounting periods", admin.from("accounting_periods").delete().eq("company_id", companyId));
    await remove("seeded fiscal years", admin.from("accounting_fiscal_years").delete().eq("company_id", companyId));
    await remove("seeded control accounts", admin.from("accounting_control_accounts").delete().eq("company_id", companyId));
    await remove("seeded chart of accounts", admin.from("accounting_chart_of_accounts").delete().eq("company_id", companyId));
    await remove("seeded accounting settings", admin.from("accounting_settings").delete().eq("company_id", companyId));
    await remove("company", admin.from("companies").delete().eq("id", companyId));
  }

  for (const userId of fixtures.users) {
    await remove("user roles", admin.from("user_roles").delete().eq("user_id", userId));
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) failures.push(`auth user (${error.status ?? "unknown status"} | ${error.message ?? "unknown error"})`);
  }

  if (failures.length) {
    throw new Error(`Local CRM fixture cleanup failed at: ${[...new Set(failures)].join("; ")}.`);
  }
}
'@
$cleanupBlock = $cleanupBlock -replace "`r?`n", $newline

$updated = $updated.Substring(0, $cleanupMatch.Index) + $cleanupBlock.TrimEnd([char[]]@("`r", "`n")) + $updated.Substring($cleanupMatch.Index + $cleanupMatch.Length)

# Refuse to write if the intended changes are not present exactly once.
if (-not $updated.Contains('const provisionedCompany = await admin.from("companies")') -or
    -not $updated.Contains('CRM pipeline stage requirements') -or
    -not $updated.Contains('CRM settings audit rows') -or
    -not $updated.Contains('error?.details')) {
    throw 'Post-edit validation failed. No files were written.'
}

$backupDir = Join-Path $env:TEMP 'teamsource-crm-phase4-backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupPath = Join-Path $backupDir "test-crm-rls.mjs.$timestamp.bak"
Copy-Item -LiteralPath $scriptPath -Destination $backupPath -Force
[System.IO.File]::WriteAllText($scriptPath, $updated, [System.Text.UTF8Encoding]::new($false))

Write-Host 'Applied CRM Phase 4 fixture cleanup correction.' -ForegroundColor Green
Write-Host "Backup: $backupPath"
Write-Host 'Updated: scripts/test-crm-rls.mjs'
