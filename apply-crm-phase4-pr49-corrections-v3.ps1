$ErrorActionPreference = 'Stop'

# Apply from the root of teamsourcE-invoice.
$repoRoot = (Get-Location).Path
$expectedBranch = 'feat/crm-phase4-access-control-setup'
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not determine the current Git branch.' }
if ($branch -ne $expectedBranch) {
    throw "Wrong branch '$branch'. Switch to $expectedBranch before applying this patch."
}

$relativeFiles = @(
  'scripts/test-crm-rls.mjs',
  'src/test/crmPhase4AccessControlMigration.test.ts',
  'src/components/crm/CrmActivityFormDialog.tsx',
  'src/pages/tenant/crm/CrmActivities.tsx',
  'src/pages/tenant/crm/CrmLeadDetails.tsx',
  'src/pages/tenant/crm/CrmContactDetails.tsx',
  'src/pages/tenant/crm/CrmDeals.tsx',
  '.github/workflows/crm-database-tests.yml'
)

$contents = @{}
$newlines = @{}
foreach ($relative in $relativeFiles) {
    $path = Join-Path $repoRoot $relative
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required file not found: $relative" }
    $value = [System.IO.File]::ReadAllText($path)
    $contents[$relative] = $value
    $newlines[$relative] = if ($value.Contains("`r`n")) { "`r`n" } else { "`n" }
}

function Replace-ExactlyOnce([string]$source, [string]$old, [string]$replacement, [string]$label) {
    $count = ([regex]::Matches($source, [regex]::Escape($old))).Count
    if ($count -ne 1) { throw "Expected one exact anchor for $label; found $count. No files have been written." }
    return $source.Replace($old, $replacement)
}
function Replace-RegexExactlyOnce([string]$source, [string]$pattern, [string]$replacement, [string]$label) {
    $matches = [regex]::Matches($source, $pattern)
    if ($matches.Count -ne 1) { throw "Expected one regex match for $label; found $($matches.Count). No files have been written." }
    return [regex]::Replace($source, $pattern, $replacement)
}

# 1) The signup trigger now creates pending_business_registrations. It does not
#    create companies. The runtime suite creates its own isolated companies in
#    createCompany(), then attaches all auth fixtures with addMembership().
$path = 'scripts/test-crm-rls.mjs'
$s = $contents[$path]
$companyLookupPattern = '(?m)^  const provisionedCompany = await admin\.from\("companies"\)\.select\("id"\)\r?\n    \.eq\("created_by", data\.user\.id\)\.maybeSingle\(\);\r?\n  if \(provisionedCompany\.error \|\| !provisionedCompany\.data\?\.id\) \{\r?\n    throw new Error\(`Could not locate the isolated company provisioned for auth fixture \(\$\{label\}\): \$\{provisionedCompany\.error\?\.message \?\? "company not found"\}`\);\r?\n  \}\r?\n  if \(!fixtures\.companies\.includes\(provisionedCompany\.data\.id\)\) \{\r?\n    fixtures\.companies\.push\(provisionedCompany\.data\.id\);\r?\n  \}\r?\n'
$s = Replace-RegexExactlyOnce $s $companyLookupPattern '' 'invalid auto-provisioned-company lookup in createUser'
# This assertion may already be corrected in the checked-out PR branch.
# Accept the secure service-role form as an existing change; replace only the
# legacy authenticated-client form. Refuse ambiguous or unexpected variants.
$oldAppRoles = '    const appRoles = await crmAdminA.client.from("user_roles").select("role").eq("company_id", companyA);'
$newAppRoles = '    const appRoles = await admin.from("user_roles").select("role").eq("company_id", companyA).eq("user_id", crmAdminA.id);'
$oldAppRolesCount = ([regex]::Matches($s, [regex]::Escape($oldAppRoles))).Count
$newAppRolesCount = ([regex]::Matches($s, [regex]::Escape($newAppRoles))).Count
if ($oldAppRolesCount -eq 1 -and $newAppRolesCount -eq 0) {
    $s = Replace-ExactlyOnce $s $oldAppRoles $newAppRoles 'CRM Admin company-role assertion'
} elseif ($oldAppRolesCount -eq 0 -and $newAppRolesCount -eq 1) {
    Write-Host 'CRM Admin company-role assertion is already using the service-role test client.'
} else {
    throw "Expected exactly one legacy or corrected CRM Admin role assertion; found legacy=$oldAppRolesCount corrected=$newAppRolesCount. No files have been written."
}
$contents[$path] = $s

# 2) Add a regression test for the fixture lifecycle and the service-role
#    assertion. This prevents the invalid lookup from returning unnoticed.
$path = 'src/test/crmPhase4AccessControlMigration.test.ts'
$s = $contents[$path]
$anchor = 'const app = readFileSync(resolve(process.cwd(), "src/App.tsx"), "utf8");'
$runtimeRlsDeclaration = 'const runtimeRls = readFileSync(resolve(process.cwd(), "scripts/test-crm-rls.mjs"), "utf8");'
$s = Replace-ExactlyOnce $s $anchor ($anchor + $newlines[$path] + $runtimeRlsDeclaration) 'Phase 4 runtime RLS test source declaration'
$describeAnchor = 'describe("CRM Phase 4 access control", () => {'
$testBlock = @'
describe("CRM Phase 4 access control", () => {
  it("keeps auth fixtures independent of business-registration company provisioning", () => {
    const createUser = runtimeRls.slice(runtimeRls.indexOf("async function createUser("), runtimeRls.indexOf("async function createCompany("));
    expect(createUser).toContain("fixtures.users.push(data.user.id)");
    expect(createUser).not.toContain('.from("companies")');
    expect(runtimeRls).toContain('async function createCompany(label)');
    expect(runtimeRls).toContain('const { data, error } = await admin.from("companies")');
    expect(runtimeRls).toContain('const appRoles = await admin.from("user_roles").select("role").eq("company_id", companyA).eq("user_id", crmAdminA.id);');
  });
'@
$s = Replace-ExactlyOnce $s $describeAnchor $testBlock 'Phase 4 fixture lifecycle regression test'
$contents[$path] = $s

# 3) Make activity type eligibility explicit. CRM Support may create contact
#    activity but not lead activity; CRM Viewer must not be offered creation.
$path = 'src/components/crm/CrmActivityFormDialog.tsx'
$s = $contents[$path]
$s = Replace-ExactlyOnce $s `
  '  open, onOpenChange, allowCustomerActivities, allowContactActivities,' `
  '  open, onOpenChange, allowLeadActivities, allowCustomerActivities, allowContactActivities,' `
  'activity dialog lead capability prop'
$s = Replace-ExactlyOnce $s `
  '  allowCustomerActivities: boolean;' `
  ('  allowLeadActivities: boolean;' + "`n" + '  allowCustomerActivities: boolean;') `
  'activity dialog lead capability type'
$s = Replace-ExactlyOnce $s `
  '    const nextType: SubjectType = initialContactId ? "contact" : "lead";' `
  '    const nextType: SubjectType = initialContactId && allowContactActivities ? "contact" : initialLeadId && allowLeadActivities ? "lead" : allowLeadActivities ? "lead" : allowContactActivities ? "contact" : "customer";' `
  'activity dialog initial subject selection'
$s = Replace-ExactlyOnce $s `
  '    setSubjectId(initialContactId ?? initialLeadId ?? "");' `
  '    setSubjectId(nextType === "contact" ? initialContactId ?? "" : nextType === "lead" ? initialLeadId ?? "" : "");' `
  'activity dialog subject id matches permitted type'
$s = Replace-ExactlyOnce $s `
  '  }, [open, initialLeadId, initialContactId]);' `
  '  }, [open, initialLeadId, initialContactId, allowLeadActivities, allowContactActivities]);' `
  'activity dialog capability reset dependencies'
$s = Replace-ExactlyOnce $s `
  '    if (subjectType === "customer" && !allowCustomerActivities) {' `
  ('    if (subjectType === "lead" && !allowLeadActivities) { setErrorMessage("You do not have permission to log lead activities."); return; }' + "`n" + '    if (subjectType === "customer" && !allowCustomerActivities) {') `
  'activity dialog lead submit guard'
# Match only the contents of the Related to selector. In this component the
# SelectContent is embedded in a long JSX line, so matching a whole indented
# line is brittle and does not reflect the actual source layout.
$s = Replace-ExactlyOnce $s `
  '<SelectGroup><SelectItem value="lead">Lead</SelectItem>{allowCustomerActivities && <SelectItem value="customer">Customer account</SelectItem>}{allowContactActivities && <SelectItem value="contact">Contact</SelectItem>}</SelectGroup>' `
  '<SelectGroup>{allowLeadActivities && <SelectItem value="lead">Lead</SelectItem>}{allowCustomerActivities && <SelectItem value="customer">Customer account</SelectItem>}{allowContactActivities && <SelectItem value="contact">Contact</SelectItem>}</SelectGroup>' `
  'activity dialog allowed subject options'
$contents[$path] = $s

# 4) Gate the global Activities create controls by the actual allowed parent
#    types. A Viewer sees no create button; Support sees Contact only.
$path = 'src/pages/tenant/crm/CrmActivities.tsx'
$s = $contents[$path]
$s = Replace-ExactlyOnce $s `
  '  const [dialogOpen, setDialogOpen] = useState(Boolean(initialLeadId || initialContactId));' `
  '  const [dialogOpen, setDialogOpen] = useState(false);' `
  'Activities dialog waits for the resolved create permission'
$s = Replace-ExactlyOnce $s `
  '  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");' `
  ('  const canCreateLeadActivity = isCompanyAdmin || isFinanceOfficer || isStaffUser || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile));' + "`n" + '  const canCreateCustomerActivity = isCompanyAdmin || isFinanceOfficer || crmProfiles.includes("crm_admin");' + "`n" + '  const canOpenActivityDialog = canCreateLeadActivity || canCreateCustomerActivity || canCreateContactActivity;' + "`n" + '  useEffect(() => {' + "`n" + '    if ((initialLeadId && canCreateLeadActivity) || (initialContactId && canCreateContactActivity)) setDialogOpen(true);' + "`n" + '  }, [initialLeadId, initialContactId, canCreateLeadActivity, canCreateContactActivity]);') `
  'Activities create capability calculation'
$s = Replace-ExactlyOnce $s `
  '      <PageHeader title="Activities & follow-ups" description="Keep calls, emails, meetings, notes and next steps attached to the right record." actions={<Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log activity</Button>} />' `
  '      <PageHeader title="Activities & follow-ups" description="Keep calls, emails, meetings, notes and next steps attached to the right record." actions={canOpenActivityDialog ? <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log activity</Button> : undefined} />' `
  'Activities page header create permission'
$s = Replace-ExactlyOnce $s `
  '{!totalCount && <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log first activity</Button>}' `
  '{!totalCount && canOpenActivityDialog && <Button size="sm" onClick={() => setDialogOpen(true)}><Plus data-icon="inline-start" />Log first activity</Button>}' `
  'Activities empty-state create permission'
$s = Replace-ExactlyOnce $s `
  '<CrmActivityFormDialog open={dialogOpen} onOpenChange={setDialogOpen} allowCustomerActivities={canCreateCustomerActivity}' `
  '<CrmActivityFormDialog open={dialogOpen} onOpenChange={setDialogOpen} allowLeadActivities={canCreateLeadActivity} allowCustomerActivities={canCreateCustomerActivity}' `
  'Activities dialog capability props'
$contents[$path] = $s

# 5) Lead detail page should not show Log Activity to read-only profiles.
$path = 'src/pages/tenant/crm/CrmLeadDetails.tsx'
$s = $contents[$path]
$s = Replace-ExactlyOnce $s `
  '  const canEdit = Boolean(lead && lead.status !== "Converted" && (isAdmin || crmProfiles.includes("crm_admin") || crmProfiles.includes("sales_manager") || ((isStaff || crmProfiles.includes("sales_rep")) && lead.assigned_user_id === user?.id)));' `
  ('  const canLogActivity = Boolean(lead && (isAdmin || isStaff || isFinanceOfficer || crmProfiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep"].includes(profile))));' + "`n" + '  const canEdit = Boolean(lead && lead.status !== "Converted" && (isAdmin || crmProfiles.includes("crm_admin") || crmProfiles.includes("sales_manager") || ((isStaff || crmProfiles.includes("sales_rep")) && lead.assigned_user_id === user?.id)));') `
  'lead detail activity permission'
$s = Replace-ExactlyOnce $s `
  '          <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><ClipboardList data-icon="inline-start" />Log activity</Button>' `
  '          {canLogActivity && <Button size="sm" variant="outline" onClick={() => setActivityOpen(true)}><ClipboardList data-icon="inline-start" />Log activity</Button>}' `
  'lead detail header activity button'
$s = Replace-ExactlyOnce $s `
  '                <Button className="mt-4 w-full" size="sm" variant="outline" onClick={() => setActivityOpen(true)}>Add next activity</Button>' `
  '                {canLogActivity && <Button className="mt-4 w-full" size="sm" variant="outline" onClick={() => setActivityOpen(true)}>Add next activity</Button>}' `
  'lead next action activity button'
$s = Replace-ExactlyOnce $s `
  '<CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowCustomerActivities={false}' `
  '<CrmActivityFormDialog open={activityOpen} onOpenChange={setActivityOpen} allowLeadActivities={canLogActivity} allowCustomerActivities={false}' `
  'lead detail dialog lead permission'
$contents[$path] = $s

# 6) Contact detail activity actions follow contact activity capability.
$path = 'src/pages/tenant/crm/CrmContactDetails.tsx'
$s = $contents[$path]
$anchor = '  const canEdit = canAssign || teamManager || (contact?.assigned_user_id === user?.id && (roles.includes("staff_user") || ownProfile));'
$replacement = '  const canLogActivity = roles.includes("company_admin") || roles.includes("finance_officer") || roles.includes("staff_user") || crmAccess.data?.profiles.some((profile) => ["crm_admin", "sales_manager", "sales_rep", "sales_support"].includes(profile)) === true;' + "`n" + $anchor
$s = Replace-ExactlyOnce $s $anchor $replacement 'contact detail activity capability'
$s = Replace-ExactlyOnce $s `
  'actions={<div className="flex gap-2"><Button asChild variant="outline" size="sm"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>{canEdit && <Button size="sm" onClick={() => setFormOpen(true)}><Pencil data-icon="inline-start" />Edit contact</Button>}</div>}' `
  'actions={<div className="flex gap-2">{canLogActivity && <Button asChild variant="outline" size="sm"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>}{canEdit && <Button size="sm" onClick={() => setFormOpen(true)}><Pencil data-icon="inline-start" />Edit contact</Button>}</div>}' `
  'contact detail header activity action'
$s = Replace-ExactlyOnce $s `
  '<Button asChild size="sm" variant="outline"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>' `
  '{canLogActivity && <Button asChild size="sm" variant="outline"><Link to={`/app/crm/activities?contact=${contact.id}`}>Log activity</Link></Button>}' `
  'contact timeline activity action'
$contents[$path] = $s

# 7) Pipeline configuration controls should follow the server-resolved CRM
#    pipeline permission. Sales Managers may bulk-assign within scope too.
$path = 'src/pages/tenant/crm/CrmDeals.tsx'
$s = $contents[$path]
$anchor = '  const canAssignDeals = (assignmentTargets.data?.length ?? 0) > 0;'
$s = Replace-ExactlyOnce $s $anchor ($anchor + "`n" + '  const canManagePipelines = Boolean(crmAccess.data?.canManagePipelines);') 'CRM pipeline capability state'
$s = Replace-ExactlyOnce $s `
  '    if (!isAdmin || !bulkDealOwner || selectedDealIds.length === 0) return;' `
  '    if (!canAssignDeals || !bulkDealOwner || selectedDealIds.length === 0) return;' `
  'bulk deal assignment capability guard'
$s = Replace-ExactlyOnce $s `
  'pipelineId={activePipelineId} stages={activeStages} canManage={isAdmin}' `
  'pipelineId={activePipelineId} stages={activeStages} canManage={canManagePipelines}' `
  'pipeline experience permission prop'
$contents[$path] = $s

# 8) Ensure CRM CI runs for shared CRM components, hooks, auth context, route
#    guards and generated schema changes, not only CRM page and migration files.
$path = '.github/workflows/crm-database-tests.yml'
$s = $contents[$path]
$oldPaths = @'
      - "src/pages/tenant/crm/**"
      - "src/hooks/useCrmAssignmentTargets.ts"
'@
$newPaths = @'
      - "src/pages/tenant/crm/**"
      - "src/components/crm/**"
      - "src/hooks/useCrm*.ts"
      - "src/hooks/useCrm*.tsx"
      - "src/contexts/AuthContext.tsx"
      - "src/App.tsx"
      - "src/integrations/supabase/appSchema.ts"
      - "src/test/crmMigration.test.ts"
'@
$newPaths = $newPaths -replace "`r?`n", $newlines[$path]
$oldPaths = $oldPaths -replace "`r?`n", $newlines[$path]
$count = ([regex]::Matches($s, [regex]::Escape($oldPaths))).Count
if ($count -ne 2) { throw "Expected the CRM workflow path filters twice (pull_request and push); found $count. No files have been written." }
$s = $s.Replace($oldPaths, $newPaths)
$contents[$path] = $s

# Update the CI test step so the existing broad CRM migration/component tests
# run as part of the same gate (Phase 4 is already included).
$oldVitest = 'run: npx vitest run src/test/crmFilterEngine.test.ts src/test/crmPhase3RelatedFilterFieldsMigration.test.ts'
$newVitest = 'run: npx vitest run src/test/crmMigration.test.ts src/test/crmFilterEngine.test.ts src/test/crmPhase3RelatedFilterFieldsMigration.test.ts'
$s = Replace-ExactlyOnce $contents[$path] $oldVitest $newVitest 'CRM CI Vitest command'
$contents[$path] = $s

# Cross-file post-edit validation before writing anything.
$checks = @(
  @('scripts/test-crm-rls.mjs', 'provisionedCompany', $false),
  @('scripts/test-crm-rls.mjs', 'const appRoles = await admin.from("user_roles").select("role").eq("company_id", companyA).eq("user_id", crmAdminA.id);', $true),
  @('src/test/crmPhase4AccessControlMigration.test.ts', 'keeps auth fixtures independent of business-registration company provisioning', $true),
  @('src/components/crm/CrmActivityFormDialog.tsx', 'allowLeadActivities', $true),
  @('src/pages/tenant/crm/CrmActivities.tsx', 'canOpenActivityDialog', $true),
  @('src/pages/tenant/crm/CrmLeadDetails.tsx', 'canLogActivity', $true),
  @('src/pages/tenant/crm/CrmContactDetails.tsx', 'canLogActivity', $true),
  @('src/pages/tenant/crm/CrmDeals.tsx', 'canManage={canManagePipelines}', $true),
  @('.github/workflows/crm-database-tests.yml', 'src/components/crm/**', $true)
)
foreach ($check in $checks) {
    $present = $contents[$check[0]].Contains($check[1])
    if ($present -ne $check[2]) { throw "Post-edit validation failed for $($check[0]): $($check[1]). No files have been written." }
}

# Back up and write only after every replacement and validation succeeded.
$backupDir = Join-Path $env:TEMP 'teamsource-crm-phase4-pr49-backups'
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
foreach ($relative in $relativeFiles) {
    $path = Join-Path $repoRoot $relative
    $backupName = ($relative -replace '[\\/:*?"<>|]', '_') + ".$stamp.bak"
    Copy-Item -LiteralPath $path -Destination (Join-Path $backupDir $backupName) -Force
}
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)
foreach ($relative in $relativeFiles) {
    $path = Join-Path $repoRoot $relative
    $normalized = [regex]::Replace($contents[$relative], '\r?\n', [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $newlines[$relative] })
    [System.IO.File]::WriteAllText($path, $normalized, $utf8NoBom)
}

Write-Host ''
Write-Host 'CRM Phase 4 PR #49 correction patch v3 applied.' -ForegroundColor Green
Write-Host "Branch: $branch"
Write-Host 'Changed files:'
$relativeFiles | ForEach-Object { Write-Host "  $_" }
Write-Host "Backups: $backupDir"
Write-Host ''
Write-Host 'Next validation commands:'
Write-Host '  git diff --check'
Write-Host '  npm run test:crm-rls'
Write-Host '  npx vitest run src/test/crmMigration.test.ts src/test/crmPhase4AccessControlMigration.test.ts src/test/crmFilterEngine.test.ts src/test/crmPhase3PrivilegeBoundaryMigration.test.ts src/test/crmPipelineExperience.test.ts'
Write-Host '  npm run typecheck'
Write-Host '  npm run build'
Write-Host ''
Write-Host 'This patch does not commit, push, merge, deploy, or modify any Supabase project.' -ForegroundColor Yellow
