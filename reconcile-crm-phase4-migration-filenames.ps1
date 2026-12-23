$ErrorActionPreference = 'Stop'

$expectedMerge = 'f9b434c395702cfefbeb0b183c43824083a444fd'
$branch = (git branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Unable to read the current Git branch.' }
if ($branch -ne 'main') {
  throw "Run this on main after pulling the merge. Current branch: $branch"
}

git cat-file -e "$expectedMerge^{commit}"
if ($LASTEXITCODE -ne 0) {
  throw "The CRM Phase 4 merge commit $expectedMerge is not in this local checkout. Run git pull --ff-only first."
}

git merge-base --is-ancestor $expectedMerge HEAD
if ($LASTEXITCODE -ne 0) {
  throw 'Current main does not contain the verified CRM Phase 4 merge commit. No files changed.'
}

$pairs = @(
  @{
    Old = 'supabase/migrations/20261220083200_crm_phase3a_saved_view_favourites.sql'
    New = 'supabase/migrations/20261220083848_crm_phase3a_saved_view_favourites.sql'
    Required = @('crm_saved_view_preferences', 'crm_saved_views_filters_version_check')
  },
  @{
    Old = 'supabase/migrations/20261221120000_crm_phase4_access_control_setup.sql'
    New = 'supabase/migrations/20261222153128_crm_phase4_access_control_setup.sql'
    Required = @('crm_profile_permissions', 'REVOKE ALL ON FUNCTION public.crm_validate_custom_field()')
  }
)

foreach ($pair in $pairs) {
  $oldPath = Join-Path (Get-Location) $pair.Old
  $newPath = Join-Path (Get-Location) $pair.New

  if (-not (Test-Path -LiteralPath $oldPath)) {
    if (Test-Path -LiteralPath $newPath) {
      Write-Host "Already reconciled: $($pair.New)"
      continue
    }
    throw "Expected migration file is missing: $($pair.Old). No further changes made."
  }
  if (Test-Path -LiteralPath $newPath) {
    throw "Destination already exists: $($pair.New). No files changed by this script."
  }

  $content = Get-Content -LiteralPath $oldPath -Raw
  foreach ($requiredText in $pair.Required) {
    if (-not $content.Contains($requiredText)) {
      throw "Unexpected contents in $($pair.Old); missing validation text '$requiredText'. No files changed by this script."
    }
  }
  if (-not $content.TrimEnd().EndsWith('COMMIT;')) {
    throw "Migration transaction terminator check failed for $($pair.Old). No files changed by this script."
  }
}

foreach ($pair in $pairs) {
  $oldPath = Join-Path (Get-Location) $pair.Old
  $newPath = Join-Path (Get-Location) $pair.New
  if ((Test-Path -LiteralPath $oldPath) -and -not (Test-Path -LiteralPath $newPath)) {
    git mv -- $pair.Old $pair.New
    if ($LASTEXITCODE -ne 0) { throw "git mv failed for $($pair.Old)." }
    Write-Host "Aligned: $($pair.Old) -> $($pair.New)"
  }
}

Write-Host ''
Write-Host 'Migration filename reconciliation completed.'
Write-Host 'SQL contents were not edited. These filenames now match the versions recorded by the connected Supabase database.'
Write-Host ''
git status --short -- supabase/migrations
