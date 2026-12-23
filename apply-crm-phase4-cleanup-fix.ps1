$ErrorActionPreference = 'Stop'

$target = Join-Path (Get-Location) 'scripts/test-crm-rls.mjs'
if (-not (Test-Path -LiteralPath $target)) {
    throw "Could not find scripts/test-crm-rls.mjs. Run this script from the repository root."
}

$source = [System.IO.File]::ReadAllText($target)
$original = $source

# Track the extra company provisioned automatically by handle_new_user for
# each disposable auth fixture. These companies also receive seeded accounting
# and CRM pipeline rows and must be cleaned before their auth users are deleted.
$oldUserMarker = '  fixtures.users.push(data.user.id);'
$newUserBlock = @'
  fixtures.users.push(data.user.id);
  const { data: provisionedCompanies, error: provisionedCompaniesError } = await admin
    .from("companies")
    .select("id")
    .eq("created_by", data.user.id);
  if (provisionedCompaniesError) {
    throw new Error(`Could not locate the isolated company provisioned for CRM fixture (${label}): ${provisionedCompaniesError.message}`);
  }
  for (const company of provisionedCompanies ?? []) {
    if (!fixtures.companies.includes(company.id)) fixtures.companies.push(company.id);
  }
'@
$countUser = ([regex]::Matches($source, [regex]::Escape($oldUserMarker))).Count
if ($countUser -ne 1) {
    throw "Expected exactly one createUser fixture marker; found $countUser. No files were changed."
}
$source = $source.Replace($oldUserMarker, $newUserBlock.TrimEnd())

$cleanupStart = $source.IndexOf('async function cleanup() {')
$cleanupEnd = $source.IndexOf("`n`ntry {", $cleanupStart)
if ($cleanupStart -lt 0 -or $cleanupEnd -lt 0) {
    throw "Could not safely locate the cleanup() function. No files were changed."
}

$newCleanup = @'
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
    // Remove dependent CRM operational records before their parents.
    await remove("CRM activities", admin.from("crm_activities").delete().eq("company_id", companyId));
    await remove("CRM deals", admin.from("crm_deals").delete().eq("company_id", companyId));
    await remove("CRM deal stage history", admin.from("crm_deal_stage_history").delete().eq("company_id", companyId));
    await remove("CRM pipeline board preferences", admin.from("crm_pipeline_board_preferences").delete().eq("company_id", companyId));
    await remove("CRM pipeline stage requirements", admin.from("crm_pipeline_stage_requirements").delete().eq("company_id", companyId));
    await remove("CRM pipelines", admin.from("crm_pipelines").delete().eq("company_id", companyId));

    // Saved-view preferences reference saved views; remove favourites first.
    await remove("CRM saved-view favourites", admin.from("crm_saved_view_preferences").delete().eq("company_id", companyId));
    await remove("CRM saved views", admin.from("crm_saved_views").delete().eq("company_id", companyId));

    // Custom record data and field-level metadata must be removed before
    // their definitions. Each settings mutation writes an audit event.
    await remove("CRM custom records", admin.from("crm_custom_records").delete().eq("company_id", companyId));
    await remove("CRM custom-field permissions", admin.from("crm_custom_field_permissions").delete().eq("company_id", companyId));
    await remove("CRM custom layouts", admin.from("crm_layouts").delete().eq("company_id", companyId));
    await remove("CRM custom fields", admin.from("crm_custom_fields").delete().eq("company_id", companyId));
    await remove("CRM custom modules", admin.from("crm_custom_modules").delete().eq("company_id", companyId));

    // Team membership/profile assignments are children of company membership
    // and emit CRM settings-audit rows when explicitly deleted.
    await remove("CRM team members", admin.from("crm_team_members").delete().eq("company_id", companyId));
    await remove("CRM teams", admin.from("crm_teams").delete().eq("company_id", companyId));
    await remove("CRM profile assignments", admin.from("crm_profile_assignments").delete().eq("company_id", companyId));

    // Converted lead links use RESTRICT references to customers/contacts.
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

    await remove("company invitations", admin.from("company_invitations").delete().eq("company_id", companyId));
    await remove("company audit rows", admin.from("audit_logs").delete().eq("company_id", companyId));
    await remove("company memberships", admin.from("company_members").delete().eq("company_id", companyId));
    await remove("company roles", admin.from("user_roles").delete().eq("company_id", companyId));

    // Clear settings audit only after all audit-producing Phase 4 rows have
    // been explicitly removed. This also releases actor_id references.
    await remove("CRM settings audit rows", admin.from("crm_settings_audit").delete().eq("company_id", companyId));

    // New companies are provisioned with accounting defaults. Remove those
    // disposable rows in dependency order; never touch non-fixture companies.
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

$source = $source.Substring(0, $cleanupStart) + $newCleanup.TrimEnd() + $source.Substring($cleanupEnd)

if ($source -eq $original) {
    throw "No changes were generated. Refusing to write the file."
}

$backupRoot = Join-Path $env:TEMP 'teamsource-crm-phase4-backups'
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $backupRoot "test-crm-rls.mjs.$stamp.bak"
[System.IO.File]::WriteAllText($backup, $original, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($target, $source, [System.Text.UTF8Encoding]::new($false))

Write-Host "Applied CRM Phase 4 fixture cleanup correction." -ForegroundColor Green
Write-Host "Tracked: self-service companies created by the test auth trigger."
Write-Host "Cleaned: Phase 4 teams, profiles, custom records/metadata, saved views, pipeline dependants and settings audit."
Write-Host "Diagnostics: cleanup errors now include PostgreSQL/PostgREST message, details and hint."
Write-Host "Backup: $backup"
Write-Host "No Supabase migration or database was changed."
