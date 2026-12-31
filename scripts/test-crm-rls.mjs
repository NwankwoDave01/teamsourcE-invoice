import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const url = process.env.CRM_TEST_URL;
const publicKey = process.env.CRM_TEST_PUBLIC_KEY;
const serviceRoleKey = process.env.CRM_TEST_SERVICE_ROLE_KEY;

if (process.env.CRM_TEST_ALLOW_LOCAL_DATABASE !== "yes") {
  throw new Error("Refusing to run without CRM_TEST_ALLOW_LOCAL_DATABASE=yes.");
}
if (!url || !publicKey || !serviceRoleKey) {
  throw new Error("Set the local CRM test URL, public key, and service-role key in the environment.");
}

const parsedUrl = new URL(url);
if (!["localhost", "127.0.0.1", "[::1]"].includes(parsedUrl.hostname)
  || parsedUrl.username || parsedUrl.password || parsedUrl.pathname !== "/" || parsedUrl.search || parsedUrl.hash) {
  throw new Error("CRM RLS tests are restricted to a loopback Supabase URL; remote projects are refused.");
}

const admin = createClient(url, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
// This suite tests CRM tenant RLS with AAL1 fixtures.
// MFA rollout behavior is covered by dedicated MFA tests.
// Keep the disposable local database's rollout phase off.
const { error: rolloutError } = await admin
  .from("mfa_rollout_config")
  .update({ phase: "off" })
  .eq("singleton", true);

if (rolloutError) {
  throw new Error(
    "Could not isolate CRM RLS fixtures from the MFA rollout."
  );
}
const userClient = () => createClient(url, publicKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const fixtures = { users: [], companies: [], leads: [], customers: [], activities: [] };
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function readField(table, id, field) {
  const { data, error } = await admin.from(table).select(field).eq("id", id).single();
  assert(!error && data, `Could not read isolated fixture ${table}.${field}.`);
  return data[field];
}

async function expectNoChange(table, id, field, expected) {
  assert(await readField(table, id, field) === expected, `Unexpected persisted change in ${table}.${field}.`);
}

async function test(label, run) {
  await run();
  passed += 1;
  console.log(`PASS ${label}`);
}

async function createUser(label) {
  const email = `crm-${label}-${randomUUID()}@gmail.com`;
  const password = randomUUID() + "Aa1!";
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: {
      display_name: `CRM Test ${label}`,
      tsflow_signup_intent: "business_registration",
      business_name: `CRM Test Business ${label}`,
      admin_full_name: `CRM Test ${label}`,
    },
  });
  if (error || !data.user) {
    throw new Error(`Could not create isolated local auth fixture (${label}): ${error?.message ?? "user was not returned"}`);
  }
  fixtures.users.push(data.user.id);
  const client = userClient();
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data.user) throw new Error(`Could not authenticate local fixture (${label}).`);
  return { id: data.user.id, client };
}

async function createCompany(label) {
  const unique = randomUUID();
  const { data, error } = await admin.from("companies")
    .insert({ name: `CRM isolated test ${label} ${unique}`, tin: `CRM-${unique}` })
    .select("id").single();
  if (error || !data) throw new Error(`Could not create isolated company fixture (${label}).`);
  fixtures.companies.push(data.id);
  // New companies start on Basic, which has no CRM.
  const { error: planError } = await admin.from("company_plans").update({ plan: "pro" }).eq("company_id", data.id);
  if (planError) throw new Error(`Could not put the isolated company on Pro (${label}).`);
  return data.id;
}

async function addMembership(companyId, users, roles) {
  const memberships = users.map(({ id }) => ({ company_id: companyId, user_id: id, status: "Active" }));
  const { error: membershipError } = await admin.from("company_members").insert(memberships);
  if (membershipError) throw new Error("Could not create isolated membership fixtures.");
  const roleRows = users.flatMap((user) => (roles[user.id] ?? []).map((role) => ({
    company_id: companyId,
    user_id: user.id,
    role,
  })));
  if (roleRows.length) {
    const { error: rolesError } = await admin.from("user_roles").insert(roleRows);
    if (rolesError) throw new Error("Could not create isolated role fixtures.");
  }
}

async function createLead(companyId, assignedUserId, values = {}) {
  const unique = randomUUID();
  const { data, error } = await admin.from("crm_leads").insert({
    company_id: companyId,
    full_name: `CRM Contact ${unique}`,
    business_name: `CRM Business ${unique}`,
    email: `${unique}@crm-security.invalid`,
    phone: null,
    tin: `TIN-${unique}`,
    source: "Other",
    assigned_user_id: assignedUserId,
    status: "Qualified",
    created_by: assignedUserId,
    ...values,
  }).select("id").single();
  if (error || !data) throw new Error("Could not create isolated lead fixture.");
  fixtures.leads.push(data.id);
  return data.id;
}

async function createCustomer(companyId, values = {}) {
  const unique = randomUUID();
  const { data, error } = await admin.from("customers").insert({
    company_id: companyId,
    name: `CRM Customer ${unique}`,
    email: `${unique}@crm-security.invalid`,
    tin: `CUS-${unique}`,
    ...values,
  }).select("id").single();
  if (error || !data) throw new Error("Could not create isolated customer fixture.");
  fixtures.customers.push(data.id);
  return data.id;
}

async function cleanup() {
  const failures = [];
  const errorDescription = (error) => [
    error?.code,
    error?.message,
    error?.details,
    error?.hint,
  ].filter(Boolean).join(" | ") || "unknown error";

  const remove = async (label, query, bucket = failures) => {
    const { error } = await query;
    if (error) bucket.push(`${label} (${errorDescription(error)})`);
  };

  let allCompaniesCleaned = true;

  for (const companyId of fixtures.companies) {
    const companyFailures = [];

    // 1. Delete dependent Phase 7 workflow runs, webhook deliveries, approval requests,
    //    notifications, and Phase 6 child/sidecar records first.
    await remove("CRM workflow runs", admin.from("crm_workflow_runs").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM webhook deliveries", admin.from("crm_webhook_deliveries").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM approval requests", admin.from("crm_approval_requests").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM in-app notifications", admin.from("crm_in_app_notifications").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM notes", admin.from("crm_notes").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM attachments", admin.from("crm_attachments").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM account profiles", admin.from("crm_account_profiles").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM user preferences", admin.from("crm_user_preferences").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM saved reports", admin.from("crm_saved_reports").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM import jobs", admin.from("crm_import_jobs").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM recycle bin", admin.from("crm_recycle_bin").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM retention policies", admin.from("crm_retention_policies").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM org variables", admin.from("crm_org_variables").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM webforms", admin.from("crm_webforms").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM channel connections", admin.from("crm_channel_connections").delete().eq("company_id", companyId), companyFailures);

    // 2. Delete Phase 7 audited configuration records and process rules BEFORE deleting
    //    crm_settings_audit or companies (their AFTER DELETE triggers insert into crm_settings_audit).
    await remove("CRM workflows", admin.from("crm_workflows").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM assignment rules", admin.from("crm_assignment_rules").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM scoring rules", admin.from("crm_scoring_rules").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM approval processes", admin.from("crm_approval_processes").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM webhooks", admin.from("crm_webhooks").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM API tokens", admin.from("crm_api_tokens").delete().eq("company_id", companyId), companyFailures);

    // 3. Remove activity/deal records before their customer, contact and pipeline parents.
    await remove("CRM activities", admin.from("crm_activities").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM deals", admin.from("crm_deals").delete().eq("company_id", companyId), companyFailures);

    // Phase 3B tables reference pipelines/stages and must be cleared first.
    await remove("CRM pipeline stage requirements", admin.from("crm_pipeline_stage_requirements").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM pipeline board preferences", admin.from("crm_pipeline_board_preferences").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM pipeline stages", admin.from("crm_pipeline_stages").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM pipelines", admin.from("crm_pipelines").delete().eq("company_id", companyId), companyFailures);

    // Saved-view favourites reference saved views.
    await remove("CRM saved-view favourites", admin.from("crm_saved_view_preferences").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM saved views", admin.from("crm_saved_views").delete().eq("company_id", companyId), companyFailures);

    // Phase 4 custom records and permissions depend on the custom metadata.
    await remove("CRM record custom values", admin.from("crm_record_custom_values").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM custom records", admin.from("crm_custom_records").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM custom-field permissions", admin.from("crm_custom_field_permissions").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM custom layouts", admin.from("crm_layouts").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM custom fields", admin.from("crm_custom_fields").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM custom modules", admin.from("crm_custom_modules").delete().eq("company_id", companyId), companyFailures);

    // Profile/team rows have settings-audit triggers and user foreign keys.
    await remove("CRM team members", admin.from("crm_team_members").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM teams", admin.from("crm_teams").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM profile assignments", admin.from("crm_profile_assignments").delete().eq("company_id", companyId), companyFailures);

    // Clear converted lead references before deleting contact/customer parents.
    await remove("reset converted CRM lead links", admin.from("crm_leads").update({
      email: null,
      status: "Qualified",
      converted_customer_id: null,
      converted_contact_id: null,
      converted_at: null,
    }).eq("company_id", companyId).eq("status", "Converted"), companyFailures);
    await remove("CRM contacts", admin.from("crm_contacts").delete().eq("company_id", companyId), companyFailures);
    await remove("CRM leads", admin.from("crm_leads").delete().eq("company_id", companyId), companyFailures);
    await remove("customers", admin.from("customers").delete().eq("company_id", companyId), companyFailures);

    // Invitations may retain auth-user references; remove them before deleting users.
    await remove("company invitations", admin.from("company_invitations").delete().eq("company_id", companyId), companyFailures);
    await remove("company audit rows", admin.from("audit_logs").delete().eq("company_id", companyId), companyFailures);
    await remove("company memberships", admin.from("company_members").delete().eq("company_id", companyId), companyFailures);
    await remove("company roles", admin.from("user_roles").delete().eq("company_id", companyId), companyFailures);

    // 4. Deletes above can emit settings-audit events. Remove the audit rows only
    //    after all audited CRM settings/team/profile/workflow/webhook/token changes have been cleaned.
    await remove("CRM settings audit rows", admin.from("crm_settings_audit").delete().eq("company_id", companyId), companyFailures);

    // New companies seed accounting defaults; these tables use RESTRICT FKs.
    await remove("seeded inventory locations", admin.from("accounting_inventory_locations").delete().eq("company_id", companyId), companyFailures);
    await remove("seeded accounting periods", admin.from("accounting_periods").delete().eq("company_id", companyId), companyFailures);
    await remove("seeded fiscal years", admin.from("accounting_fiscal_years").delete().eq("company_id", companyId), companyFailures);
    await remove("seeded control accounts", admin.from("accounting_control_accounts").delete().eq("company_id", companyId), companyFailures);
    await remove("seeded chart of accounts", admin.from("accounting_chart_of_accounts").delete().eq("company_id", companyId), companyFailures);
    await remove("seeded accounting settings", admin.from("accounting_settings").delete().eq("company_id", companyId), companyFailures);

    // 5. Verify no company-scoped fixture records remain before deleting the company.
    const tablesToVerifyEmpty = [
      // Phase 7 workflow, automation, integration, and process data.
      "crm_workflow_runs",
      "crm_workflows",
      "crm_assignment_rules",
      "crm_scoring_rules",
      "crm_approval_requests",
      "crm_approval_processes",
      "crm_webhook_deliveries",
      "crm_webhooks",
      "crm_api_tokens",
      "crm_in_app_notifications",
      "crm_import_jobs",
      "crm_recycle_bin",
      "crm_retention_policies",
      "crm_org_variables",
      "crm_webforms",
      "crm_channel_connections",
      // Phase 6 records and user/company preferences.
      "crm_notes",
      "crm_attachments",
      "crm_account_profiles",
      "crm_user_preferences",
      "crm_saved_reports",
      // CRM activity, pipeline, saved-view, and record data.
      "crm_activities",
      "crm_deals",
      "crm_pipeline_stage_requirements",
      "crm_pipeline_board_preferences",
      "crm_pipeline_stages",
      "crm_pipelines",
      "crm_saved_view_preferences",
      "crm_saved_views",
      "crm_custom_records",
      "crm_record_custom_values",
      "crm_custom_field_permissions",
      "crm_layouts",
      "crm_custom_fields",
      "crm_custom_modules",
      "crm_team_members",
      "crm_teams",
      "crm_profile_assignments",
      "crm_contacts",
      "crm_leads",
      "customers",
      // Tenant membership, audit, and seeded accounting records.
      "company_invitations",
      "audit_logs",
      "company_members",
      "user_roles",
      "crm_settings_audit",
      "accounting_inventory_locations",
      "accounting_periods",
      "accounting_fiscal_years",
      "accounting_control_accounts",
      "accounting_chart_of_accounts",
      "accounting_settings",
    ];
    for (const table of tablesToVerifyEmpty) {
      const { data: leftover, error: verifyError } = await admin
        .from(table)
        .select("company_id")
        .eq("company_id", companyId)
        .limit(1);
      if (verifyError) {
        companyFailures.push(`verify empty ${table} (${errorDescription(verifyError)})`);
      } else if (leftover && leftover.length > 0) {
        companyFailures.push(`leftover rows remain in ${table} for company ${companyId}`);
      }
    }

    if (companyFailures.length > 0) {
      allCompaniesCleaned = false;
      failures.push(...companyFailures);
      continue;
    }

    const { error: companyDeleteError } = await admin
      .from("companies")
      .delete()
      .eq("id", companyId);

    if (companyDeleteError) {
      allCompaniesCleaned = false;
      failures.push(`company deletion (${errorDescription(companyDeleteError)})`);
      continue;
    }

    const { data: remainingCompany, error: companyVerifyError } = await admin
      .from("companies")
      .select("id")
      .eq("id", companyId)
      .maybeSingle();

    if (companyVerifyError) {
      allCompaniesCleaned = false;
      failures.push(`verify company deletion (${errorDescription(companyVerifyError)})`);
    } else if (remainingCompany) {
      allCompaniesCleaned = false;
      failures.push(`company ${companyId} still exists after cleanup`);
    }
  }

  // Do not delete fixture auth users if any company cleanup failed.
  if (allCompaniesCleaned && failures.length === 0) {
    for (const userId of fixtures.users) {
      await remove("user roles", admin.from("user_roles").delete().eq("user_id", userId));
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) failures.push(`auth user (${error.status ?? "unknown status"} | ${error.message ?? "unknown error"})`);
    }
  } else if (fixtures.users.length > 0) {
    failures.push("skipped auth user deletion because company cleanup failed");
  }

  if (failures.length) {
    throw new Error(`Local CRM fixture cleanup failed at: ${[...new Set(failures)].join("; ")}.`);
  }
}

let testRunError = null;
try {
  const companyA = await createCompany("A");
  const companyB = await createCompany("B");
  const adminA = await createUser("admin-a");
  const financeA = await createUser("finance-a");
  const staffA = await createUser("staff-a");
  const staffA2 = await createUser("staff-a2");
  const crmAdminA = await createUser("crm-admin-a");
  const salesManagerA = await createUser("sales-manager-a");
  const salesRepA = await createUser("sales-rep-a");
  const salesSupportA = await createUser("sales-support-a");
  const crmViewerA = await createUser("crm-viewer-a");
  const staffB = await createUser("staff-b");
  const superA = await createUser("super-a");
  const inactiveA = await createUser("inactive-a");

  await addMembership(companyA, [adminA, financeA, staffA, staffA2, crmAdminA, salesManagerA, salesRepA, salesSupportA, crmViewerA], {
    [adminA.id]: ["company_admin"],
    [financeA.id]: ["finance_officer"],
    [staffA.id]: ["staff_user"],
    [staffA2.id]: ["staff_user"],
  });
  await addMembership(companyB, [staffB], { [staffB.id]: ["staff_user"] });
  await addMembership(companyA, [inactiveA], { [inactiveA.id]: ["staff_user"] });
  await admin.from("company_members").update({ status: "Disabled" })
    .eq("company_id", companyA).eq("user_id", inactiveA.id);
  const crmAdminAssignment = await adminA.client.rpc("crm_assign_profile_bundle", {
    _company_id: companyA,
    _user_id: crmAdminA.id,
    _profile: "crm_admin",
  });
  assert(!crmAdminAssignment.error && Number(crmAdminAssignment.data) > 0,
    `Could not create isolated CRM administrator fixture: ${crmAdminAssignment.error?.message ?? `bundle assignment count was ${crmAdminAssignment.data ?? "null"}`}`);
  for (const [user, profile] of [
    [salesManagerA, "sales_manager"],
    [salesRepA, "sales_rep"],
    [salesSupportA, "sales_support"],
    [crmViewerA, "crm_viewer"],
  ]) {
    const assignment = await adminA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA,
      _user_id: user.id,
      _profile: profile,
    });
    assert(!assignment.error && Number(assignment.data) > 0,
      `Could not create isolated ${profile} fixture: ${assignment.error?.message ?? `bundle assignment count was ${assignment.data ?? "null"}`}`);
  }

  await test("the five CRM profiles keep their CRM-only permission boundaries", async () => {
    const permission = async (user, key, recordUserId = null) => {
      const result = await user.client.rpc("crm_has_permission", {
        _company_id: companyA,
        _permission: key,
        _record_user_id: recordUserId,
      });
      assert(!result.error, `Permission check ${key} failed: ${result.error?.message ?? "unknown error"}`);
      return result.data === true;
    };
    assert(await permission(crmAdminA, "crm.profiles.manage"), "CRM Admin lacks profile administration.");
    assert(await permission(crmAdminA, "crm.settings.manage"), "CRM Admin lacks CRM settings access.");
    assert(await permission(crmAdminA, "crm.customize"), "CRM Admin lacks CRM customization access.");
    assert(await permission(salesRepA, "crm.leads.read", salesRepA.id), "Sales Rep lacks own lead read access.");
    assert(!(await permission(salesRepA, "crm.leads.read", staffA.id)), "Sales Rep received teammate lead access.");
    assert(await permission(salesSupportA, "crm.contacts.write", salesSupportA.id), "Sales Support lacks own contact write access.");
    assert(!(await permission(salesSupportA, "crm.custom_records.read", salesSupportA.id)), "Sales Support received custom-record read access.");
    assert(!(await permission(salesSupportA, "crm.custom_records.write", salesSupportA.id)), "Sales Support received custom-record write access.");
    assert(await permission(crmViewerA, "crm.deals.read", staffA.id), "CRM Viewer lacks company-scoped deal read access.");
    assert(!(await permission(crmViewerA, "crm.deals.write", staffA.id)), "CRM Viewer received deal write access.");
    assert(!(await permission(crmViewerA, "crm.profiles.manage")), "CRM Viewer received profile administration.");
    assert(await permission(crmViewerA, "crm.custom_records.read", staffA.id), "CRM Viewer lacks approved company-scoped custom-record read access.");
    assert(!(await permission(crmViewerA, "crm.custom_records.write", staffA.id)), "CRM Viewer received custom-record write access.");
    assert(!(await permission(crmViewerA, "crm.pipelines.manage")), "CRM Viewer received pipeline configuration access.");
    const appRoles = await admin.from("user_roles").select("role").eq("company_id", companyA).eq("user_id", crmAdminA.id);
    assert(!appRoles.error && appRoles.data?.length === 0, "CRM Admin acquired a company application role.");

    const teamOne = await adminA.client.from("crm_teams").insert({ company_id: companyA, name: `CRM Sales Team ${randomUUID()}` }).select("id").single();
    const teamTwo = await adminA.client.from("crm_teams").insert({ company_id: companyA, name: `CRM Support Team ${randomUUID()}` }).select("id").single();
    assert(!teamOne.error && teamOne.data && !teamTwo.error && teamTwo.data, "Could not create two isolated CRM scope teams.");
    const firstTeamMembers = await adminA.client.from("crm_team_members").insert([
      { company_id: companyA, team_id: teamOne.data.id, user_id: salesManagerA.id },
      { company_id: companyA, team_id: teamOne.data.id, user_id: salesRepA.id },
    ]);
    const secondTeamMembers = await adminA.client.from("crm_team_members").insert([
      { company_id: companyA, team_id: teamTwo.data.id, user_id: salesSupportA.id },
      { company_id: companyA, team_id: teamTwo.data.id, user_id: staffA2.id },
    ]);
    assert(!firstTeamMembers.error && !secondTeamMembers.error, "Could not create the isolated CRM team membership fixtures.");
    assert(await permission(salesManagerA, "crm.leads.read", salesRepA.id), "Sales Manager cannot read a member of the same CRM team.");
    assert(!(await permission(salesManagerA, "crm.leads.read", salesSupportA.id)), "Sales Manager scope exposed an unrelated CRM team.");
    assert(!(await permission(salesRepA, "crm.leads.read", salesManagerA.id)), "Sales Rep own scope exposed a teammate's record.");

    const adminTargets = await crmAdminA.client.rpc("crm_list_assignment_targets", {
      _company_id: companyA, _permission: "crm.deals.assign",
    });
    assert(!adminTargets.error && adminTargets.data.some((target) => target.user_id === salesRepA.id),
      `CRM Admin could not find an eligible active CRM deal writer: ${adminTargets.error?.message ?? "target missing"}`);
    assert(!adminTargets.data.some((target) => [inactiveA.id, staffB.id].includes(target.user_id)),
      "CRM assignment target listing included an inactive or cross-company user.");
    const managerTargets = await salesManagerA.client.rpc("crm_list_assignment_targets", {
      _company_id: companyA, _permission: "crm.deals.assign", _current_owner: salesRepA.id,
    });
    assert(!managerTargets.error && managerTargets.data.some((target) => target.user_id === salesRepA.id)
      && !managerTargets.data.some((target) => target.user_id === salesSupportA.id),
      "Team-scoped CRM assignment crossed into an unrelated CRM team.");
  });

  await test("profile assignment and revocation enforce delegation, tenant, membership and self-service boundaries", async () => {
    const selfAssignment = await adminA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: adminA.id, _profile: "crm_viewer",
    });
    assert(selfAssignment.error, "Company Admin self-assigned a CRM profile.");
    const selfSingleAssignment = await adminA.client.rpc("crm_assign_profile", {
      _company_id: companyA, _user_id: adminA.id, _profile: "sales_rep", _module_key: "leads", _scope: "own",
    });
    assert(selfSingleAssignment.error, "Company Admin self-assigned an individual CRM permission.");
    const selfBundleRevocation = await adminA.client.rpc("crm_revoke_profile_bundle", {
      _company_id: companyA, _user_id: adminA.id, _profile: "sales_rep",
    });
    assert(selfBundleRevocation.error, "Company Admin revoked their own CRM profile.");
    const inactiveAssignment = await adminA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: inactiveA.id, _profile: "sales_rep",
    });
    assert(inactiveAssignment.error, "An inactive company member received a CRM profile.");
    const crossCompanyAssignment = await adminA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: staffB.id, _profile: "sales_rep",
    });
    assert(crossCompanyAssignment.error, "A user from another company received a CRM profile.");
    const managerAdminAssignment = await salesManagerA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "crm_admin",
    });
    assert(managerAdminAssignment.error, "Sales Manager granted CRM Admin privileges.");
    const managerAdminSingleAssignment = await salesManagerA.client.rpc("crm_assign_profile", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "crm_admin", _module_key: "crm", _scope: "team",
    });
    assert(managerAdminSingleAssignment.error, "Sales Manager granted CRM Admin privileges through individual assignment.");
    const managerCompanyScopeAssignment = await salesManagerA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "crm_viewer",
    });
    assert(managerCompanyScopeAssignment.error, "Sales Manager granted company-wide CRM access.");
    const crmAdminCompanyScopeAssignment = await crmAdminA.client.rpc("crm_assign_profile", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "sales_rep", _scope: "company", _module_key: "leads",
    });
    assert(crmAdminCompanyScopeAssignment.error, "CRM Admin granted a scope not present in the approved profile catalogue.");
    const crmAdminAdminAssignment = await crmAdminA.client.rpc("crm_assign_profile_bundle", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "crm_admin",
    });
    assert(crmAdminAdminAssignment.error, "CRM Admin delegated CRM Admin privileges.");
    const directPermissionWrite = await crmAdminA.client.from("crm_profile_permissions").insert({
      profile: "crm_viewer", module_key: "deals", permission_key: "crm.deals.write", scope: "company",
    });
    assert(directPermissionWrite.error, "A CRM Admin modified the fixed CRM permission catalogue directly.");
    const directAppRoleWrite = await crmAdminA.client.from("user_roles").insert({
      company_id: companyA, user_id: salesRepA.id, role: "company_admin",
    });
    assert(directAppRoleWrite.error, "A CRM Admin modified company application roles.");

    const singleAssignment = await adminA.client.rpc("crm_assign_profile", {
      _company_id: companyA, _user_id: salesRepA.id, _profile: "sales_rep", _scope: "own", _module_key: "settings",
    });
    assert(singleAssignment.error, "A single-profile assignment accepted an unsupported module/scope pair.");
    const revoked = await adminA.client.rpc("crm_revoke_profile_bundle", {
      _company_id: companyA, _user_id: crmViewerA.id, _profile: "crm_viewer",
    });
    assert(!revoked.error && Number(revoked.data) > 0,
      `Company Admin could not revoke a complete CRM profile bundle: ${revoked.error?.message ?? "no assignments removed"}`);
    const viewerAccessAfterRevocation = await crmViewerA.client.rpc("crm_has_permission", {
      _company_id: companyA, _permission: "crm.access",
    });
    assert(!viewerAccessAfterRevocation.error && viewerAccessAfterRevocation.data === false,
      "Revoking the CRM Viewer bundle did not remove CRM access.");
  });

  await test("custom date fields reject impossible dates without raising cast errors", async () => {
    const [customizePermission, customRecordsReadPermission] = await Promise.all([
      crmAdminA.client.rpc("crm_has_permission", { _company_id: companyA, _permission: "crm.customize" }),
      crmAdminA.client.rpc("crm_has_permission", { _company_id: companyA, _permission: "crm.custom_records.read" }),
    ]);
    assert(!customizePermission.error && customizePermission.data === true,
      `CRM administrator fixture lacks crm.customize: ${customizePermission.error?.message ?? "permission was false"}`);
    assert(!customRecordsReadPermission.error && customRecordsReadPermission.data === true,
      `CRM administrator fixture lacks crm.custom_records.read: ${customRecordsReadPermission.error?.message ?? "permission was false"}`);

    const moduleKey = `date_test_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const module = await crmAdminA.client.from("crm_custom_modules").insert({
      company_id: companyA,
      module_key: moduleKey,
      label: "Date validation test",
    }).select("id").single();
    assert(!module.error && module.data, `Could not create custom module fixture: ${module.error?.message ?? "no row returned"}`);
    const unauthorizedField = await salesRepA.client.from("crm_custom_fields").insert({
      company_id: companyA,
      module_key: moduleKey,
      field_key: "blocked_date",
      label: "Blocked date",
      field_type: "date",
      is_required: false,
      options: [],
      position: 0,
    });
    assert(unauthorizedField.error, "A non-customizing CRM profile created custom field metadata.");
    const field = await crmAdminA.client.from("crm_custom_fields").insert({
      company_id: companyA,
      module_key: moduleKey,
      field_key: "event_date",
      label: "Event date",
      field_type: "date",
      is_required: true,
      options: [],
      position: 0,
    });
    assert(!field.error, `Could not create date field fixture: ${field.error?.message ?? "unknown error"}`);
    const directFieldMetadata = await salesRepA.client.from("crm_custom_fields").select("field_key")
      .eq("company_id", companyA).eq("module_key", moduleKey);
    const directLayoutMetadata = await salesRepA.client.from("crm_layouts").select("name")
      .eq("company_id", companyA).eq("module_key", moduleKey);
    const directFieldPermissionMetadata = await salesRepA.client.from("crm_custom_field_permissions").select("field_key")
      .eq("company_id", companyA).eq("module_key", moduleKey);
    assert(!directFieldMetadata.error && directFieldMetadata.data?.length === 0,
      "A non-customizing CRM profile directly read custom field definitions.");
    assert(!directLayoutMetadata.error && directLayoutMetadata.data?.length === 0,
      "A non-customizing CRM profile directly read custom layouts.");
    assert(!directFieldPermissionMetadata.error && directFieldPermissionMetadata.data?.length === 0,
      "A non-customizing CRM profile directly read field permission metadata.");

    const defaultLayout = await crmAdminA.client.from("crm_layouts").select("field_order").eq("company_id", companyA).eq("module_key", moduleKey).eq("name", "Default").single();
    assert(!defaultLayout.error && Array.isArray(defaultLayout.data?.field_order) && defaultLayout.data.field_order.includes("event_date"),
      `The default layout did not include its new field: ${defaultLayout.error?.message ?? "field absent"}`);
    const savedLayout = await crmAdminA.client.from("crm_layouts").insert({
      company_id: companyA, module_key: moduleKey, name: "Event review", field_order: ["event_date"],
    }).select("name,field_order").single();
    assert(!savedLayout.error && savedLayout.data?.name === "Event review" && savedLayout.data.field_order?.[0] === "event_date",
      `A named custom layout did not persist: ${savedLayout.error?.message ?? "layout mismatch"}`);
    const invalidLayout = await crmAdminA.client.from("crm_layouts").insert({
      company_id: companyA, module_key: moduleKey, name: "Invalid layout", field_order: ["unknown_field"],
    });
    assert(invalidLayout.error, "A saved layout accepted a field that does not exist in its module.");
    const validDate = await crmAdminA.client.rpc("crm_save_custom_record", {
      _company_id: companyA, _module_key: moduleKey, _record_id: null,
      _values: { title: "Valid date fixture", event_date: "2026-12-21" },
    });
    assert(!validDate.error && typeof validDate.data === "string", `A valid ISO date was rejected: ${validDate.error?.message ?? "no row returned"}`);

    const invalidDate = await crmAdminA.client.rpc("crm_save_custom_record", {
      _company_id: companyA, _module_key: moduleKey, _record_id: null,
      _values: { title: "Invalid date fixture", event_date: "2026-02-30" },
    });
    assert(invalidDate.error?.message.includes("Invalid value for custom field event_date"),
      `An impossible date did not fail through custom-field validation: ${invalidDate.error?.message ?? "insert succeeded"}`);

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
    const partialUpdate = await crmAdminA.client.rpc("crm_save_custom_record", {
      _company_id: companyA, _module_key: moduleKey, _record_id: restrictedRecordId,
      _values: { title: "Restricted date fixture updated" },
    });
    assert(!partialUpdate.error, `A partial custom-record update failed: ${partialUpdate.error?.message ?? "unknown error"}`);
    const preservedValue = await admin.from("crm_custom_records").select("values").eq("id", restrictedRecordId).single();
    assert(!preservedValue.error && preservedValue.data.values?.event_date === "2026-12-22",
      "A partial update erased a field inaccessible to the CRM user.");
    const directJsonRead = await salesRepA.client.from("crm_custom_records").select("values").eq("id", restrictedRecordId);
    assert(directJsonRead.error, "Direct Data API access exposed custom-record JSONB despite field restrictions.");
    const directJsonWrite = await salesRepA.client.from("crm_custom_records").update({ values: { title: "bypass" } }).eq("id", restrictedRecordId);
    assert(directJsonWrite.error, "Direct Data API access modified custom-record JSONB outside the secured RPC.");
    const filteredRows = await salesRepA.client.rpc("crm_list_custom_records", { _company_id: companyA, _module_key: moduleKey });
    const filteredRecord = filteredRows.data?.find((row) => row.id === restrictedRecordId);
    assert(!filteredRows.error && filteredRecord && !("event_date" in filteredRecord.values),
      `The custom-record RPC exposed a restricted field: ${filteredRows.error?.message ?? "restricted key present"}`);
    const forbiddenFieldWrite = await salesRepA.client.rpc("crm_save_custom_record", {
      _company_id: companyA, _module_key: moduleKey, _record_id: restrictedRecordId,
      _values: { event_date: "2026-12-23" },
    });
    assert(forbiddenFieldWrite.error, "Custom record RPC accepted a field write denied by the profile override.");
    const archivedField = await crmAdminA.client.rpc("crm_delete_custom_field", {
      _company_id: companyA, _module_key: moduleKey, _field_key: "event_date",
    });
    assert(!archivedField.error && archivedField.data === true,
      `CRM Admin could not archive a custom field: ${archivedField.error?.message ?? "no field archived"}`);
    const retainedArchivedValue = await admin.from("crm_custom_records").select("values")
      .eq("id", restrictedRecordId).single();
    assert(!retainedArchivedValue.error && retainedArchivedValue.data.values?.event_date === "2026-12-22",
      "Archiving a custom field erased previously saved record data.");
    const restoredField = await crmAdminA.client.rpc("crm_restore_custom_field", {
      _company_id: companyA, _module_key: moduleKey, _field_key: "event_date",
    });
    assert(!restoredField.error && restoredField.data === true,
      `CRM Admin could not restore an archived custom field: ${restoredField.error?.message ?? "no field restored"}`);
    const forgedAudit = await salesRepA.client.from("crm_settings_audit").insert({
      company_id: companyA, action: "forged", entity_type: "crm_custom_fields", entity_id: "fake",
    });
    assert(forgedAudit.error, "An ordinary CRM user forged a settings audit event.");
  });
  const recordFields = {
    add: (user, moduleKey, fieldKey, fieldType, extra = {}) => user.client.from("crm_custom_fields").insert({
      company_id: companyA, module_key: moduleKey, field_key: fieldKey, label: extra.label ?? fieldKey, field_type: fieldType,
      is_required: false, options: [], position: 0, ...extra,
    }),
    update: (moduleKey, fieldKey, patch) => crmAdminA.client.from("crm_custom_fields").update(patch)
      .eq("company_id", companyA).eq("module_key", moduleKey).eq("field_key", fieldKey),
    list: (user, moduleKey, companyId = companyA) => user.client.rpc("crm_list_record_fields", { _company_id: companyId, _module_key: moduleKey }),
    get: (user, moduleKey, ids, companyId = companyA) => user.client.rpc("crm_get_record_custom_values", { _company_id: companyId, _module_key: moduleKey, _record_ids: ids }),
    save: (user, moduleKey, id, values, companyId = companyA) => user.client.rpc("crm_save_record_custom_values", { _company_id: companyId, _module_key: moduleKey, _record_id: id, _values: values }),
  };
  const fine = (result, what) => { assert(!result.error, `${what} failed: ${result.error?.message}`); return result.data; };
  const refused = (result, what, message) => {
    assert(result.error, `${what} was accepted.`);
    if (message) assert(result.error.message.includes(message), `${what} failed for another reason: ${result.error.message}`);
  };

  await test("custom fields on leads, contacts and deals follow each record's own access rules", async () => {
    refused(await crmAdminA.client.from("crm_custom_modules").insert({ company_id: companyA, module_key: "leads", label: "Fake leads" }), "A custom module named leads");
    refused(await recordFields.add(salesRepA, "leads", "branch", "text"), "A field added by a sales rep");
    refused(await recordFields.add(crmAdminA, "invoices", "branch", "text"), "A field on an unknown module", "Custom module does not exist");
    fine(await recordFields.add(crmAdminA, "leads", "branch", "text", { label: "Preferred branch" }), "Adding a text field");
    fine(await recordFields.add(crmAdminA, "leads", "seats", "number"), "Adding a number field");
    fine(await recordFields.add(crmAdminA, "leads", "start_on", "date"), "Adding a date field");
    fine(await recordFields.add(crmAdminA, "leads", "vip", "boolean"), "Adding a yes/no field");
    fine(await recordFields.add(crmAdminA, "leads", "tier", "select", { options: ["Gold", "Silver"] }), "Adding a pick list");

    const own = await createLead(companyA, salesRepA.id);
    const other = await createLead(companyA, staffA.id);
    const all = { branch: "Lekki", seats: 12, start_on: "2026-12-21", vip: false, tier: "Gold" };
    assert(JSON.stringify(Object.entries(fine(await recordFields.save(salesRepA, "leads", own, all), "Saving every field type")).sort()) === JSON.stringify(Object.entries(all).sort()), "Saved values changed on the way in.");
    fine(await recordFields.save(crmAdminA, "leads", other, { branch: "Ikeja" }), "An administrator's save");
    // An earlier test revoked this viewer.
    fine(await adminA.client.rpc("crm_assign_profile_bundle", { _company_id: companyA, _user_id: crmViewerA.id, _profile: "crm_viewer" }), "Restoring the viewer");
    const visible = fine(await recordFields.get(salesRepA, "leads", [own, other]), "Reading values");
    assert(visible.length === 1 && visible[0].record_id === own, "A sales rep read values from someone else's lead.");
    refused(await recordFields.save(salesRepA, "leads", other, { branch: "Yaba" }), "Saving on someone else's lead", "cannot edit this record");
    assert(fine(await recordFields.get(crmViewerA, "leads", [own, other]), "A viewer's read").length === 2, "A CRM viewer could not read values.");
    refused(await recordFields.save(crmViewerA, "leads", own, { branch: "Yaba" }), "A viewer's save", "cannot edit this record");

    for (const [name, values] of Object.entries({ date: { start_on: "2026-02-30" }, number: { seats: "12" }, boolean: { vip: "yes" }, option: { tier: "Bronze" }, unknown: { nope: "x" } })) {
      refused(await recordFields.save(salesRepA, "leads", own, values), `A bad ${name} value`);
    }
    fine(await recordFields.save(salesRepA, "leads", own, { seats: null }), "Clearing a field");
    const cleared = fine(await recordFields.get(salesRepA, "leads", [own]), "Reading after clearing")[0].values;
    assert(!("seats" in cleared) && cleared.branch === "Lekki", "Clearing one field changed another.");

    refused(await recordFields.list(staffB, "leads"), "Another company listing fields", "Company access denied");
    refused(await recordFields.get(staffB, "leads", [own]), "Another company reading values", "Company access denied");
    assert(fine(await recordFields.get(staffB, "leads", [own], companyB), "A cross-company lookup").length === 0, "Values leaked through another company.");
    refused(await recordFields.save(staffB, "leads", own, {}, companyB), "A cross-company save", "cannot edit this record");
    refused(await userClient().rpc("crm_list_record_fields", { _company_id: companyA, _module_key: "leads" }), "A signed-out request");
    refused(await salesRepA.client.from("crm_record_custom_values").select("*"), "Reading the values table directly");
    refused(await crmAdminA.client.from("crm_record_custom_values").insert({ company_id: companyA, module_key: "leads", record_id: own, values: {} }), "Writing the values table directly");
  });

  await test("custom modules search, filter, assign, annotate, delete and restore within each person's access", async () => {
    const moduleKey = `work_${randomUUID().replaceAll("-", "").slice(0, 20)}`;
    const noteCustomer = await createCustomer(companyA);
    const args = { _company_id: companyA, _module_key: moduleKey };
    const query = async (user, extra = {}) => fine(await user.client.rpc("crm_query_custom_records", { ...args, _limit: 100, ...extra }), "Querying records");
    const titles = (page) => page.rows.map((row) => row.values.title);
    const where = (field, op, value) => ({ _filters: { match: "all", conditions: [{ field, op, value }] } });

    refused(await salesRepA.client.from("crm_custom_modules").insert({ company_id: companyA, module_key: `${moduleKey.slice(0, 30)}_x`, label: "Blocked", icon: "truck" }), "A module created by a sales rep");
    refused(await crmAdminA.client.from("crm_custom_modules").insert({ company_id: companyA, module_key: moduleKey, label: "Jobs", icon: "<svg>" }), "An unsafe icon name");
    fine(await crmAdminA.client.from("crm_custom_modules").insert({ company_id: companyA, module_key: moduleKey, label: "Jobs", singular_label: "Job", icon: "truck", position: 2 }), "Creating a module");
    fine(await recordFields.add(crmAdminA, moduleKey, "stage", "select", { options: ["Open", "Done"] }), "Adding a pick list");
    fine(await recordFields.add(crmAdminA, moduleKey, "cost", "number"), "Adding a number");
    fine(await recordFields.add(crmAdminA, moduleKey, "due_on", "date"), "Adding a date");
    const save = async (user, values, id = null) => fine(await user.client.rpc("crm_save_custom_record", { ...args, _record_id: id, _values: values }), "Saving a record");
    const mine = await save(salesRepA, { title: "Alpha site", stage: "Open", cost: 9, due_on: "2026-12-01" });
    const theirs = await save(crmAdminA, { title: "beta depot", stage: "Done", cost: 100, due_on: "2026-12-20" });
    await save(crmAdminA, { title: "Gamma yard" });

    const all = await query(crmAdminA, { _sort_field: "title", _sort_desc: false, _count_by: "stage" });
    assert(all.total === 3 && titles(all).join() === "Alpha site,beta depot,Gamma yard", `Records were not sorted by title: ${titles(all)}`);
    assert(all.groups.Open === 1 && all.groups.Done === 1 && all.groups[""] === 1, "Counts by pick list were wrong.");
    assert(titles(await query(crmAdminA, { _sort_field: "cost", _sort_desc: true })).join() === "beta depot,Alpha site,Gamma yard", "Numbers were not sorted as numbers with empty values last.");
    const second = await query(crmAdminA, { _sort_field: "title", _sort_desc: false, _limit: 1, _offset: 1 });
    assert(second.total === 3 && titles(second).join() === "beta depot", "Paging returned the wrong record.");
    for (const [name, extra, expected] of [
      ["search", { _search: "DEPOT" }, 1], ["pick list", where("stage", "eq", "Open"), 1], ["pick list set", where("stage", "in", ["Open", "Done"]), 2],
      ["not equal", where("stage", "neq", "Open"), 2], ["empty", where("cost", "empty"), 1], ["number", where("cost", "gt", 10), 1],
      ["date", where("due_on", "lte", "2026-12-01"), 1], ["owner", where("@owner_id", "eq", salesRepA.id), 1], ["created", where("@created_at", "gte", "2020-01-01T00:00:00.000Z"), 3],
      ["nested any", { _filters: { match: "any", conditions: [{ field: "stage", op: "eq", value: "Done" }], groups: [{ match: "all", conditions: [{ field: "title", op: "starts", value: "gam" }, { field: "cost", op: "empty" }] }] } }, 2],
    ]) assert((await query(crmAdminA, extra)).total === expected, `The ${name} filter returned the wrong number of records.`);
    refused(await crmAdminA.client.rpc("crm_query_custom_records", { ...args, ...where("title", "regex", "x") }), "An unknown filter operator");

    const repView = await query(salesRepA);
    assert(repView.total === 1 && repView.rows[0].id === mine && repView.rows[0].can_write === true, "A sales rep saw records they do not own.");
    assert((await query(salesRepA, { _record_id: theirs })).total === 0, "A sales rep opened someone else's record by its id.");
    fine(await crmAdminA.client.from("crm_custom_field_permissions").insert({ company_id: companyA, module_key: moduleKey, field_key: "cost", profile: "sales_rep", can_read: false, can_write: false }), "Hiding a field");
    assert(!("cost" in (await query(salesRepA)).rows[0].values), "A hidden field was returned.");
    assert((await query(salesRepA, where("cost", "gt", 1))).total === 0 && (await query(salesRepA, { _search: "9" })).total === 0, "A hidden field could be found by filtering or searching.");
    assert(!("9" in (await query(salesRepA, { _count_by: "cost" })).groups), "A hidden field leaked through counts.");
    refused(await staffB.client.rpc("crm_query_custom_records", args), "Another company's query");
    refused(await userClient().rpc("crm_query_custom_records", args), "A signed-out query");

    const targets = fine(await crmAdminA.client.rpc("crm_list_custom_record_owners", args), "Listing owners");
    assert(targets.some((row) => row.user_id === salesRepA.id) && !targets.some((row) => row.user_id === staffB.id), "The list of possible owners was wrong.");
    refused(await salesRepA.client.rpc("crm_assign_custom_records", { ...args, _record_ids: [theirs], _owner_id: salesRepA.id }), "Taking over someone else's record");
    refused(await crmAdminA.client.rpc("crm_assign_custom_records", { ...args, _record_ids: [theirs], _owner_id: staffB.id }), "Assigning to another company");
    fine(await crmAdminA.client.rpc("crm_assign_custom_records", { ...args, _record_ids: [theirs], _owner_id: salesRepA.id }), "Assigning a record");
    assert((await query(salesRepA)).total === 2, "The new owner could not see the record.");

    const note = (user, recordId, companyId = companyA) => user.client.from("crm_notes").insert({ company_id: companyId, custom_record_id: recordId, body: "Call the site manager", created_by: user.id }).select("id").single();
    const noteId = fine(await note(salesRepA, mine), "Adding a note").id;
    refused(await note(crmViewerA, mine), "A viewer's note");
    refused(await note(staffB, mine), "Another company's note");
    refused(await salesRepA.client.from("crm_notes").insert({ company_id: companyA, custom_record_id: mine, customer_id: noteCustomer, body: "Mixed link", created_by: salesRepA.id }), "A note linked to two kinds of record");
    const outsiderNotes = await staffB.client.from("crm_notes").select("id").eq("id", noteId);
    assert(outsiderNotes.error || outsiderNotes.data.length === 0, "Another company read a note.");

    refused(await salesRepA.client.rpc("crm_delete_custom_records", { ...args, _record_ids: [mine] }), "A sales rep's delete");
    assert(fine(await crmAdminA.client.rpc("crm_delete_custom_records", { ...args, _record_ids: [mine] }), "Deleting a record") === 1, "The record was not deleted.");
    assert((await query(crmAdminA)).total === 2, "A deleted record was still listed.");
    const binned = fine(await crmAdminA.client.from("crm_recycle_bin").select("id,label,module_key").eq("company_id", companyA).in("original_id", [mine, noteId]), "Reading the recycle bin");
    assert(binned.length === 1 && binned[0].module_key === "custom_records" && binned[0].label === "Alpha site", "The recycle bin did not hold exactly the deleted record.");
    refused(await salesRepA.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned[0].id }), "A sales rep's restore");
    fine(await crmAdminA.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned[0].id }), "Restoring a record");
    const back = await query(salesRepA, { _record_id: mine });
    assert(back.total === 1 && back.rows[0].values.due_on === "2026-12-01", "The restored record was not the same.");
    assert(fine(await salesRepA.client.from("crm_notes").select("id").eq("custom_record_id", mine), "Reading restored notes").length === 1, "The record's note was not restored.");
  });

  await test("Sales Support uses contact fields without custom-module access", async () => {
    const customer = await createCustomer(companyA);
    const contact = fine(await admin.from("crm_contacts").insert({ company_id: companyA, customer_id: customer, full_name: "Support contact", assigned_user_id: salesSupportA.id, created_by: salesSupportA.id }).select("id").single(), "Contact fixture");
    fine(await recordFields.add(crmAdminA, "contacts", "language", "text"), "Adding a contact field");
    assert(fine(await recordFields.list(salesSupportA, "contacts"), "Listing contact fields").some((field) => field.field_key === "language" && field.can_write), "Sales Support cannot use a contact field.");
    fine(await recordFields.save(salesSupportA, "contacts", contact.id, { language: "Yoruba" }), "Saving a contact field");
    refused(await recordFields.list(salesSupportA, "deals"), "Sales Support listing deal fields", "not permitted");
  });

  await test("field restrictions hide and protect values without widening record access", async () => {
    const lead = await createLead(companyA, salesRepA.id);
    const other = await createLead(companyA, staffA.id);
    fine(await recordFields.add(crmAdminA, "leads", "margin", "number", { is_required: true }), "Adding a required field");
    fine(await crmAdminA.client.from("crm_custom_field_permissions").insert([
      { company_id: companyA, module_key: "leads", field_key: "margin", profile: "sales_rep", can_read: false, can_write: false },
      { company_id: companyA, module_key: "leads", field_key: "tier", profile: "sales_rep", can_read: true, can_write: false },
      { company_id: companyA, module_key: "leads", field_key: "branch", profile: "sales_rep", can_read: true, can_write: true },
    ]), "Restricting fields");
    const listed = fine(await recordFields.list(salesRepA, "leads"), "Listing restricted fields");
    assert(!listed.some((field) => field.field_key === "margin"), "A hidden field was listed.");
    assert(listed.find((field) => field.field_key === "tier")?.can_write === false, "A read-only field was listed as editable.");
    refused(await recordFields.save(crmAdminA, "leads", lead, { branch: "Lekki" }), "Leaving a required field empty", "margin is required");
    fine(await recordFields.save(crmAdminA, "leads", lead, { margin: 30, tier: "Gold" }), "Saving restricted fields as an administrator");
    refused(await recordFields.save(salesRepA, "leads", lead, { margin: 1 }), "Writing a hidden field");
    refused(await recordFields.save(salesRepA, "leads", lead, { tier: "Silver" }), "Writing a read-only field", "cannot edit tier");
    const returned = fine(await recordFields.save(salesRepA, "leads", lead, { branch: "Yaba" }), "Saving an allowed field");
    assert(!("margin" in returned), "Saving returned a hidden value.");
    assert(!("margin" in fine(await recordFields.get(salesRepA, "leads", [lead]), "Reading restricted values")[0].values), "A hidden value was returned.");
    const kept = fine(await admin.from("crm_record_custom_values").select("values").eq("record_id", lead).single(), "Reading stored values").values;
    assert(kept.margin === 30 && kept.tier === "Gold", "A save erased a field its author cannot edit.");
    const newLead = await createLead(companyA, salesRepA.id);
    fine(await recordFields.save(salesRepA, "leads", newLead, { branch: "Yaba" }), "Saving when a required field is hidden from the author");
    refused(await recordFields.save(salesRepA, "leads", other, { branch: "Yaba" }), "A field permission opening another person's lead", "cannot edit this record");
  });

  await test("archiving keeps values, and used types and options are protected", async () => {
    const lead = await createLead(companyA, staffA.id);
    fine(await recordFields.save(crmAdminA, "leads", lead, { margin: 5, tier: "Silver" }), "Saving fixture values");
    refused(await recordFields.update("leads", "margin", { field_type: "text" }), "Changing a used field's type", "Field type cannot change");
    refused(await recordFields.update("leads", "tier", { options: ["Gold"] }), "Removing a used option", "cannot remove a value");
    const change = (action) => crmAdminA.client.rpc(action, { _company_id: companyA, _module_key: "leads", _field_key: "tier" });
    fine(await change("crm_delete_custom_field"), "Archiving a field");
    assert(!("tier" in fine(await recordFields.get(crmAdminA, "leads", [lead]), "Reading an archived field")[0].values), "An archived field is still shown.");
    refused(await recordFields.save(crmAdminA, "leads", lead, { tier: "Gold" }), "Saving an archived field", "Unknown custom field");
    fine(await change("crm_restore_custom_field"), "Restoring a field");
    assert(fine(await recordFields.get(crmAdminA, "leads", [lead]), "Reading a restored field")[0].values.tier === "Silver", "Restoring a field lost its values.");
    fine(await admin.from("crm_leads").delete().eq("id", lead), "Deleting a lead");
    assert(fine(await admin.from("crm_record_custom_values").select("record_id").eq("record_id", lead), "Looking for leftovers").length === 0, "Deleted records left values behind.");
  });

  await test("conversion copies matching fields, keeps contact values and never fails", async () => {
    fine(await recordFields.add(crmAdminA, "contacts", "branch", "text"), "Adding a matching field");
    fine(await recordFields.add(crmAdminA, "contacts", "seats", "text"), "Adding a field with another type");
    fine(await recordFields.add(crmAdminA, "contacts", "tier", "select", { options: ["Silver"] }), "Adding a pick list with fewer options");
    fine(await recordFields.add(crmAdminA, "contacts", "vip", "boolean"), "Adding a second matching field");
    fine(await recordFields.add(crmAdminA, "contacts", "consent", "boolean", { is_required: true }), "Adding a required contact field");
    const email = `${randomUUID()}@crm-security.invalid`;
    const customer = await createCustomer(companyA);
    const contact = fine(await admin.from("crm_contacts").insert({ company_id: companyA, customer_id: customer, full_name: "Existing contact", email, assigned_user_id: staffA.id, created_by: staffA.id }).select("id").single(), "Contact fixture");
    fine(await recordFields.save(crmAdminA, "contacts", contact.id, { branch: "Abuja", consent: true }), "Saving contact values");
    const lead = await createLead(companyA, staffA.id, { email });
    fine(await recordFields.save(crmAdminA, "leads", lead, { margin: 9, branch: "Lekki", seats: 4, tier: "Gold", vip: true }), "Saving lead values");
    const converted = fine(await adminA.client.rpc("crm_convert_lead", { p_lead_id: lead, p_existing_customer_id: customer }), "Converting the lead");
    assert(converted.contact_id === contact.id, "Conversion did not link the existing contact.");
    const values = fine(await recordFields.get(crmAdminA, "contacts", [contact.id]), "Reading contact values")[0].values;
    assert(JSON.stringify(Object.entries(values).sort()) === JSON.stringify([["branch", "Abuja"], ["consent", true], ["vip", true]]), `Unexpected contact values: ${JSON.stringify(values)}`);
    assert(fine(await recordFields.get(crmAdminA, "leads", [lead]), "Reading lead values")[0].values.branch === "Lekki", "Conversion changed the lead's own values.");
    refused(await recordFields.save(crmAdminA, "leads", lead, { branch: "Yaba" }), "Editing a converted lead", "Converted leads");

    const fresh = await createLead(companyA, staffA.id);
    fine(await recordFields.save(crmAdminA, "leads", fresh, { margin: 2, branch: "Ibadan" }), "Saving new lead values");
    const created = fine(await adminA.client.rpc("crm_convert_lead", { p_lead_id: fresh, p_existing_customer_id: null }), "Converting with a missing required contact field");
    assert(fine(await recordFields.get(crmAdminA, "contacts", [created.contact_id]), "Reading new contact values")[0].values.branch === "Ibadan", "A new contact did not receive the lead's value.");
  });

  const superRole = await admin.from("user_roles").insert({
    company_id: null,
    user_id: superA.id,
    role: "super_admin",
  });
  assert(!superRole.error, "Could not create isolated super-admin fixture.");

  const sharedViewFixture = await adminA.client.from("crm_saved_views").insert({
    company_id: companyA,
    module_key: "leads",
    name: `Shared favourite fixture ${randomUUID()}`,
    visibility: "shared",
    filters: { version: 1, match: "all", conditions: [] },
    columns: [],
    sort: { field: "created_at", direction: "desc" },
    created_by: adminA.id,
  }).select("id").single();
  assert(!sharedViewFixture.error && sharedViewFixture.data, "Could not create shared saved-view fixture.");

  const personalViewFixture = await staffA.client.from("crm_saved_views").insert({
    company_id: companyA,
    module_key: "leads",
    name: `Private favourite fixture ${randomUUID()}`,
    visibility: "personal",
    filters: { version: 1, match: "all", conditions: [] },
    columns: [],
    sort: { field: "created_at", direction: "desc" },
    created_by: staffA.id,
  }).select("id").single();
  assert(!personalViewFixture.error && personalViewFixture.data, "A staff member could not create their personal saved-view fixture.");

  const foreignViewFixture = await staffB.client.from("crm_saved_views").insert({
    company_id: companyB,
    module_key: "leads",
    name: `Foreign saved-view fixture ${randomUUID()}`,
    visibility: "personal",
    filters: { version: 1, match: "all", conditions: [] },
    columns: [],
    sort: { field: "created_at", direction: "desc" },
    created_by: staffB.id,
  }).select("id").single();
  assert(!foreignViewFixture.error && foreignViewFixture.data, "Could not create foreign-company saved-view fixture.");

  await test("nested version-2 filter groups can be persisted in saved views", async () => {
    const nestedView = await staffA.client.from("crm_saved_views").insert({
      company_id: companyA,
      module_key: "leads",
      name: `Nested filter fixture ${randomUUID()}`,
      visibility: "personal",
      filters: {
        version: 2,
        match: "all",
        conditions: [],
        groups: [{
          match: "any",
          conditions: [{ id: "status-qualified", field: "status", operator: "is", value: "Qualified" }],
        }],
      },
      columns: [],
      sort: { field: "created_at", direction: "desc" },
      created_by: staffA.id,
    }).select("id").single();
    assert(!nestedView.error && nestedView.data, `Nested filter view was not persisted: ${nestedView.error?.message ?? "no row returned"}`);
  });

  await test("saved-view favourites are per-user, tenant-scoped, and respect personal-view visibility", async () => {
    const firstFavorite = await staffA.client.from("crm_saved_view_preferences").insert({
      company_id: companyA, user_id: staffA.id, saved_view_id: sharedViewFixture.data.id,
    });
    assert(!firstFavorite.error, `A member could not favourite a shared view: ${firstFavorite.error?.message ?? "unknown error"}`);

    const secondFavorite = await staffA2.client.from("crm_saved_view_preferences").insert({
      company_id: companyA, user_id: staffA2.id, saved_view_id: sharedViewFixture.data.id,
    });
    assert(!secondFavorite.error, `A second member could not independently favourite the same shared view: ${secondFavorite.error?.message ?? "unknown error"}`);

    const firstOwnRows = await staffA.client.from("crm_saved_view_preferences").select("saved_view_id").eq("user_id", staffA.id);
    assert(!firstOwnRows.error && firstOwnRows.data?.some((row) => row.saved_view_id === sharedViewFixture.data.id), "The first member could not read their own favourite.");

    const crossUserRows = await staffA.client.from("crm_saved_view_preferences").select("saved_view_id").eq("user_id", staffA2.id);
    assert(!crossUserRows.error && crossUserRows.data?.length === 0, "A member read another user's favourite preferences.");

    const privateViewAttempt = await staffA2.client.from("crm_saved_view_preferences").insert({
      company_id: companyA, user_id: staffA2.id, saved_view_id: personalViewFixture.data.id,
    });
    assert(privateViewAttempt.error, "A coworker favourited another member's private saved view.");

    const crossCompanyAttempt = await staffA.client.from("crm_saved_view_preferences").insert({
      company_id: companyA, user_id: staffA.id, saved_view_id: foreignViewFixture.data.id,
    });
    assert(crossCompanyAttempt.error, "A member created a favourite pointing at a different company's saved view.");
  });

  const ownedLead = await createLead(companyA, staffA.id);
  const colleagueLead = await createLead(companyA, staffA2.id);

  const foreignLead = await createLead(companyB, staffB.id);

  await test("activity-aware lead search facets respect parent visibility and caller RLS", async () => {
    const beforeSummary = await staffA.client.from("crm_leads_search")
      .select("related_activity_count, open_activity_count, overdue_activity_count")
      .eq("id", ownedLead).single();
    assert(!beforeSummary.error && beforeSummary.data, `Could not read the baseline lead activity summary: ${beforeSummary.error?.message ?? "no row returned"}`);
    const overdueActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: ownedLead,
      customer_id: null,
      contact_id: null,
      deal_id: null,
      assigned_user_id: staffA.id,
      activity_type: "Task",
      subject: `Overdue lead facet ${randomUUID()}`,
      due_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      completed_at: null,
    }).select("id").single();
    assert(!overdueActivity.error && overdueActivity.data, `Could not create the activity facet fixture: ${overdueActivity.error?.message ?? "no row returned"}`);
    fixtures.activities.push(overdueActivity.data.id);

    const summary = await staffA.client.from("crm_leads_search")
      .select("related_activity_count, open_activity_count, overdue_activity_count, has_open_activity, has_overdue_activity, last_activity_type")
      .eq("id", ownedLead).single();
    assert(!summary.error
      && summary.data?.related_activity_count === beforeSummary.data.related_activity_count + 1
      && summary.data.open_activity_count === beforeSummary.data.open_activity_count + 1
      && summary.data.overdue_activity_count === beforeSummary.data.overdue_activity_count + 1
      && summary.data.has_open_activity === true
      && summary.data.has_overdue_activity === true
      && summary.data.last_activity_type === "Task",
      `The activity-aware lead search view did not expose the expected facets: ${summary.error?.message ?? "unexpected summary"}`);

    const foreignSummary = await staffA.client.from("crm_leads_search")
      .select("id, related_activity_count").eq("id", foreignLead);
    assert(!foreignSummary.error && foreignSummary.data?.length === 0, "The invoker-secured lead search view exposed a foreign-company lead.");
  });

  await test("bulk lead actions enforce staff ownership, finance read-only access, tenant boundaries and batch limits", async () => {
    const staffStatus = await staffA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [ownedLead], p_status: "Contacted", p_update_assignee: false, p_assigned_user_id: null,
    });
    assert(!staffStatus.error && Number(staffStatus.data) === 1, `A staff owner could not bulk update their own lead: ${staffStatus.error?.message ?? "unexpected count"}`);
    await expectNoChange("crm_leads", ownedLead, "status", "Contacted");

    const mixedOwnership = await staffA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [ownedLead, colleagueLead], p_status: "Qualified", p_update_assignee: false, p_assigned_user_id: null,
    });
    assert(mixedOwnership.error, "A staff member bulk-updated a coworker's lead together with an owned lead.");
    await expectNoChange("crm_leads", ownedLead, "status", "Contacted");

    const financeUpdate = await financeA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [ownedLead], p_status: "New", p_update_assignee: false, p_assigned_user_id: null,
    });
    assert(financeUpdate.error, "A finance officer changed a lead status despite read-only CRM access.");
    await expectNoChange("crm_leads", ownedLead, "status", "Contacted");

    const crossTenant = await adminA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [ownedLead, foreignLead], p_status: "Qualified", p_update_assignee: false, p_assigned_user_id: null,
    });
    assert(crossTenant.error, "A company admin bulk-updated a lead from another tenant.");
    await expectNoChange("crm_leads", ownedLead, "status", "Contacted");

    const oversized = await adminA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: Array.from({ length: 51 }, () => randomUUID()),
      p_status: "New", p_update_assignee: false, p_assigned_user_id: null,
    });
    assert(oversized.error, "The lead bulk RPC accepted more than 50 record IDs.");

    const assignFixture = await createLead(companyA, staffA.id);
    const adminAssign = await adminA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [assignFixture], p_status: null, p_update_assignee: true, p_assigned_user_id: staffA2.id,
    });
    assert(!adminAssign.error && Number(adminAssign.data) === 1, `A company admin could not bulk assign an active staff owner: ${adminAssign.error?.message ?? "unexpected count"}`);
    await expectNoChange("crm_leads", assignFixture, "assigned_user_id", staffA2.id);

    const financeAssign = await financeA.client.rpc("crm_bulk_update_leads", {
      p_lead_ids: [assignFixture], p_status: null, p_update_assignee: true, p_assigned_user_id: staffA.id,
    });
    assert(financeAssign.error, "A finance officer bulk-assigned a lead.");
    await expectNoChange("crm_leads", assignFixture, "assigned_user_id", staffA2.id);
  });


  await test("activity-aware lead search supports stable server pagination on large tenant datasets", async () => {
    const largeDatasetIds = [];
    for (let offset = 0; offset < 120; offset += 40) {
      const rows = Array.from({ length: 40 }, () => {
        const unique = randomUUID();
        return {
          company_id: companyA,
          full_name: `CRM pagination fixture ${unique}`,
          business_name: `CRM pagination business ${unique}`,
          email: `${unique}@crm-security.invalid`,
          phone: null,
          tin: `PAG-${unique}`,
          source: "Other",
          assigned_user_id: staffA.id,
          status: "Qualified",
          created_by: staffA.id,
        };
      });
      const inserted = await admin.from("crm_leads").insert(rows).select("id");
      assert(!inserted.error && inserted.data?.length === 40, `Could not create large-dataset fixtures: ${inserted.error?.message ?? "unexpected row count"}`);
      const batchIds = inserted.data.map((row) => row.id);
      largeDatasetIds.push(...batchIds);
      fixtures.leads.push(...batchIds);
    }

    const selectedIds = [...largeDatasetIds, foreignLead];
    const fetchPage = (from, to) => staffA.client.from("crm_leads_search")
      .select("id", { count: "exact" })
      .eq("company_id", companyA)
      .in("id", selectedIds)
      .order("id", { ascending: true })
      .range(from, to);
    const [first, second, third] = await Promise.all([fetchPage(0, 49), fetchPage(50, 99), fetchPage(100, 149)]);
    assert(!first.error && !second.error && !third.error, "One or more paginated lead-search requests failed.");
    assert(first.count === 120 && second.count === 120 && third.count === 120, "The exact count changed across server pages or included a foreign-tenant record.");
    assert(first.data?.length === 50 && second.data?.length === 50 && third.data?.length === 20, "The large lead dataset did not return 50/50/20 server pages.");
    const combinedIds = [...(first.data ?? []), ...(second.data ?? []), ...(third.data ?? [])].map((row) => row.id);
    assert(new Set(combinedIds).size === 120, "Server pagination returned duplicate leads across pages.");
    assert(largeDatasetIds.every((id) => combinedIds.includes(id)), "Server pagination omitted an accessible lead.");
    assert(!combinedIds.includes(foreignLead), "The activity-aware search view exposed a foreign-tenant lead.");
  });

  await test("staff can read only assigned leads while company admins can read all company leads", async () => {
    const { data: foreignData, error: foreignError } = await staffA.client.from("crm_leads").select("id").eq("id", foreignLead);
    assert(!foreignError && foreignData?.length === 0, "A Company A staff member read a Company B lead.");
    const { data: colleagueData, error: colleagueError } = await staffA.client.from("crm_leads").select("id").eq("id", colleagueLead);
    assert(!colleagueError && colleagueData?.length === 0, "Staff read a coworker's lead.");
    const { data: managerData, error: managerError } = await adminA.client.from("crm_leads").select("id").eq("id", colleagueLead);
    assert(!managerError && managerData?.length === 1, "A company admin could not read a company lead.");
  });

  await test("finance officers receive company-wide CRM lead and activity read access", async () => {
    const { data, error } = await financeA.client.from("crm_leads").select("id").eq("company_id", companyA);
    assert(!error && data?.length >= 2, "A finance officer could not read company-wide CRM leads.");
    const { data: foreignData, error: foreignError } = await financeA.client.from("crm_leads").select("id").eq("id", foreignLead);
    assert(!foreignError && foreignData?.length === 0, "A finance officer read a lead from another company.");
    const { error: insertError } = await financeA.client.from("crm_leads").insert({
      company_id: companyA,
      full_name: "Finance CRM access test",
      assigned_user_id: financeA.id,
    });
    assert(insertError, "A finance officer created a CRM lead.");
    const leadName = await readField("crm_leads", ownedLead, "full_name");
    await financeA.client.from("crm_leads").update({ full_name: "Finance unauthorized edit" }).eq("id", ownedLead);
    await expectNoChange("crm_leads", ownedLead, "full_name", leadName);
    const leadDelete = await financeA.client.from("crm_leads").delete().eq("id", ownedLead);
    assert(leadDelete.error, "A finance officer deleted a CRM lead.");
  });

  await test("inactive memberships and super admins receive no implicit tenant CRM access", async () => {
    const inactiveData = await inactiveA.client.from("crm_leads").select("id").eq("company_id", companyA);
    assert(!inactiveData.error && inactiveData.data?.length === 0, "An inactive member read CRM leads.");
    const superData = await superA.client.from("crm_leads").select("id").eq("company_id", companyA);
    assert(!superData.error && superData.data?.length === 0, "A super admin received implicit tenant CRM access.");
  });

  await test("staff cannot create a lead assigned to a coworker", async () => {
    const email = `wrong-assignment-${randomUUID()}@crm-security.invalid`;
    const { error } = await staffA.client.from("crm_leads").insert({
      company_id: companyA,
      full_name: "Wrong assignment test",
      email,
      assigned_user_id: staffA2.id,
    }).select("id").single();
    assert(error, "An ordinary staff user created a lead assigned to another member.");
    const { data } = await admin.from("crm_leads").select("id").eq("email", email);
    assert(data?.length === 0, "A denied lead insert persisted.");
  });

  await test("staff can edit an assigned lead but not another staff member's lead", async () => {
    const colleagueName = await readField("crm_leads", colleagueLead, "full_name");
    await staffA.client.from("crm_leads").update({ full_name: "Unauthorized edit" }).eq("id", colleagueLead);
    await expectNoChange("crm_leads", colleagueLead, "full_name", colleagueName);
    const { error } = await staffA.client.from("crm_leads").update({ notes: "Owner edit allowed" }).eq("id", ownedLead);
    assert(!error, "The assigned lead owner could not edit their lead.");
  });

  await test("staff cannot reassign a lead; company admins can", async () => {
    await staffA.client.from("crm_leads").update({ assigned_user_id: staffA2.id }).eq("id", ownedLead);
    await expectNoChange("crm_leads", ownedLead, "assigned_user_id", staffA.id);
    await financeA.client.from("crm_leads").update({ assigned_user_id: staffA2.id }).eq("id", ownedLead);
    await expectNoChange("crm_leads", ownedLead, "assigned_user_id", staffA.id);
    const { error } = await adminA.client.from("crm_leads").update({ assigned_user_id: staffA2.id }).eq("id", ownedLead);
    assert(!error, "A company admin could not reassign a lead.");
    await expectNoChange("crm_leads", ownedLead, "assigned_user_id", staffA2.id);
    const restore = await adminA.client.from("crm_leads").update({ assigned_user_id: staffA.id }).eq("id", ownedLead);
    assert(!restore.error, "A company admin could not restore the isolated lead assignment.");
  });

  const crossCompanyCustomer = await createCustomer(companyB);
  const crossTenantLinkLead = await createLead(companyA, staffA.id);
  const unqualifiedLead = await createLead(companyA, staffA.id, { status: "Unqualified" });
  await test("conversion rejects unassigned staff, unqualified leads, finance roles, and cross-company customers", async () => {
    const unauthorized = await staffA.client.rpc("crm_convert_lead", {
      p_lead_id: colleagueLead,
      p_existing_customer_id: null,
    });
    assert(unauthorized.error, "Staff converted a lead assigned to a coworker.");
    const financeConversion = await financeA.client.rpc("crm_convert_lead", {
      p_lead_id: ownedLead,
      p_existing_customer_id: null,
    });
    assert(financeConversion.error, "A finance officer converted a lead without a CRM role.");
    const unqualified = await adminA.client.rpc("crm_convert_lead", {
      p_lead_id: unqualifiedLead,
      p_existing_customer_id: null,
    });
    assert(unqualified.error, "An unqualified lead was converted through the direct RPC.");
    await expectNoChange("crm_leads", unqualifiedLead, "status", "Unqualified");
    const crossTenant = await adminA.client.rpc("crm_convert_lead", {
      p_lead_id: crossTenantLinkLead,
      p_existing_customer_id: crossCompanyCustomer,
    });
    assert(crossTenant.error, "A lead was linked to a customer in another company.");
  });

  const duplicateCustomer = await createCustomer(companyA, {
    name: "Northwind   Traders",
    email: "duplicate-customer@crm-security.invalid",
    tin: "DUPLICATE-CUSTOMER-TIN",
  });
  const duplicateLead = await createLead(companyA, staffA.id, {
    business_name: " northwind traders ",
    email: "duplicate-lead@crm-security.invalid",
    tin: "DIFFERENT-LEAD-TIN",
  });
  await test("normalized business-name duplicate conversion is rejected", async () => {
    const result = await adminA.client.rpc("crm_convert_lead", {
      p_lead_id: duplicateLead,
      p_existing_customer_id: null,
    });
    assert(result.error, "A duplicate customer was created from a normalized business-name match.");
    await expectNoChange("crm_leads", duplicateLead, "status", "Qualified");
    assert(fixtures.customers.includes(duplicateCustomer), "Duplicate fixture was not created.");
  });

  const staffConvertibleLead = await createLead(companyA, staffA.id);
  let staffConvertedContactId = "";
  let staffConvertedCustomerId = "";
  await test("staff can convert a lead assigned to them through the RPC", async () => {
    const result = await staffA.client.rpc("crm_convert_lead", {
      p_lead_id: staffConvertibleLead,
      p_existing_customer_id: null,
    });
    assert(!result.error
      && typeof result.data?.customer_id === "string"
      && typeof result.data?.contact_id === "string",
      "Assigned staff could not convert their lead into an account and contact.");
    staffConvertedContactId = result.data.contact_id;
    staffConvertedCustomerId = result.data.customer_id;
    await expectNoChange("crm_leads", staffConvertibleLead, "status", "Converted");
  });

  await test("contacts are tenant-scoped and visible only to their authorized CRM roles", async () => {
    const ownContact = await staffA.client.from("crm_contacts").select("id")
      .eq("id", staffConvertedContactId);
    assert(!ownContact.error && ownContact.data?.length === 1, "Assigned staff could not read the contact created from their lead.");

    const coworkerContact = await staffA2.client.from("crm_contacts").select("id")
      .eq("id", staffConvertedContactId);
    assert(!coworkerContact.error && coworkerContact.data?.length === 0, "A coworker read another staff member's contact.");

    const financeContact = await financeA.client.from("crm_contacts").select("id")
      .eq("id", staffConvertedContactId);
    assert(!financeContact.error && financeContact.data?.length === 1, "Finance could not read company contacts.");

    const foreignContact = await staffB.client.from("crm_contacts").select("id")
      .eq("id", staffConvertedContactId);
    assert(!foreignContact.error && foreignContact.data?.length === 0, "A different company read this contact.");

    const originalName = await readField("crm_contacts", staffConvertedContactId, "full_name");
    await staffA2.client.from("crm_contacts")
      .update({ full_name: "Unauthorized contact edit" }).eq("id", staffConvertedContactId);
    await expectNoChange("crm_contacts", staffConvertedContactId, "full_name", originalName);

    const deleteAttempt = await staffA.client.from("crm_contacts").delete()
      .eq("id", staffConvertedContactId);
    assert(deleteAttempt.error, "An authenticated staff user deleted a CRM contact.");
  });

  await test("staff can create contacts assigned to themselves, while finance cannot create contacts", async () => {
    const created = await staffA.client.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: staffConvertedCustomerId,
      full_name: `Additional CRM contact ${randomUUID()}`,
      assigned_user_id: staffA.id,
      is_primary: false,
    }).select("id").single();
    assert(!created.error && created.data, "Staff could not create a contact assigned to themselves.");

    const financeCreated = await financeA.client.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: staffConvertedCustomerId,
      full_name: `Unauthorized finance contact ${randomUUID()}`,
      assigned_user_id: financeA.id,
      is_primary: false,
    }).select("id").single();
    assert(financeCreated.error, "Finance created a contact despite read-only contact permissions.");
  });

  await test("staff can log an activity against their assigned contact", async () => {
    const created = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: null,
      customer_id: staffConvertedCustomerId,
      contact_id: staffConvertedContactId,
      activity_type: "Task",
      subject: `Contact follow-up ${randomUUID()}`,
    }).select("id").single();
    assert(!created.error && created.data, "Staff could not create a follow-up for their assigned contact.");
    fixtures.activities.push(created.data.id);

    const coworkerRead = await staffA2.client.from("crm_activities").select("id")
      .eq("id", created.data.id);
    assert(!coworkerRead.error && coworkerRead.data?.length === 0, "A coworker read a contact activity outside their assignment.");
  });

  await test("converting a lead to an existing account reuses its matching contact", async () => {
    const existingEmail = await readField("crm_leads", staffConvertibleLead, "email");
    const reuseLead = await createLead(companyA, staffA.id, { email: existingEmail });
    const result = await staffA.client.rpc("crm_convert_lead", {
      p_lead_id: reuseLead,
      p_existing_customer_id: staffConvertedCustomerId,
    });
    assert(!result.error && result.data?.contact_id === staffConvertedContactId,
      "Lead conversion created a duplicate contact instead of reusing the matching account contact.");
    await expectNoChange("crm_leads", reuseLead, "converted_contact_id", staffConvertedContactId);
  });

  const convertibleLead = await createLead(companyA, staffA.id);
  await test("authorized conversion atomically creates and links a same-company customer with audit", async () => {
    const result = await adminA.client.rpc("crm_convert_lead", {
      p_lead_id: convertibleLead,
      p_existing_customer_id: null,
    });
    assert(!result.error
      && typeof result.data?.customer_id === "string"
      && typeof result.data?.contact_id === "string",
      "An authorized same-company lead-to-account/contact conversion failed.");
    const converted = await admin.from("crm_leads").select("status, converted_customer_id, converted_contact_id, converted_at")
      .eq("id", convertibleLead).single();
    assert(!converted.error && converted.data?.status === "Converted"
      && converted.data.converted_customer_id === result.data.customer_id
      && converted.data.converted_contact_id === result.data.contact_id
      && converted.data.converted_at,
      "The account, contact and lead conversion were not linked atomically.");
    const customer = await admin.from("customers").select("company_id")
      .eq("id", result.data.customer_id).single();
    assert(!customer.error && customer.data?.company_id === companyA, "Conversion created a customer outside the lead company.");
    const contact = await admin.from("crm_contacts")
      .select("company_id, customer_id, source_lead_id, assigned_user_id")
      .eq("id", result.data.contact_id).single();
    assert(!contact.error
      && contact.data?.company_id === companyA
      && contact.data?.customer_id === result.data.customer_id
      && contact.data?.source_lead_id === convertibleLead
      && contact.data?.assigned_user_id === staffA.id,
      "Conversion did not create the matching same-company contact with the lead owner.");
    const audit = await admin.from("audit_logs").select("id").eq("company_id", companyA)
      .eq("action", "CRM lead converted to customer").limit(1);
    assert(!audit.error && audit.data?.length, "The conversion did not write its audit record.");
  });

  const financeCustomer = await createCustomer(companyA);
  await test("CRM Admins can log and complete customer-account activities within the tenant", async () => {
    const created = await crmAdminA.client.from("crm_activities").insert({
      company_id: companyA, lead_id: null, customer_id: financeCustomer, contact_id: null, deal_id: null,
      assigned_user_id: crmAdminA.id, activity_type: "Task", subject: `CRM Admin account activity ${randomUUID()}`,
    }).select("id").single();
    assert(!created.error && created.data, `CRM Admin could not log an account activity: ${created.error?.message ?? "no row returned"}`);
    fixtures.activities.push(created.data.id);
    const completed = await crmAdminA.client.from("crm_activities").update({ completed_at: new Date().toISOString() })
      .eq("id", created.data.id).select("completed_at").single();
    assert(!completed.error && completed.data?.completed_at, `CRM Admin could not complete an account activity: ${completed.error?.message ?? "no row returned"}`);
    const foreignCustomer = await createCustomer(companyB);
    const crossTenant = await crmAdminA.client.from("crm_activities").insert({
      company_id: companyA, lead_id: null, customer_id: foreignCustomer, contact_id: null, deal_id: null,
      assigned_user_id: crmAdminA.id, activity_type: "Task", subject: `Cross-tenant account activity ${randomUUID()}`,
    });
    assert(crossTenant.error, "CRM Admin linked a customer activity to another tenant's account.");
  });
  await test("finance can create lead and customer activities but only edit its own activities", async () => {
    const leadSubject = `Finance lead activity ${randomUUID()}`;
    const leadCreated = await financeA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: ownedLead,
      customer_id: null,
      activity_type: "Note",
      subject: leadSubject,
    }).select("id").single();
    assert(!leadCreated.error && leadCreated.data, "A finance officer could not create a lead activity.");
    fixtures.activities.push(leadCreated.data.id);

    const customerSubject = `Finance customer activity ${randomUUID()}`;
    const customerCreated = await financeA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: null,
      customer_id: financeCustomer,
      activity_type: "Note",
      subject: customerSubject,
    }).select("id").single();
    assert(!customerCreated.error && customerCreated.data, "A finance officer could not create a customer activity.");
    fixtures.activities.push(customerCreated.data.id);

    const readAll = await financeA.client.from("crm_activities").select("id").eq("company_id", companyA);
    assert(!readAll.error && readAll.data?.length >= 2, "A finance officer could not read company-wide CRM activities.");
    const foreignActivityRead = await financeA.client.from("crm_activities").select("id").eq("company_id", companyB);
    assert(!foreignActivityRead.error && foreignActivityRead.data?.length === 0, "A finance officer read another company's activities.");

    const ownUpdate = await financeA.client.from("crm_activities")
      .update({ details: "Finance internal note" }).eq("id", customerCreated.data.id);
    assert(!ownUpdate.error, "A finance officer could not update its own activity.");
    await expectNoChange("crm_activities", customerCreated.data.id, "details", "Finance internal note");

    const staffActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: ownedLead,
      customer_id: null,
      activity_type: "Task",
      subject: `Staff activity ${randomUUID()}`,
    }).select("id").single();
    assert(!staffActivity.error && staffActivity.data, "Could not create staff activity fixture.");
    fixtures.activities.push(staffActivity.data.id);

    await financeA.client.from("crm_activities")
      .update({ details: "Unauthorized finance edit" }).eq("id", staffActivity.data.id);
    await expectNoChange("crm_activities", staffActivity.data.id, "details", null);

    const financeDelete = await financeA.client.from("crm_activities").delete().eq("id", customerCreated.data.id);
    assert(financeDelete.error, "A finance officer deleted a CRM activity.");
  });

  let activity = "";
  await test("staff can create activities only for assigned leads", async () => {
    const subject = `CRM activity ${randomUUID()}`;
    const created = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: ownedLead,
      customer_id: null,
      activity_type: "Task",
      subject,
    }).select("id").single();
    assert(!created.error && created.data, "Staff could not create an activity for their assigned lead.");
    activity = created.data.id;
    fixtures.activities.push(activity);
    const coworkerRead = await staffA2.client.from("crm_activities").select("id").eq("id", activity);
    assert(!coworkerRead.error && coworkerRead.data?.length === 0, "Staff read an activity for a lead assigned to someone else.");
    const coworkerActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: colleagueLead,
      customer_id: null,
      activity_type: "Task",
      subject: `CRM coworker activity ${randomUUID()}`,
    }).select("id").single();
    assert(coworkerActivity.error, "Staff created an activity on a coworker's lead.");

    const customerActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: null,
      customer_id: financeCustomer,
      activity_type: "Note",
      subject: `Staff customer activity ${randomUUID()}`,
    }).select("id").single();
    assert(customerActivity.error, "Staff created a customer activity.");

    const foreignSubject = `CRM cross-company activity ${randomUUID()}`;
    const foreignParent = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      lead_id: foreignLead,
      customer_id: null,
      activity_type: "Task",
      subject: foreignSubject,
    }).select("id").single();
    assert(foreignParent.error, "A member created an activity for a lead in another company.");
    const persisted = await admin.from("crm_activities").select("id").eq("subject", foreignSubject);
    assert(persisted.data?.length === 0, "The denied cross-company activity persisted.");
  });

  await test("activity creators may complete their own activity, but coworkers cannot", async () => {
    await staffA2.client.from("crm_activities").update({ completed_at: new Date().toISOString() }).eq("id", activity);
    await expectNoChange("crm_activities", activity, "completed_at", null);
    const { error } = await staffA.client.from("crm_activities")
      .update({ completed_at: new Date().toISOString() }).eq("id", activity);
    assert(!error, "An activity creator could not update their own activity.");
    const managerUpdate = await adminA.client.from("crm_activities")
      .update({ details: "Manager oversight" }).eq("id", activity);
    assert(!managerUpdate.error, "A company admin could not manage a company activity.");
    await expectNoChange("crm_activities", activity, "details", "Manager oversight");
  });

  await test("CRM users cannot change activity parent or delete leads", async () => {
    const parentChange = await adminA.client.from("crm_activities")
      .update({ lead_id: ownedLead }).eq("id", activity);
    assert(parentChange.error, "An authenticated manager changed an activity parent despite column grants.");
    const deletion = await staffA.client.from("crm_leads").delete().eq("id", ownedLead);
    assert(deletion.error, "An authenticated user deleted a lead despite the absence of DELETE grants.");
  });

  const { data: defaultPipeline, error: pipelineError } = await admin.from("crm_pipelines")
    .select("id").eq("company_id", companyA).eq("is_default", true).eq("is_active", true).single();
  assert(!pipelineError && defaultPipeline, "The company default sales pipeline was not seeded.");
  const { data: pipelineStages, error: stagesError } = await admin.from("crm_pipeline_stages")
    .select("id, name, is_won, is_lost").eq("company_id", companyA).eq("pipeline_id", defaultPipeline.id).eq("is_active", true);
  assert(!stagesError && pipelineStages?.length >= 6, "The default sales stages were not seeded.");
  const qualificationStage = pipelineStages.find((stage) => stage.name === "Qualification");
  const proposalStage = pipelineStages.find((stage) => stage.name === "Proposal");
  const lostStage = pipelineStages.find((stage) => stage.is_lost);
  const wonStage = pipelineStages.find((stage) => stage.is_won);
  assert(qualificationStage && proposalStage && lostStage && wonStage, "Required open, proposal, won or lost sales stages are missing.");
  await test("all CRM roles can read pipeline metadata but only company admins can configure it", async () => {
    const staffPipelines = await staffA.client.from("crm_pipelines").select("id").eq("company_id", companyA);
    assert(!staffPipelines.error && staffPipelines.data?.length >= 1, "Staff could not read the company pipeline list.");
    const financePipelines = await financeA.client.from("crm_pipelines").select("id").eq("company_id", companyA);
    assert(!financePipelines.error && financePipelines.data?.length >= 1, "Finance could not read the company pipeline list.");
    const staffCreate = await staffA.client.rpc("crm_create_pipeline", { p_company_id: companyA, p_name: `Staff forbidden pipeline ${randomUUID()}` });
    assert(staffCreate.error, "A staff user created a pipeline.");
    const financeCreate = await financeA.client.rpc("crm_create_pipeline", { p_company_id: companyA, p_name: `Finance forbidden pipeline ${randomUUID()}` });
    assert(financeCreate.error, "A finance-only user created a pipeline.");
    const adminCreate = await adminA.client.rpc("crm_create_pipeline", { p_company_id: companyA, p_name: `Admin test pipeline ${randomUUID()}` });
    assert(!adminCreate.error && typeof adminCreate.data === "string", "A company admin could not create a pipeline.");
    const adminStages = await admin.from("crm_pipeline_stages").select("id, position").eq("company_id", companyA).eq("pipeline_id", adminCreate.data).order("position");
    assert(!adminStages.error && adminStages.data?.length === 6, "A new pipeline was not initialized with all six standard stages.");
    const staffDefault = await staffA.client.rpc("crm_set_default_pipeline", { p_pipeline_id: defaultPipeline.id });
    assert(staffDefault.error, "A staff user changed the company's default pipeline.");
    const financeDefault = await financeA.client.rpc("crm_set_default_pipeline", { p_pipeline_id: defaultPipeline.id });
    assert(financeDefault.error, "A finance-only user changed the company's default pipeline.");
    const adminDefault = await adminA.client.rpc("crm_set_default_pipeline", { p_pipeline_id: adminCreate.data });
    assert(!adminDefault.error, "A company admin could not set the default pipeline.");
    const defaultCheck = await admin.from("crm_pipelines").select("id").eq("company_id", companyA).eq("is_default", true).eq("is_active", true).single();
    assert(!defaultCheck.error && defaultCheck.data?.id === adminCreate.data, "Default pipeline assignment did not update correctly.");
    const stageIds = adminStages.data.map((stage) => stage.id);
    const staffReorder = await staffA.client.rpc("crm_reorder_pipeline_stages", { p_pipeline_id: adminCreate.data, p_stage_ids: [...stageIds].reverse() });
    assert(staffReorder.error, "A staff user reordered pipeline stages.");
    const adminReorder = await adminA.client.rpc("crm_reorder_pipeline_stages", { p_pipeline_id: adminCreate.data, p_stage_ids: [...stageIds].reverse() });
    assert(!adminReorder.error, "A company admin could not reorder pipeline stages.");
    const staffStageUpdate = await staffA.client.from("crm_pipeline_stages").update({ name: "Staff stage edit" }).eq("pipeline_id", defaultPipeline.id).eq("name", "Qualification");
    assert(!staffStageUpdate.error, "Unexpected SQL error while checking the staff stage-update policy.");
    const stageName = await admin.from("crm_pipeline_stages").select("name").eq("pipeline_id", defaultPipeline.id).eq("name", "Qualification").single();
    assert(!stageName.error && stageName.data?.name === "Qualification", "A staff user modified pipeline stage configuration.");
  });


  const dealAccount = await createCustomer(companyA);

  const insertDeal = (actor, ownerId, title, accountId = dealAccount) => actor.client.from("crm_deals").insert({
    company_id: companyA,
    pipeline_id: defaultPipeline.id,
    stage_id: qualificationStage.id,
    account_id: accountId,
    title,
    amount: 125000,
    currency: "NGN",
    owner_id: ownerId,
  }).select("id").single();

  let staffOwnedDealId = "";
  let adminAssignedDealId = "";
  await test("staff can create and read their own deal, while coworkers cannot read it", async () => {
    const created = await insertDeal(staffA, staffA.id, `CRM staff deal ${randomUUID()}`);
    assert(!created.error && created.data, `Assigned staff could not create a deal: ${created.error?.message ?? "no row returned"}`);
    staffOwnedDealId = created.data.id;
    const ownRead = await staffA.client.from("crm_deals").select("id").eq("id", staffOwnedDealId);
    assert(!ownRead.error && ownRead.data?.length === 1, "Deal owner could not read their deal.");
    const coworkerRead = await staffA2.client.from("crm_deals").select("id").eq("id", staffOwnedDealId);
    assert(!coworkerRead.error && coworkerRead.data?.length === 0, "A coworker read another staff member's deal.");
    const foreignRead = await staffB.client.from("crm_deals").select("id").eq("id", staffOwnedDealId);
    assert(!foreignRead.error && foreignRead.data?.length === 0, "Another company read this deal.");
  });

  await test("company admins can assign deals to active CRM staff, but not finance-only users", async () => {
    const assigned = await insertDeal(adminA, staffA2.id, `CRM admin-assigned deal ${randomUUID()}`);
    assert(!assigned.error && assigned.data, `Company admin could not assign a deal to active staff: ${assigned.error?.message ?? "no row returned"}`);
    adminAssignedDealId = assigned.data.id;
    const financeOwner = await insertDeal(adminA, financeA.id, `CRM invalid finance owner ${randomUUID()}`);
    assert(financeOwner.error, "A company admin assigned a deal to a finance-only user.");
    const staffReassignment = await staffA.client.from("crm_deals")
      .update({ owner_id: staffA2.id }).eq("id", staffOwnedDealId);
    assert(staffReassignment.error, "Staff reassigned a deal to a coworker.");
    await expectNoChange("crm_deals", staffOwnedDealId, "owner_id", staffA.id);
  });


  await test("bulk deal assignment and stage moves are tenant-safe, bounded and use normal transition rules", async () => {
    const bulkAssignedDeal = await insertDeal(staffA, staffA.id, `CRM bulk assigned deal ${randomUUID()}`);
    assert(!bulkAssignedDeal.error && bulkAssignedDeal.data, `Could not create bulk assignment fixture: ${bulkAssignedDeal.error?.message ?? "no row returned"}`);

    const adminAssign = await adminA.client.rpc("crm_bulk_assign_deals", {
      p_deal_ids: [bulkAssignedDeal.data.id], p_owner_id: staffA2.id,
    });
    assert(!adminAssign.error && Number(adminAssign.data) === 1, `A company admin could not bulk assign a deal: ${adminAssign.error?.message ?? "unexpected count"}`);
    await expectNoChange("crm_deals", bulkAssignedDeal.data.id, "owner_id", staffA2.id);

    const staffAssign = await staffA2.client.rpc("crm_bulk_assign_deals", {
      p_deal_ids: [bulkAssignedDeal.data.id], p_owner_id: staffA.id,
    });
    assert(staffAssign.error, "A staff member bulk-reassigned a deal.");
    const financeAssign = await financeA.client.rpc("crm_bulk_assign_deals", {
      p_deal_ids: [bulkAssignedDeal.data.id], p_owner_id: staffA.id,
    });
    assert(financeAssign.error, "A finance officer bulk-reassigned a deal.");

    const inaccessibleDealId = randomUUID();
    const crossTenantAssign = await adminA.client.rpc("crm_bulk_assign_deals", {
      p_deal_ids: [bulkAssignedDeal.data.id, inaccessibleDealId], p_owner_id: staffA.id,
    });
    assert(crossTenantAssign.error, "A company admin bulk-assigned an inaccessible or missing deal.");
    await expectNoChange("crm_deals", bulkAssignedDeal.data.id, "owner_id", staffA2.id);

    const oversizedAssign = await adminA.client.rpc("crm_bulk_assign_deals", {
      p_deal_ids: Array.from({ length: 51 }, () => randomUUID()), p_owner_id: staffA.id,
    });
    assert(oversizedAssign.error, "The deal bulk assignment RPC accepted more than 50 record IDs.");

    const firstBulkStageDeal = await insertDeal(staffA, staffA.id, `CRM bulk stage one ${randomUUID()}`);
    const secondBulkStageDeal = await insertDeal(staffA, staffA.id, `CRM bulk stage two ${randomUUID()}`);
    assert(!firstBulkStageDeal.error && firstBulkStageDeal.data && !secondBulkStageDeal.error && secondBulkStageDeal.data,
      "Could not create both bulk stage fixtures.");
    const bulkIds = [firstBulkStageDeal.data.id, secondBulkStageDeal.data.id];
    const staffStageMove = await staffA.client.rpc("crm_bulk_move_deals_stage", {
      p_deal_ids: bulkIds, p_stage_id: proposalStage.id,
    });
    assert(!staffStageMove.error && Number(staffStageMove.data) === 2,
      `A staff owner could not bulk move two ordinary open deals: ${staffStageMove.error?.message ?? "unexpected count"}`);
    const dealActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: bulkIds[0],
      lead_id: null,
      customer_id: dealAccount,
      contact_id: null,
      assigned_user_id: staffA.id,
      activity_type: "Task",
      subject: `Overdue deal facet ${randomUUID()}`,
      due_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      completed_at: null,
    }).select("id").single();
    assert(!dealActivity.error && dealActivity.data, `Could not create deal activity facet fixture: ${dealActivity.error?.message ?? "no row returned"}`);
    fixtures.activities.push(dealActivity.data.id);
    const dealSummary = await staffA.client.from("crm_deals_search")
      .select("related_activity_count, overdue_activity_count, has_overdue_activity, stage_age_days")
      .eq("id", bulkIds[0]).single();
    assert(!dealSummary.error && dealSummary.data?.related_activity_count === 1
      && dealSummary.data.overdue_activity_count === 1 && dealSummary.data.has_overdue_activity === true,
      `The activity-aware deal view did not expose activity facets: ${dealSummary.error?.message ?? "unexpected summary"}`);

    const bulkHistory = await admin.from("crm_deal_stage_history").select("deal_id, to_stage_id, changed_by")
      .in("deal_id", bulkIds).eq("to_stage_id", proposalStage.id);
    assert(!bulkHistory.error && bulkHistory.data?.length === 2
      && bulkHistory.data.every((row) => row.changed_by === staffA.id),
      "Bulk stage moves did not create attributable history for every deal.");

    const financeStageMove = await financeA.client.rpc("crm_bulk_move_deals_stage", {
      p_deal_ids: [bulkIds[0]], p_stage_id: qualificationStage.id,
    });
    assert(financeStageMove.error, "A finance officer bulk-moved a deal stage.");
    const lostStageMove = await staffA.client.rpc("crm_bulk_move_deals_stage", {
      p_deal_ids: bulkIds, p_stage_id: lostStage.id,
    });
    assert(lostStageMove.error, "A bulk stage move bypassed the required lost-deal reason workflow.");
    const inaccessibleStageMove = await staffA2.client.rpc("crm_bulk_move_deals_stage", {
      p_deal_ids: [bulkIds[0]], p_stage_id: qualificationStage.id,
    });
    assert(inaccessibleStageMove.error, "A coworker bulk-moved another owner's deal.");

    const closedFixture = await insertDeal(staffA, staffA.id, `CRM closed deal cannot batch reopen ${randomUUID()}`);
    assert(!closedFixture.error && closedFixture.data, "Could not create closed-deal fixture.");
    const closed = await staffA.client.rpc("crm_move_deal_stage", {
      p_deal_id: closedFixture.data.id, p_stage_id: wonStage.id, p_change_reason: null,
    });
    assert(!closed.error, `Could not prepare the Won deal fixture: ${closed.error?.message ?? "unknown error"}`);
    const reopenInBulk = await staffA.client.rpc("crm_bulk_move_deals_stage", {
      p_deal_ids: [closedFixture.data.id], p_stage_id: proposalStage.id,
    });
    assert(reopenInBulk.error, "A bulk action reopened a Won deal without an explicit per-record transition.");
  });
  await test("finance can read company deals but cannot create or edit deals", async () => {
    const companyDeals = await financeA.client.from("crm_deals").select("id").eq("company_id", companyA);
    assert(!companyDeals.error && (companyDeals.data?.length ?? 0) >= 2, "Finance could not read all company deals.");
    const foreignDeals = await financeA.client.from("crm_deals").select("id").eq("company_id", companyB);
    assert(!foreignDeals.error && foreignDeals.data?.length === 0, "Finance read deals from another company.");
    const createAttempt = await insertDeal(financeA, financeA.id, `CRM finance create denied ${randomUUID()}`);
    assert(createAttempt.error, "A finance-only user created a deal.");
    const originalTitle = await readField("crm_deals", staffOwnedDealId, "title");
    await financeA.client.from("crm_deals")
      .update({ title: "Finance unauthorized deal edit" }).eq("id", staffOwnedDealId);
    await expectNoChange("crm_deals", staffOwnedDealId, "title", originalTitle);
  });

  await test("deal creation rejects a customer account from another company", async () => {
    const crossCompany = await insertDeal(adminA, staffA.id, `CRM cross-company account denied ${randomUUID()}`, crossCompanyCustomer);
    assert(crossCompany.error, "A deal was linked to a customer account from another company.");
  });

  await test("stage changes require deal ownership or company-admin authority and cannot be written directly", async () => {
    const coworkerMove = await staffA2.client.rpc("crm_move_deal_stage", {
      p_deal_id: staffOwnedDealId, p_stage_id: proposalStage.id, p_change_reason: null,
    });
    assert(coworkerMove.error, "A coworker moved another staff member's deal.");
    const directUpdate = await staffA.client.from("crm_deals")
      .update({ stage_id: proposalStage.id }).eq("id", staffOwnedDealId);
    assert(directUpdate.error, "A client directly changed the protected deal stage_id column.");
    const moved = await staffA.client.rpc("crm_move_deal_stage", {
      p_deal_id: staffOwnedDealId, p_stage_id: proposalStage.id, p_change_reason: null,
    });
    assert(!moved.error, `The assigned deal owner could not move their deal: ${moved.error?.message ?? "unknown error"}`);
    const history = await staffA.client.from("crm_deal_stage_history").select("from_stage_id, to_stage_id, changed_by, change_reason")
      .eq("deal_id", staffOwnedDealId).order("changed_at", { ascending: false }).limit(1).single();
    assert(!history.error && history.data?.from_stage_id === qualificationStage.id
      && history.data?.to_stage_id === proposalStage.id
      && history.data?.changed_by === staffA.id,
      "The stage transition did not create an attributable history row.");
    const editHistory = await staffA.client.from("crm_deal_stage_history")
      .update({ change_reason: "Client forged history" }).eq("deal_id", staffOwnedDealId);
    assert(editHistory.error, "An authenticated client modified immutable deal stage history.");
  });

  await test("lost-deal transitions enforce reason length and persist the reason atomically", async () => {
    const shortReason = await staffA.client.rpc("crm_move_deal_stage", {
      p_deal_id: staffOwnedDealId, p_stage_id: lostStage.id, p_change_reason: "No",
    });
    assert(shortReason.error, "A lost-deal transition accepted a reason shorter than three characters.");
    const longReason = await staffA.client.rpc("crm_move_deal_stage", {
      p_deal_id: staffOwnedDealId, p_stage_id: lostStage.id, p_change_reason: "x".repeat(2001),
    });
    assert(longReason.error, "A lost-deal transition accepted a reason longer than 2000 characters.");
    const reason = "Customer deferred the purchase after budget review.";
    const moved = await staffA.client.rpc("crm_move_deal_stage", {
      p_deal_id: staffOwnedDealId, p_stage_id: lostStage.id, p_change_reason: reason,
    });
    assert(!moved.error, `A valid lost-deal transition failed: ${moved.error?.message ?? "unknown error"}`);
    const history = await staffA.client.from("crm_deal_stage_history").select("to_stage_id, changed_by, change_reason")
      .eq("deal_id", staffOwnedDealId).order("changed_at", { ascending: false }).limit(1).single();
    assert(!history.error && history.data?.to_stage_id === lostStage.id
      && history.data?.changed_by === staffA.id && history.data?.change_reason === reason,
      "The lost-deal reason was not stored in the same stage-history row as the transition.");
  });

  await test("assigned deal staff can edit their own deal but not a coworker's assigned deal", async () => {
    const ownUpdate = await staffA2.client.from("crm_deals")
      .update({ description: "Owner updated deal context" }).eq("id", adminAssignedDealId);
    assert(!ownUpdate.error, "The assigned deal owner could not edit their own deal.");
    const coworkerUpdate = await staffA.client.from("crm_deals")
      .update({ description: "Unauthorized coworker update" }).eq("id", adminAssignedDealId);
    assert(!coworkerUpdate.error, "Unexpected database error during coworker update attempt.");
    await expectNoChange("crm_deals", adminAssignedDealId, "description", "Owner updated deal context");
  });
  await test("deal activities follow deal ownership, finance read access, and account integrity", async () => {
    const staffCreated = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: null,
      assigned_user_id: staffA.id,
      activity_type: "Task",
      subject: `Owned deal follow-up ${randomUUID()}`,
    }).select("id").single();
    assert(!staffCreated.error && staffCreated.data, `Deal owner could not create a deal activity: ${staffCreated.error?.message ?? "no row returned"}`);
    fixtures.activities.push(staffCreated.data.id);

    const dealContact = await admin.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: dealAccount,
      full_name: `Contact assigned to coworker ${randomUUID()}`,
      assigned_user_id: staffA2.id,
      is_primary: false,
      is_active: true,
      created_by: adminA.id,
    }).select("id").single();
    assert(!dealContact.error && dealContact.data, `Could not create CRM contact fixture for deal access test: ${dealContact.error?.message ?? "no row returned"}`);
    const dealOwnerCannotReadCoworkerContact = await staffA.client.from("crm_contacts")
      .select("id").eq("id", dealContact.data.id);
    assert(!dealOwnerCannotReadCoworkerContact.error && dealOwnerCannotReadCoworkerContact.data?.length === 0,
      "Deal ownership exposed a coworker's contact outside its deal activity relationship.");

    const contactLinkedActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: dealContact.data.id,
      assigned_user_id: staffA.id,
      activity_type: "Note",
      subject: `Deal activity with coworker contact ${randomUUID()}`,
    }).select("id").single();
    assert(!contactLinkedActivity.error && contactLinkedActivity.data, `Deal owner could not log against a same-account contact: ${contactLinkedActivity.error?.message ?? "no row returned"}`);
    fixtures.activities.push(contactLinkedActivity.data.id);
    const contactOwnerCannotReadDealActivity = await staffA2.client.from("crm_activities").select("id").eq("id", contactLinkedActivity.data.id);
    assert(!contactOwnerCannotReadDealActivity.error && contactOwnerCannotReadDealActivity.data?.length === 0, "Contact assignment exposed a deal activity to a staff member who does not own the deal.");
    const contactOwnerCannotLogOnDeal = await staffA2.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: dealContact.data.id,
      assigned_user_id: staffA2.id,
      activity_type: "Task",
      subject: `Unauthorized coworker contact deal activity ${randomUUID()}`,
    }).select("id").single();
    assert(contactOwnerCannotLogOnDeal.error, "Contact assignment let a staff member create an activity on another owner's deal.");

    const mismatchedAccountContact = await admin.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: financeCustomer,
      full_name: `Contact from another account ${randomUUID()}`,
      assigned_user_id: staffA2.id,
      is_primary: false,
      is_active: true,
      created_by: adminA.id,
    }).select("id").single();
    assert(!mismatchedAccountContact.error && mismatchedAccountContact.data,
      `Could not create the mismatched-account contact fixture: ${mismatchedAccountContact.error?.message ?? "no row returned"}`);

    const mismatchedContactActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: mismatchedAccountContact.data.id,
      assigned_user_id: staffA.id,
      activity_type: "Note",
      subject: `Mismatched account contact should be rejected ${randomUUID()}`,
    }).select("id").single();
    assert(mismatchedContactActivity.error,
      "A deal activity accepted a contact belonging to a different customer account.");

    const crossCompanyContact = await admin.from("crm_contacts").insert({
      company_id: companyB,
      customer_id: crossCompanyCustomer,
      full_name: `Contact from another company ${randomUUID()}`,
      assigned_user_id: staffB.id,
      is_primary: false,
      is_active: true,
      created_by: staffB.id,
    }).select("id").single();
    assert(!crossCompanyContact.error && crossCompanyContact.data,
      `Could not create cross-company contact fixture: ${crossCompanyContact.error?.message ?? "no row returned"}`);
    const crossCompanyContactActivity = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: crossCompanyContact.data.id,
      assigned_user_id: staffA.id,
      activity_type: "Note",
      subject: `Cross-company contact should be rejected ${randomUUID()}`,
    });
    assert(crossCompanyContactActivity.error, "A deal activity linked a contact from another company.");

    const accountChangeBlocked = await admin.from("crm_deals")
      .update({ account_id: financeCustomer }).eq("id", staffOwnedDealId);
    assert(accountChangeBlocked.error, "The deal account changed after a deal-linked activity was recorded.");
    await expectNoChange("crm_deals", staffOwnedDealId, "account_id", dealAccount);

    const financeCreated = await financeA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: null,
      assigned_user_id: financeA.id,
      activity_type: "Note",
      subject: `Finance deal note ${randomUUID()}`,
    }).select("id").single();
    assert(!financeCreated.error && financeCreated.data, `Finance could not log an activity on a company deal: ${financeCreated.error?.message ?? "no row returned"}`);
    fixtures.activities.push(financeCreated.data.id);

    const ownerCanReadFinanceActivity = await staffA.client.from("crm_activities").select("id").eq("id", financeCreated.data.id);
    assert(!ownerCanReadFinanceActivity.error && ownerCanReadFinanceActivity.data?.length === 1, "The deal owner could not see the finance activity on their deal.");
    const coworkerCannotRead = await staffA2.client.from("crm_activities").select("id").eq("id", staffCreated.data.id);
    assert(!coworkerCannotRead.error && coworkerCannotRead.data?.length === 0, "A coworker read an activity attached to another user's deal.");
    const otherCompanyCannotRead = await staffB.client.from("crm_activities").select("id").eq("id", staffCreated.data.id);
    assert(!otherCompanyCannotRead.error && otherCompanyCannotRead.data?.length === 0, "A different company read a deal activity.");

    const coworkerInsert = await staffA2.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: dealAccount,
      contact_id: null,
      assigned_user_id: staffA2.id,
      activity_type: "Task",
      subject: `Coworker deal activity denied ${randomUUID()}`,
    }).select("id").single();
    assert(coworkerInsert.error, "A coworker created an activity on a deal they do not own.");

    const wrongAccount = await staffA.client.from("crm_activities").insert({
      company_id: companyA,
      deal_id: staffOwnedDealId,
      lead_id: null,
      customer_id: crossCompanyCustomer,
      contact_id: null,
      assigned_user_id: staffA.id,
      activity_type: "Note",
      subject: `Wrong account deal activity denied ${randomUUID()}`,
    }).select("id").single();
    assert(wrongAccount.error, "A deal activity was accepted with a customer account that does not belong to the deal.");

    const reparent = await staffA.client.from("crm_activities").update({ deal_id: adminAssignedDealId }).eq("id", staffCreated.data.id);
    assert(reparent.error, "An authenticated user changed the deal parent of an existing activity.");
    const reparentContact = await staffA.client.from("crm_activities")
      .update({ contact_id: mismatchedAccountContact.data.id }).eq("id", contactLinkedActivity.data.id);
    assert(reparentContact.error, "An authenticated user changed the contact parent of an existing activity.");
  });

  await test("Phase 5–7 enterprise CRM migrations, workflows, RLS, MFA, and cross-tenant isolation", async () => {
    const companyA = await createCompany("p57-a");
    const companyB = await createCompany("p57-b");
    const adminA = await createUser("p57-admin-a");
    const staffA = await createUser("p57-staff-a");
    const staffA2 = await createUser("p57-staff-a2");
    const adminB = await createUser("p57-admin-b");

    await addMembership(companyA, [adminA, staffA, staffA2], {
      [adminA.id]: ["company_admin"],
      [staffA.id]: ["staff_user"],
      [staffA2.id]: ["staff_user"],
    });
    await addMembership(companyB, [adminB], { [adminB.id]: ["company_admin"] });

    // 1. Note authorship immutability + admin moderation
    const leadAId = await createLead(companyA, staffA.id, { source: "Website" });
    const noteIns = await staffA.client.from("crm_notes").insert({
      company_id: companyA,
      lead_id: leadAId,
      title: "Staff Note",
      body: "Initial body",
      created_by: staffA.id,
    }).select("id,created_by").single();
    assert(!noteIns.error && noteIns.data, `Staff note insert failed: ${noteIns.error?.message}`);

    const adminEditNote = await adminA.client.from("crm_notes").update({
      body: "Moderated by admin",
      is_pinned: true,
      created_by: adminA.id,
    }).eq("id", noteIns.data.id).select("body,is_pinned,created_by").single();
    assert(!adminEditNote.error && adminEditNote.data, `Admin note moderation failed: ${adminEditNote.error?.message}`);
    assert(adminEditNote.data.body === "Moderated by admin" && adminEditNote.data.is_pinned === true, "Admin could not moderate note content/pin.");
    assert(adminEditNote.data.created_by === staffA.id, "Note authorship (created_by) was mutated on admin update.");

    // Cross-tenant note link rejected
    const crossTenantNote = await adminB.client.from("crm_notes").insert({
      company_id: companyB,
      lead_id: leadAId,
      body: "Cross-tenant link",
      created_by: adminB.id,
    });
    assert(crossTenantNote.error, "Cross-tenant note link to Company A lead should be rejected.");

    // 2. Assignment rules: condition evaluation, priority ordering, cross-tenant rejection, and non-rollback on failure
    const crossTenantRule = await adminA.client.from("crm_assignment_rules").insert({
      company_id: companyA,
      module_key: "leads",
      name: "Cross tenant invalid",
      conditions: [{ field: "source", operator: "equals", value: "Website" }],
      assign_to_user_id: adminB.id,
      priority: 1,
      created_by: adminA.id,
    });
    assert(crossTenantRule.error, "Cross-tenant assignment rule target user should be rejected.");

    const ruleHighPrio = await adminA.client.from("crm_assignment_rules").insert({
      company_id: companyA,
      module_key: "leads",
      name: "Route Referral to StaffA2",
      conditions: [{ field: "source", operator: "equals", value: "Referral" }],
      assign_to_user_id: staffA2.id,
      priority: 10,
      is_active: true,
      created_by: adminA.id,
    }).select("id").single();
    assert(!ruleHighPrio.error && ruleHighPrio.data, "Could not create priority-10 assignment rule.");

    const ruleLowPrio = await adminA.client.from("crm_assignment_rules").insert({
      company_id: companyA,
      module_key: "leads",
      name: "Route Website to StaffA",
      conditions: [{ field: "source", operator: "equals", value: "Website" }],
      assign_to_user_id: staffA.id,
      priority: 20,
      is_active: true,
      created_by: adminA.id,
    }).select("id").single();
    assert(!ruleLowPrio.error && ruleLowPrio.data, "Could not create priority-20 assignment rule.");

    const webLead = await adminA.client.from("crm_leads").insert({
      company_id: companyA,
      full_name: "Website Lead",
      source: "Website",
      status: "New",
      assigned_user_id: null,
    }).select("id,assigned_user_id").single();
    assert(
      !webLead.error && webLead.data,
      [
        "Website lead creation failed.",
        `Code: ${webLead.error?.code ?? "unknown"}`,
        `Message: ${webLead.error?.message ?? "No database error message returned"}`,
        `Details: ${webLead.error?.details ?? "none"}`,
        `Hint: ${webLead.error?.hint ?? "none"}`,
      ].join("\n"),
    );
    fixtures.leads.push(webLead.data.id);
    await expectNoChange("crm_leads", webLead.data.id, "assigned_user_id", staffA.id);
    const webRuns = await admin.from("crm_workflow_runs").select("assignment_rule_id,status")
      .eq("company_id", companyA).eq("entity_id", webLead.data.id);
    assert(!webRuns.error && webRuns.data.length === 1
      && webRuns.data[0].assignment_rule_id === ruleLowPrio.data.id && webRuns.data[0].status === "succeeded",
    "Assignment history must record exactly the Website rule, and nothing for the skipped Referral rule.");
    assert(webLead.data.assigned_user_id === staffA.id, "Assignment rule did not evaluate condition to skip Referral rule and match Website rule.");

    // Simulate failed assignment rule (deactivate staffA2 membership after rule creation) -> lead creation MUST still succeed
    const deactivated = await admin.from("company_members").update({ status: "Disabled" })
      .eq("company_id", companyA).eq("user_id", staffA2.id).select("status").single();
    assert(!deactivated.error && deactivated.data.status === "Disabled", `Could not deactivate the fixture member: ${deactivated.error?.message}`);
    const refLead = await adminA.client.from("crm_leads").insert({
      company_id: companyA,
      full_name: "Referral Lead With Failing Assignment",
      source: "Referral",
      status: "New",
      assigned_user_id: null,
    }).select("id,assigned_user_id").single();
    assert(!refLead.error && refLead.data, "Lead creation rolled back when assignment rule destination became inactive.");
    fixtures.leads.push(refLead.data.id);
    assert(refLead.data.assigned_user_id === null, "Inactive user should not be assigned.");

    const failedAssignmentRun = await admin.from("crm_workflow_runs")
      .select("status,error_message")
      .eq("company_id", companyA)
      .eq("assignment_rule_id", ruleHighPrio.data.id)
      .eq("entity_id", refLead.data.id)
      .single();
    assert(!failedAssignmentRun.error && failedAssignmentRun.data?.status === "failed", "Failed assignment rule was not logged in crm_workflow_runs.");
    await admin.from("company_members").update({ status: "Active" }).eq("company_id", companyA).eq("user_id", staffA2.id);

    // 3. Contact workflow trigger (contact_created) + yes/no branches + allow_reentry=false
    const contactWf = await adminA.client.from("crm_workflows").insert({
      company_id: companyA,
      name: "Contact Created Branch Test",
      trigger_event: "contact_created",
      conditions: [{ field: "job_title", operator: "contains", value: "Director" }],
      branch_actions: {
        yes: [{ type: "create_task", subject: "Executive onboarding" }],
        no: [{ type: "notify_owner", message: "Standard contact added" }],
      },
      is_active: true,
      allow_reentry: false,
      notify_owner: false,
      create_followup_if_no_response: false,
      created_by: adminA.id,
    }).select("id").single();
    assert(!contactWf.error && contactWf.data, `Could not create contact_created workflow: ${contactWf.error?.message}`);

    const custAId = await createCustomer(companyA);
    const dirContact = await adminA.client.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: custAId,
      full_name: "Director Jane",
      job_title: "Finance Director",
      assigned_user_id: staffA.id,
    }).select("id").single();
    assert(!dirContact.error && dirContact.data, "Director contact creation failed.");

    const yesRun = await admin.from("crm_workflow_runs")
      .select("branch_taken,status")
      .eq("workflow_id", contactWf.data.id)
      .eq("entity_id", dirContact.data.id)
      .single();
    assert(!yesRun.error && yesRun.data?.branch_taken === "yes" && yesRun.data?.status === "succeeded", "contact_created yes branch did not execute.");

    const stdContact = await adminA.client.from("crm_contacts").insert({
      company_id: companyA,
      customer_id: custAId,
      full_name: "Analyst Bob",
      job_title: "Analyst",
      assigned_user_id: staffA.id,
    }).select("id").single();
    assert(!stdContact.error && stdContact.data, "Standard contact creation failed.");

    const noRun = await admin.from("crm_workflow_runs")
      .select("branch_taken,status")
      .eq("workflow_id", contactWf.data.id)
      .eq("entity_id", stdContact.data.id)
      .single();
    assert(!noRun.error && noRun.data?.branch_taken === "no" && noRun.data?.status === "succeeded", "contact_created no branch did not execute.");

    // 4. Failed workflow action must not roll back or corrupt the underlying CRM record
    const invalidLeadWf = await adminA.client.from("crm_workflows").insert({
      company_id: companyA,
      name: "Failing Deal Stage Workflow",
      trigger_event: "deal_created",
      conditions: [],
      branch_actions: { yes: [{ type: "update_stage", stage_id: randomUUID() }], no: [] },
      is_active: true,
      allow_reentry: false,
      notify_owner: false,
      create_followup_if_no_response: false,
      created_by: adminA.id,
    }).select("id").single();
    assert(!invalidLeadWf.error && invalidLeadWf.data, "Could not create failing deal workflow fixture.");

    const pipeA = await admin.from("crm_pipelines").select("id").eq("company_id", companyA).limit(1).maybeSingle();
    // This section used to be skipped silently when no pipeline was found.
    assert(!pipeA.error && pipeA.data?.id, "The company has no seeded pipeline, so deal workflows cannot be tested.");
    {
      const stageA = await admin.from("crm_pipeline_stages").select("id").eq("pipeline_id", pipeA.data.id)
        .eq("is_won", false).eq("is_lost", false).order("position").limit(1).single();
      const dealIns = await adminA.client.from("crm_deals").insert({
        company_id: companyA,
        pipeline_id: pipeA.data.id,
        stage_id: stageA.data.id,
        account_id: custAId,
        title: "Deal With Failing Action",
        amount: 50000,
        currency: "NGN",
        owner_id: staffA.id,
      }).select("id,stage_id").single();
      assert(!dealIns.error && dealIns.data, `Deal creation rolled back when workflow action failed: ${dealIns.error?.message}`);
      assert(dealIns.data.stage_id === stageA.data.id, "Deal stage was corrupted after failed workflow action.");
      const failedDealRun = await admin.from("crm_workflow_runs")
        .select("status")
        .eq("workflow_id", invalidLeadWf.data.id)
        .eq("entity_id", dealIns.data.id)
        .single();
      assert(!failedDealRun.error && failedDealRun.data?.status === "failed", "Failed deal workflow action was not logged.");
    }

    // 5. Approval authorization, API token security, webhook SSRF check, and notification insert block
    const forgedNotif = await staffA.client.from("crm_in_app_notifications").insert({
      company_id: companyA,
      recipient_user_id: staffA.id,
      title: "Forged",
    });
    assert(forgedNotif.error, "Authenticated user should not be able to insert notifications directly.");

    const ssrfWebhook = await adminA.client.from("crm_webhooks").insert({
      company_id: companyA,
      name: "SSRF Test",
      target_url: "https://169.254.169.254/latest/meta-data/",
      event_types: ["lead.created"],
      created_by: adminA.id,
    });
    assert(ssrfWebhook.error, "Webhook targeting link-local IMDS IP should be rejected.");

    const tokenCreate = await adminA.client.rpc("crm_create_api_token", {
      _company_id: companyA,
      _name: "CI Integration Token",
      _scopes: ["crm.read"],
    });
    assert(!tokenCreate.error && tokenCreate.data?.[0]?.raw_token?.startsWith("tsf_"), "Admin could not create API token via RPC.");
    const staffTokenAttempt = await staffA.client.rpc("crm_create_api_token", {
      _company_id: companyA,
      _name: "Unauthorized",
      _scopes: ["crm.read"],
    });
    assert(staffTokenAttempt.error, "Non-admin staff user should not be able to create API tokens.");

    // 6. MFA/AAL2 enforcement check on Phase 6/7 tables
    try {
      const enforced = await admin.from("mfa_rollout_config").update({ phase: "all" }).eq("singleton", true);
      assert(!enforced.error, "Could not enable MFA enforcement for the gate test.");
      const aal1Blocked = await staffA.client.from("crm_notes").select("id").eq("company_id", companyA);
      assert(aal1Blocked.data?.length === 0 || Boolean(aal1Blocked.error), "AAL1 session was not gated by tsflow_mfa_aal2_gate when MFA rollout phase=all.");
    } finally {
      await admin.from("mfa_rollout_config").update({ phase: "off" }).eq("singleton", true);
    }
  });

  // Shared fixture for the Phase 5-7 security and behaviour tests below.
  const ent = { a: await createCompany("ent-a"), b: await createCompany("ent-b") };
  for (const label of ["admin", "admin2", "staff", "staff2", "finance", "manager", "viewer", "adminB", "outsider"]) {
    ent[label] = await createUser(`ent-${label}`);
  }
  await addMembership(ent.a, [ent.admin, ent.admin2, ent.staff, ent.staff2, ent.finance, ent.manager, ent.viewer], {
    [ent.admin.id]: ["company_admin"],
    [ent.admin2.id]: ["company_admin"],
    [ent.staff.id]: ["staff_user"],
    [ent.staff2.id]: ["staff_user"],
    [ent.finance.id]: ["finance_officer"],
  });
  await addMembership(ent.b, [ent.adminB], { [ent.adminB.id]: ["company_admin"] });
  const must = (result, what) => {
    assert(!result.error && result.data !== undefined, `${what}: ${result.error?.code ?? ""} ${result.error?.message ?? "no data"}`);
    return result.data;
  };
  const denied = (result, what) => assert(result.error, `${what} should have been rejected.`);
  const add = (user, table, row, columns = "*") => user.client.from(table).insert(row).select(columns).single();
  must(await ent.admin.client.rpc("crm_assign_profile_bundle", { _company_id: ent.a, _user_id: ent.viewer.id, _profile: "crm_viewer" }), "viewer profile");
  must(await ent.admin.client.rpc("crm_assign_profile_bundle", { _company_id: ent.a, _user_id: ent.manager.id, _profile: "sales_manager" }), "manager profile");
  const entTeam = must(await add(ent.admin, "crm_teams", { company_id: ent.a, name: "Ent team" }, "id"), "team");
  for (const user of [ent.manager, ent.staff]) {
    const member = await admin.from("crm_team_members").insert({ company_id: ent.a, team_id: entTeam.id, user_id: user.id });
    assert(!member.error, "Could not create team fixture.");
  }
  const entAccount = await createCustomer(ent.a);
  const entPipeline = must(await admin.from("crm_pipelines").select("id").eq("company_id", ent.a).limit(1).single(), "pipeline");
  const entStages = must(await admin.from("crm_pipeline_stages").select("id,name,position,is_won,is_lost")
    .eq("pipeline_id", entPipeline.id).order("position"), "stages");
  const openStages = entStages.filter((stage) => !stage.is_won && !stage.is_lost);
  const entWonStage = entStages.find((stage) => stage.is_won);
  const newDeal = async (user, values = {}) => add(user, "crm_deals", {
    company_id: ent.a, pipeline_id: entPipeline.id, stage_id: openStages[0].id, account_id: entAccount,
    title: `Deal ${randomUUID()}`, amount: 1000, currency: "NGN", owner_id: ent.staff.id, ...values,
  }, "id,owner_id,stage_id,amount");
  const runsFor = async (id) => must(await admin.from("crm_workflow_runs")
    .select("workflow_id,assignment_rule_id,branch_taken,status,error_message,actions_executed").eq("entity_id", id).order("executed_at"), "runs");

  await test("assignment engine: priority, fail-closed conditions, contacts, deals and actor scope", async () => {
    const rule = (values) => add(ent.admin, "crm_assignment_rules", {
      company_id: ent.a, module_key: "leads", assign_to_user_id: ent.staff.id, created_by: ent.admin.id, conditions: [], ...values,
    }, "id");
    denied(await rule({ name: "Unknown field", conditions: [{ field: "sorce", operator: "equals", value: "x" }] }), "A condition on an unknown field");
    denied(await rule({ name: "Unknown operator", conditions: [{ field: "source", operator: "eq", value: "x" }] }), "A condition with an unknown operator");
    denied(await rule({ name: "Finance target", assign_to_user_id: ent.finance.id }), "A target without CRM write access");
    const low = must(await rule({ name: "Partner to staff2", priority: 50, assign_to_user_id: ent.staff2.id, conditions: [{ field: "source", operator: "equals", value: "partner" }] }), "rule");
    const high = must(await rule({ name: "Partner to staff", priority: 5, conditions: [{ field: "source", operator: "equals", value: "Partner" }] }), "rule");
    const lead = must(await add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Partner lead", source: "Partner" }, "id,assigned_user_id,created_by"), "lead");
    assert(lead.assigned_user_id === ent.staff.id && lead.created_by === ent.admin.id, "The lowest priority number must win and authorship must be the caller's.");
    const unmatched = must(await add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Event lead", source: "Event" }, "id,assigned_user_id"), "lead");
    assert(unmatched.assigned_user_id === null && (await runsFor(unmatched.id)).length === 0, "A lead matching no rule must stay unassigned.");
    const explicit = must(await add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Explicit", source: "Partner", assigned_user_id: ent.admin.id }, "id,assigned_user_id"), "lead");
    assert(explicit.assigned_user_id === ent.admin.id, "A rule must not override an owner chosen by the user.");
    denied(await add(ent.staff2, "crm_leads", { company_id: ent.a, full_name: "Smuggled", source: "Partner" }, "id"), "Staff creating a lead that a rule gives to a colleague");
    must(await ent.admin.client.from("crm_assignment_rules").update({ is_active: false }).eq("id", high.id).select("id").single(), "pause rule");
    const second = must(await add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Partner 2", source: "Partner" }, "assigned_user_id"), "lead");
    assert(second.assigned_user_id === ent.staff2.id, "A paused rule must be ignored.");

    // Server-side inserts have no signed-in user, but must still be routed.
    const server = must(await admin.from("crm_leads").insert({ company_id: ent.a, full_name: "Server lead", source: "Partner" }).select("assigned_user_id").single(), "server lead");
    assert(server.assigned_user_id === ent.staff2.id, "Server-side lead creation bypassed assignment rules.");

    must(await admin.from("company_members").update({ status: "Disabled" }).eq("company_id", ent.a).eq("user_id", ent.staff2.id).select("user_id"), "disable");
    must(await ent.admin.client.from("crm_assignment_rules").update({ is_active: false }).eq("id", low.id).select("id").single(), "pausing a rule whose target has left");
    denied(await ent.admin.client.from("crm_assignment_rules").update({ is_active: true }).eq("id", low.id).select("id").single(), "Reactivating a rule whose target has left");
    must(await admin.from("company_members").update({ status: "Active" }).eq("company_id", ent.a).eq("user_id", ent.staff2.id).select("user_id"), "enable");

    must(await rule({ name: "Contacts", module_key: "contacts", conditions: [{ field: "job_title", operator: "contains", value: "cfo" }] }), "contact rule");
    const contact = must(await add(ent.admin, "crm_contacts", { company_id: ent.a, customer_id: entAccount, full_name: "Contact", job_title: "Group CFO" }, "id,assigned_user_id"), "contact");
    assert(contact.assigned_user_id === ent.staff.id, "Contact assignment rules did not run.");
    must(await rule({ name: "Big deals", module_key: "deals", conditions: [{ field: "amount", operator: "gte", value: "900000" }, { field: "stage_name", operator: "equals", value: openStages[0].name }] }), "deal rule");
    const bigDeal = must(await newDeal(ent.admin, { owner_id: null, amount: 900000 }), "deal without an owner");
    assert(bigDeal.owner_id === ent.staff.id, "Deal assignment rules did not run.");
    denied(await newDeal(ent.admin, { owner_id: null, amount: 5 }), "An ownerless deal that no rule matches");
    must(await admin.from("crm_assignment_rules").delete().eq("company_id", ent.a).select("id"), "clear rules");
  });

  await test("workflow engine: staff-triggered routing, branches, re-entry, scoring and stage rules", async () => {
    const workflow = (values) => add(ent.admin, "crm_workflows", {
      company_id: ent.a, name: `Workflow ${randomUUID().slice(0, 8)}`, conditions: [], notify_owner: false, is_active: true, created_by: ent.staff2.id, ...values,
    }, "id,created_by");
    denied(await workflow({ trigger_event: "contact_created", actions: [{ type: "update_status", value: "New" }] }), "A lead-only action on a contact workflow");
    denied(await workflow({ trigger_event: "lead_created", actions: [{ type: "assign_owner", user_id: ent.adminB.id }] }), "Assigning to another tenant's user");
    denied(await workflow({ trigger_event: "lead_created", actions: [{ type: "assign_owner", user_id: ent.finance.id }] }), "Assigning to a user without lead write access");
    denied(await workflow({ trigger_event: "lead_created", branch_actions: { yes: "oops" } }), "Malformed branch actions");
    denied(await add(ent.staff, "crm_workflows", { company_id: ent.a, name: "Staff workflow", trigger_event: "lead_created", created_by: ent.staff.id }, "id"), "Staff creating workflows");

    const wf = must(await workflow({
      trigger_event: "lead_updated",
      conditions: [{ field: "status", operator: "equals", value: "Qualified" }],
      branch_actions: { yes: [{ type: "assign_owner", user_id: ent.staff2.id }, { type: "create_task", subject: "Call qualified lead" }], no: [{ type: "notify_owner", message: "Not yet" }] },
    }), "workflow");
    assert(wf.created_by === ent.admin.id, "Workflow authorship was spoofed.");
    const lead = must(await add(ent.staff, "crm_leads", { company_id: ent.a, full_name: "Routed", assigned_user_id: ent.staff.id }, "id"), "lead");
    must(await ent.staff.client.from("crm_leads").update({ notes: "touch" }).eq("id", lead.id).select("id").single(), "first update");
    must(await ent.staff.client.from("crm_leads").update({ notes: "touch again" }).eq("id", lead.id).select("id").single(), "second update");
    const change = await ent.staff.client.from("crm_leads").update({ status: "Qualified" }).eq("id", lead.id);
    assert(!change.error, `Staff status change failed: ${change.error?.message}`);
    const runs = await runsFor(lead.id);
    assert(runs.map((run) => `${run.branch_taken}/${run.status}`).join() === "no/succeeded,yes/succeeded",
      `Each branch must run exactly once, in order; got ${JSON.stringify(runs)}`);
    await expectNoChange("crm_leads", lead.id, "assigned_user_id", ent.staff2.id);
    const task = must(await admin.from("crm_activities").select("assigned_user_id,created_by").eq("lead_id", lead.id).eq("subject", "Call qualified lead").single(), "task");
    assert(task.assigned_user_id === ent.staff2.id && task.created_by === ent.admin.id, "The workflow task went to the wrong person.");
    denied(await ent.staff2.client.from("crm_leads").update({ assigned_user_id: ent.staff.id }).eq("id", lead.id).select("id").single(), "A direct staff reassignment after a workflow ran");
    must(await admin.from("crm_workflows").delete().eq("company_id", ent.a).select("id"), "clear workflows");

    must(await add(ent.admin, "crm_scoring_rules", { company_id: ent.a, name: "Has phone", field_key: "phone", operator: "is_not_empty", score_delta: 30, created_by: ent.admin.id }, "id"), "scoring rule");
    const scored = must(await add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Scored", phone: "080" }, "id,score"), "scored lead");
    assert(scored.score === 30, "The returned lead did not carry its score.");
    denied(await ent.admin.client.from("crm_leads").update({ score: 100 }).eq("id", scored.id).select("id").single(), "Writing the system-managed score");

    must(await admin.from("crm_pipeline_stage_requirements").insert({ company_id: ent.a, pipeline_id: entPipeline.id, stage_id: openStages[1].id, required_fields: ["expected_close_date"] }).select("stage_id"), "stage requirement");
    must(await workflow({ trigger_event: "deal_created", actions: [{ type: "update_stage", stage_id: openStages[1].id }] }), "stage workflow");
    const blocked = must(await newDeal(ent.staff), "deal");
    await expectNoChange("crm_deals", blocked.id, "stage_id", openStages[0].id);
    const [failure] = await runsFor(blocked.id);
    assert(failure.status === "failed" && failure.error_message.includes("expected_close_date"), `Stage requirements were not enforced: ${JSON.stringify(failure)}`);
    const allowed = must(await newDeal(ent.staff, { expected_close_date: "2030-01-01" }), "deal");
    await expectNoChange("crm_deals", allowed.id, "stage_id", openStages[1].id);
    must(await admin.from("crm_workflows").delete().eq("company_id", ent.a).select("id"), "clear workflows");
  });

  await test("approvals: no self, forged, cross-tenant or unassigned-approver decisions, and the gate is enforced", async () => {
    const deal = must(await newDeal(ent.staff, { amount: 5000 }), "deal");
    const request = (user, values = {}) => add(user, "crm_approval_requests", { company_id: ent.a, entity_type: "deal", entity_id: deal.id, requested_by: user.id, ...values }, "id,status,approver_user_id,requested_amount,process_id");
    const decide = (user, id, decision = "approved") => user.client.rpc("crm_decide_approval_request", { _request_id: id, _decision: decision });
    denied(await request(ent.staff, { status: "approved" }), "Inserting an already approved request");
    denied(await request(ent.staff, { decided_by: ent.admin.id }), "Forging the decision maker");
    denied(await request(ent.staff, { approver_user_id: ent.staff2.id }), "Choosing one's own approver");
    denied(await request(ent.staff2), "Requesting approval for a colleague's deal");
    denied(await request(ent.adminB), "Requesting approval from another tenant");

    // No process yet, so there is no named approver: the case that anyone could once decide.
    const open = must(await request(ent.staff), "request");
    assert(open.status === "pending" && open.approver_user_id === null && Number(open.requested_amount) === 5000, "The request was not server-populated.");
    denied(await request(ent.staff), "A second pending request for the same deal");
    for (const [label, user] of [["another tenant's admin", ent.adminB], ["a user in no company", ent.outsider], ["an unrelated colleague", ent.staff2], ["the requester", ent.staff], ["a viewer", ent.viewer]]) {
      denied(await decide(user, open.id), `A decision by ${label}`);
    }
    await expectNoChange("crm_approval_requests", open.id, "status", "pending");
    const forged = await ent.admin.client.from("crm_approval_requests").update({ status: "approved" }).eq("id", open.id).select("id");
    assert(forged.error, "An administrator updated the status without the decision RPC.");
    const adminNotice = must(await ent.admin.client.from("crm_in_app_notifications").select("id").eq("category", "approval"), "notices");
    assert(adminNotice.length === 1, "Administrators were not told about a request with no named approver.");
    const rejected = await decide(ent.admin, open.id, "rejected");
    assert(!rejected.error, `Administrator decision failed: ${rejected.error?.message}`);

    const process = must(await add(ent.admin, "crm_approval_processes", { company_id: ent.a, module_key: "deals", name: "High value", threshold_amount: 4000, approver_user_id: ent.staff2.id, created_by: ent.admin.id }, "id"), "process");
    const win = (user, id) => user.client.rpc("crm_move_deal_stage", { p_deal_id: id, p_stage_id: entWonStage.id });
    denied(await win(ent.staff, deal.id), "Winning a high-value deal without approval");
    denied(await win(ent.admin, deal.id), "An administrator winning a high-value deal without approval");
    const small = must(await newDeal(ent.staff, { amount: 10 }), "small deal");
    assert(!(await win(ent.staff, small.id)).error, "A deal under the threshold needed approval.");
    denied(await ent.staff.client.from("crm_deals").update({ amount: 999999 }).eq("id", small.id).select("id").single(), "Inflating a won deal past the threshold");

    const routed = must(await request(ent.staff), "routed request");
    assert(routed.process_id === process.id && routed.approver_user_id === ent.staff2.id, "The process did not choose the approver.");
    must(await admin.from("company_members").update({ status: "Disabled" }).eq("company_id", ent.a).eq("user_id", ent.staff2.id).select("user_id"), "disable");
    denied(await decide(ent.staff2, routed.id), "A decision by an approver who has left");
    must(await admin.from("company_members").update({ status: "Active" }).eq("company_id", ent.a).eq("user_id", ent.staff2.id).select("user_id"), "enable");
    const approval = await decide(ent.staff2, routed.id);
    assert(!approval.error, `The named approver could not decide: ${approval.error?.message}`);
    denied(await decide(ent.admin, routed.id, "rejected"), "Changing a decision already made");
    must(await ent.staff.client.from("crm_deals").update({ amount: 6000 }).eq("id", deal.id).select("id").single(), "raise amount");
    denied(await win(ent.staff, deal.id), "Winning at a higher amount than was approved");
    must(await ent.staff.client.from("crm_deals").update({ amount: 5000 }).eq("id", deal.id).select("id").single(), "restore amount");
    const won = await win(ent.staff, deal.id);
    assert(!won.error, `The approved deal could not be won: ${won.error?.message}`);

    const adminDeal = must(await newDeal(ent.admin, { amount: 8000, owner_id: ent.admin.id }), "admin deal");
    const own = must(await request(ent.admin, { entity_id: adminDeal.id }), "admin request");
    denied(await decide(ent.admin, own.id), "An administrator approving their own request");
    assert(!(await decide(ent.admin2, own.id)).error, "A second administrator could not decide.");
    must(await admin.from("crm_approval_processes").delete().eq("company_id", ent.a).select("id"), "clear processes");

    // Leads are gated at conversion.
    must(await add(ent.admin, "crm_approval_processes", { company_id: ent.a, module_key: "leads", name: "Convert leads", approver_user_id: ent.admin2.id, created_by: ent.admin.id }, "id"), "lead process");
    const lead = must(await add(ent.staff, "crm_leads", { company_id: ent.a, full_name: "Gated", business_name: `Gated ${randomUUID()}`, tin: `G-${randomUUID()}`, email: `${randomUUID()}@crm-security.invalid`, status: "Qualified", assigned_user_id: ent.staff.id }, "id"), "lead");
    const convert = (user) => user.client.rpc("crm_convert_lead", { p_lead_id: lead.id });
    for (const user of [ent.staff, ent.admin]) {
      const attempt = await convert(user);
      assert(attempt.error?.message.includes("Approval is required"), `Conversion was not gated: ${attempt.error?.message}`);
    }
    await expectNoChange("crm_leads", lead.id, "status", "Qualified");
    const leadRequest = must(await add(ent.staff, "crm_approval_requests", { company_id: ent.a, entity_type: "lead", entity_id: lead.id, requested_by: ent.staff.id }, "id,approver_user_id"), "lead request");
    assert(leadRequest.approver_user_id === ent.admin2.id && !(await decide(ent.admin2, leadRequest.id)).error, "The lead approval could not be decided.");
    const converted = await convert(ent.staff);
    assert(!converted.error && converted.data.customer_id, `An approved lead could not be converted: ${converted.error?.message}`);
    must(await admin.from("crm_approval_processes").delete().eq("company_id", ent.a).select("id"), "clear processes");
  });

  await test("notes and attachments follow the visibility of the record they are linked to", async () => {
    const lead = must(await add(ent.staff, "crm_leads", { company_id: ent.a, full_name: "Private", assigned_user_id: ent.staff.id }, "id"), "lead");
    const other = must(await add(ent.staff2, "crm_leads", { company_id: ent.a, full_name: "Other", assigned_user_id: ent.staff2.id }, "id"), "lead");
    const note = must(await add(ent.staff, "crm_notes", { company_id: ent.a, lead_id: lead.id, body: "confidential", created_by: ent.staff.id }, "id"), "note");
    const file = (user, leadId) => add(user, "crm_attachments", { company_id: ent.a, lead_id: leadId, file_name: "a.pdf", storage_path: `${ent.a}/${randomUUID()}.pdf`, mime_type: "application/pdf", size_bytes: 10, uploaded_by: user.id }, "id");
    must(await file(ent.staff, lead.id), "attachment");
    for (const table of ["crm_notes", "crm_attachments"]) {
      for (const [user, visible, who] of [[ent.staff, 1, "owner"], [ent.admin, 1, "admin"], [ent.finance, 1, "finance"], [ent.viewer, 1, "viewer"], [ent.manager, 1, "team manager"], [ent.staff2, 0, "other staff"], [ent.adminB, 0, "other tenant"], [ent.outsider, 0, "outsider"]]) {
        const rows = must(await user.client.from(table).select("id").eq("lead_id", lead.id), `${table} as ${who}`);
        assert(rows.length === visible, `${table}: ${who} saw ${rows.length} rows, expected ${visible}.`);
      }
    }
    denied(await add(ent.staff2, "crm_notes", { company_id: ent.a, lead_id: lead.id, body: "x", created_by: ent.staff2.id }, "id"), "A note on a hidden lead");
    denied(await add(ent.viewer, "crm_notes", { company_id: ent.a, lead_id: lead.id, body: "x", created_by: ent.viewer.id }, "id"), "A note by a read-only viewer");
    denied(await add(ent.staff, "crm_notes", { company_id: ent.a, lead_id: lead.id, body: "x", created_by: ent.admin.id }, "id"), "A note in someone else's name");
    denied(await file(ent.staff2, lead.id), "An attachment on a hidden lead");
    must(await add(ent.finance, "crm_notes", { company_id: ent.a, lead_id: lead.id, body: "finance note", created_by: ent.finance.id }, "id"), "finance note");
    must(await ent.staff.client.from("crm_notes").update({ lead_id: other.id }).eq("id", note.id).select("id").single(), "note update");
    await expectNoChange("crm_notes", note.id, "lead_id", lead.id);

    // Deleting a note is recoverable by an administrator, once.
    const removed = await ent.staff.client.from("crm_notes").delete().eq("id", note.id);
    assert(!removed.error, "The author could not delete a note.");
    const [binned] = must(await ent.admin.client.from("crm_recycle_bin").select("id,deleted_by").eq("original_id", note.id), "recycle bin");
    assert(binned?.deleted_by === ent.staff.id, "The deleted note was not captured with its deleter.");
    assert(must(await ent.staff.client.from("crm_recycle_bin").select("id"), "staff bin").length === 0, "Staff can read the recycle bin.");
    denied(await ent.admin.client.from("crm_recycle_bin").insert({ company_id: ent.a, module_key: "notes", original_id: randomUUID(), label: "forged", snapshot: {} }), "A forged recycle bin entry");
    for (const user of [ent.staff, ent.adminB]) denied(await user.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned.id }), "An unauthorized restore");
    const restored = await ent.admin.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned.id });
    assert(!restored.error && restored.data === note.id, `Restore failed: ${restored.error?.message}`);
    await expectNoChange("crm_notes", note.id, "created_by", ent.staff.id);
    denied(await ent.admin.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned.id }), "Restoring twice");
  });

  await test("deleting leads, contacts and deals is for CRM administrators and restores everything attached", async () => {
    const remove = (user, module, ids, company = ent.a) => user.client.rpc("crm_delete_records", { _company_id: company, _module_key: module, _record_ids: ids });
    const restore = async (originalId, user = ent.admin) => {
      const items = must(await ent.admin.client.from("crm_recycle_bin").select("id").eq("original_id", originalId).is("restored_at", null), "bin");
      assert(items.length === 1, `Expected one recycle bin item, found ${items.length}.`);
      return user.client.rpc("crm_restore_recycle_bin_item", { _item_id: items[0].id });
    };
    const rows = async (table, column, id) => must(await admin.from(table).select("*").eq(column, id), table);
    const attach = async (link) => {
      must(await admin.from("crm_notes").insert({ company_id: ent.a, body: "kept", created_by: ent.staff.id, ...link }).select("id"), "note");
      must(await admin.from("crm_attachments").insert({ company_id: ent.a, file_name: "a.pdf", storage_path: `${ent.a}/${randomUUID()}.pdf`, mime_type: "application/pdf", size_bytes: 5, uploaded_by: ent.staff.id, ...link }).select("id"), "file");
    };

    must(await ent.admin.client.from("crm_custom_fields").insert({ company_id: ent.a, module_key: "leads", field_key: "phase11_region", label: "Region", field_type: "text" }).select("id").single(), "field");
    const email = `${randomUUID()}@crm-security.invalid`;
    const lead = await createLead(ent.a, ent.staff.id, { email });
    await attach({ lead_id: lead });
    must(await admin.from("crm_activities").insert({ company_id: ent.a, lead_id: lead, activity_type: "Call", subject: "Called", created_by: ent.staff.id }).select("id"), "activity");
    must(await ent.admin.client.rpc("crm_save_record_custom_values", { _company_id: ent.a, _module_key: "leads", _record_id: lead, _values: { phase11_region: "Lagos" } }), "values");
    for (const user of [ent.staff, ent.manager, ent.finance, ent.viewer, ent.outsider, ent.adminB]) denied(await remove(user, "leads", [lead]), "Deleting a lead without administrator rights");
    denied(await remove(ent.adminB, "leads", [lead], ent.b), "Deleting another company's lead through your own company");
    denied(await remove(ent.admin, "customers", [lead]), "Deleting through an unknown module");
    denied(await remove(ent.admin, "leads", [lead, randomUUID()]), "Deleting a batch with a missing record");
    assert((await rows("crm_leads", "id", lead)).length === 1, "A refused deletion removed the lead.");

    must(await remove(ent.admin, "leads", [lead]), "delete lead");
    assert((await rows("crm_leads", "id", lead)).length === 0, "The lead was not deleted.");
    for (const table of ["crm_notes", "crm_attachments", "crm_activities"]) assert((await rows(table, "lead_id", lead)).length === 0, `${table} outlived the lead.`);
    assert(must(await admin.from("crm_recycle_bin").select("id").eq("company_id", ent.a).eq("module_key", "notes").eq("snapshot->>lead_id", lead), "bin").length === 0, "The lead's note was listed on its own.");
    denied(await restore(lead, ent.staff), "Restoring without administrator rights");
    denied(await restore(lead, ent.adminB), "Restoring from another company");
    const blocker = await createLead(ent.a, ent.staff.id, { email });
    const conflict = await restore(lead);
    assert(/another lead now uses this email/i.test(conflict.error?.message ?? ""), "A clashing email was not explained.");
    must(await admin.from("crm_leads").update({ email: null }).eq("id", blocker).select("id"), "clear email");
    const back = await restore(lead);
    assert(!back.error && back.data === lead, `Restore failed: ${back.error?.message}`);
    for (const table of ["crm_notes", "crm_attachments", "crm_activities"]) assert((await rows(table, "lead_id", lead)).length === 1, `${table} did not come back.`);
    assert((await rows("crm_record_custom_values", "record_id", lead))[0]?.values.phase11_region === "Lagos", "Custom values did not come back.");
    assert((await rows("crm_leads", "id", lead))[0].assigned_user_id === ent.staff.id, "The owner changed on restore.");

    // A contact's deal survives without it and is linked again on restore.
    const account = await createCustomer(ent.a);
    const contact = must(await admin.from("crm_contacts").insert({ company_id: ent.a, customer_id: account, full_name: "Ada Obi", is_primary: true, assigned_user_id: ent.staff.id }).select("id").single(), "contact").id;
    const stages = must(await admin.from("crm_pipeline_stages").select("id,pipeline_id").eq("company_id", ent.a).eq("is_won", false).eq("is_lost", false).order("position"), "stages");
    const deal = must(await admin.from("crm_deals").insert({ company_id: ent.a, pipeline_id: stages[0].pipeline_id, stage_id: stages[0].id, account_id: account, contact_id: contact, title: "Phase 11 deal", amount: 5, currency: "NGN", owner_id: ent.staff.id }).select("id").single(), "deal").id;
    must(await admin.from("crm_deals").update({ stage_id: stages[1].id }).eq("id", deal).select("id"), "move");
    must(await admin.from("crm_activities").insert([
      { company_id: ent.a, customer_id: account, contact_id: contact, deal_id: deal, activity_type: "Call", subject: "On the deal", created_by: ent.staff.id },
      { company_id: ent.a, customer_id: account, contact_id: contact, activity_type: "Call", subject: "On the contact", created_by: ent.staff.id },
    ]).select("id"), "activities");
    await attach({ deal_id: deal });
    must(await remove(ent.admin, "contacts", [contact]), "delete contact");
    assert((await rows("crm_deals", "id", deal))[0]?.contact_id === null, "The deal did not survive its contact.");
    assert((await rows("crm_activities", "deal_id", deal)).length === 1, "The deal lost its activity.");
    const contactBack = await restore(contact);
    assert(!contactBack.error, `Contact restore failed: ${contactBack.error?.message}`);
    assert((await rows("crm_deals", "id", deal))[0].contact_id === contact, "The deal was not linked again.");
    assert((await rows("crm_activities", "contact_id", contact)).length === 2, "The contact's activities did not come back.");
    assert((await rows("crm_contacts", "id", contact))[0].is_primary, "The primary contact lost its place.");

    const history = (await rows("crm_deal_stage_history", "deal_id", deal)).length;
    must(await remove(ent.admin, "deals", [deal]), "delete deal");
    assert((await rows("crm_deals", "id", deal)).length === 0, "The deal was not deleted.");
    must(await remove(ent.admin, "contacts", [contact]), "delete contact after its deal");
    const dealBack = await restore(deal);
    assert(!dealBack.error, `Deal restore failed: ${dealBack.error?.message}`);
    assert((await rows("crm_deal_stage_history", "deal_id", deal)).length === history, "Stage history changed on restore.");
    assert((await rows("crm_deals", "id", deal))[0].contact_id === null, "A missing contact was linked.");
    assert((await rows("crm_notes", "deal_id", deal)).length === 1 && (await rows("crm_activities", "deal_id", deal)).length === 1, "The deal's note or activity did not come back.");

    // Converted leads and the contacts they made are the record of where a customer came from.
    const converting = await createLead(ent.a, ent.staff.id);
    const converted = must(await ent.admin.client.rpc("crm_convert_lead", { p_lead_id: converting, p_existing_customer_id: null }), "convert");
    denied(await remove(ent.admin, "leads", [converting]), "Deleting a converted lead");
    denied(await remove(ent.admin, "contacts", [converted.contact_id]), "Deleting a converted lead's contact");
  });

  await test("duplicates are found and merged without losing anything, by CRM administrators only", async () => {
    const merge = (user, module, keep, ids, choices = {}, company = ent.a) => user.client.rpc("crm_merge_records", { _company_id: company, _module_key: module, _keep_id: keep, _merge_ids: ids, _choices: choices });
    const find = (user, module, company = ent.a) => user.client.rpc("crm_find_duplicate_records", { _company_id: company, _module_key: module });
    const together = (result, ids) => must(result, "duplicates").groups.find((group) => ids.every((id) => group.ids.includes(id)));
    const row = async (table, id) => must(await admin.from(table).select("*").eq("id", id).single(), table);

    const suffix = String(Date.now()).slice(-7);
    const emailB = `${randomUUID()}@crm-security.invalid`;
    const keep = await createLead(ent.a, ent.staff.id, { phone: `0803${suffix}`, email: null, notes: "keep me" });
    const spare = await createLead(ent.a, ent.staff2.id, { phone: `+234 803 ${suffix}`, email: emailB });
    must(await admin.from("crm_notes").insert({ company_id: ent.a, lead_id: spare, body: "from the copy", created_by: ent.staff.id }).select("id"), "note");
    must(await admin.from("crm_attachments").insert({ company_id: ent.a, lead_id: spare, file_name: "a.pdf", storage_path: `${ent.a}/${randomUUID()}.pdf`, mime_type: "application/pdf", size_bytes: 5, uploaded_by: ent.staff.id }).select("id"), "file");
    must(await admin.from("crm_activities").insert({ company_id: ent.a, lead_id: spare, activity_type: "Call", subject: "Copy call", created_by: ent.staff.id }).select("id"), "activity");
    assert(together(await find(ent.admin, "leads"), [keep, spare])?.reasons.includes("phone"), "The same phone in two styles was not matched.");
    for (const user of [ent.staff, ent.manager, ent.finance, ent.viewer, ent.outsider, ent.adminB]) {
      denied(await find(user, "leads"), "Listing duplicates without administrator rights");
      denied(await merge(user, "leads", keep, [spare]), "Merging without administrator rights");
    }
    const foreign = await createLead(ent.b, null);
    denied(await merge(ent.admin, "leads", keep, [foreign]), "Merging another company's lead");
    denied(await merge(ent.admin, "leads", keep, [keep]), "Merging a lead with itself");
    denied(await merge(ent.admin, "leads", keep, [spare], { email: foreign }), "Taking a value from an unrelated record");
    denied(await merge(ent.admin, "leads", keep, [spare], { company_id: spare }), "Choosing a protected column");
    denied(await merge(ent.admin, "deals", keep, [spare]), "Merging deals");

    must(await merge(ent.admin, "leads", keep, [spare], { email: spare, assigned_user_id: spare }), "merge leads");
    const merged = await row("crm_leads", keep);
    assert(merged.email === emailB && merged.assigned_user_id === ent.staff2.id && merged.notes === "keep me", "The chosen values were not kept.");
    for (const table of ["crm_notes", "crm_attachments", "crm_activities"]) assert(must(await admin.from(table).select("id").eq("lead_id", keep), table).length === 1, `${table} did not move.`);
    assert(must(await admin.from("crm_leads").select("id").eq("id", spare), "spare").length === 0, "The copy is still there.");
    const [binned] = must(await ent.admin.client.from("crm_recycle_bin").select("id,label").eq("original_id", spare), "bin");
    assert(binned?.label.endsWith("(merged)"), "The merged copy is not in the recycle bin.");
    must(await admin.from("crm_leads").update({ email: null }).eq("id", keep).select("id"), "clear email");
    assert(!(await ent.admin.client.rpc("crm_restore_recycle_bin_item", { _item_id: binned.id })).error, "The merged copy could not be restored.");

    // Contacts: deals and the converted lead follow, and the account keeps one primary contact.
    const source = await createLead(ent.a, ent.staff.id);
    const converted = must(await ent.admin.client.rpc("crm_convert_lead", { p_lead_id: source, p_existing_customer_id: null }), "convert");
    const from = await row("crm_contacts", converted.contact_id);
    const target = must(await admin.from("crm_contacts").insert({ company_id: ent.a, customer_id: from.customer_id, full_name: from.full_name.toUpperCase(), job_title: "Director", is_primary: false, assigned_user_id: ent.staff.id }).select("id").single(), "contact").id;
    const stage = must(await admin.from("crm_pipeline_stages").select("id,pipeline_id").eq("company_id", ent.a).eq("is_won", false).eq("is_lost", false).limit(1), "stage")[0];
    const deal = must(await admin.from("crm_deals").insert({ company_id: ent.a, pipeline_id: stage.pipeline_id, stage_id: stage.id, account_id: from.customer_id, contact_id: from.id, title: "Merge deal", amount: 5, currency: "NGN", owner_id: ent.staff.id }).select("id").single(), "deal").id;
    assert(together(await find(ent.admin, "contacts"), [from.id, target])?.reasons.includes("name"), "The same name was not matched.");
    const elsewhere = must(await admin.from("crm_contacts").insert({ company_id: ent.a, customer_id: await createCustomer(ent.a), full_name: from.full_name }).select("id").single(), "contact").id;
    denied(await merge(ent.admin, "contacts", target, [elsewhere]), "Merging contacts of different accounts");
    must(await merge(ent.admin, "contacts", target, [from.id], { email: from.id }), "merge contacts");
    const kept = await row("crm_contacts", target);
    assert(kept.email === from.email && kept.job_title === "Director" && kept.is_primary && kept.source_lead_id === source, "The kept contact is missing something.");
    assert((await row("crm_deals", deal)).contact_id === target, "The deal did not follow.");
    assert((await row("crm_leads", source)).converted_contact_id === target, "The converted lead did not follow.");
  });

  await test("custom-field filters and the accounts list show only what the caller may see", async () => {
    for (const [key, type] of [["phase11_city", "text"], ["phase11_size", "number"], ["phase11_secret", "text"]]) {
      must(await ent.admin.client.from("crm_custom_fields").insert({ company_id: ent.a, module_key: "leads", field_key: key, label: key, field_type: type }).select("id"), "field");
    }
    must(await ent.admin.client.from("crm_custom_field_permissions").insert({ company_id: ent.a, module_key: "leads", field_key: "phase11_secret", profile: "crm_viewer", can_read: false, can_write: false }).select("profile"), "restriction");
    const own = await createLead(ent.a, ent.staff.id);
    const other = await createLead(ent.a, ent.staff2.id);
    for (const [id, size] of [[own, 9], [other, 10]]) must(await ent.admin.client.rpc("crm_save_record_custom_values", { _company_id: ent.a, _module_key: "leads", _record_id: id, _values: { phase11_city: "Lagos", phase11_size: size, phase11_secret: "hidden" } }), "values");
    const list = (user) => user.client.from("crm_leads_search_custom").select("id,cf").eq("company_id", ent.a);
    const ids = (result) => must(result, "filter").map((item) => item.id);
    assert(ids(await list(ent.admin).eq("cf->>phase11_city", "Lagos").order("cf->phase11_size")).join() === [own, other].join(), "Numbers did not sort as numbers.");
    assert(ids(await list(ent.admin).gt("cf->phase11_size", 9)).join() === other, "Numbers did not compare as numbers.");
    assert(ids(await list(ent.staff).eq("cf->>phase11_city", "Lagos")).join() === own, "Staff matched another person's lead.");
    assert(ids(await list(ent.adminB)).length === 0 && ids(await list(ent.outsider)).length === 0, "Another company saw leads.");
    assert(ids(await list(ent.viewer).eq("cf->>phase11_secret", "hidden")).length === 0, "A filter revealed a restricted field.");
    assert(ids(await list(ent.viewer).eq("cf->>phase11_city", "Lagos")).length === 2, "A viewer lost the fields they may read.");
    assert(must(await ent.staff.client.rpc("crm_readable_custom_values", { _module_key: "leads" }), "values").every((item) => item.record_id !== other), "Values of a hidden lead were returned.");

    const account = await createCustomer(ent.a);
    must(await admin.from("crm_contacts").insert([{ company_id: ent.a, customer_id: account, full_name: "One", assigned_user_id: ent.staff.id }, { company_id: ent.a, customer_id: account, full_name: "Two", assigned_user_id: ent.staff2.id }]).select("id"), "contacts");
    const seen = async (user) => must(await user.client.from("crm_accounts_search").select("contact_count,classification,has_owner").eq("id", account), "account");
    assert((await seen(ent.admin))[0]?.contact_count === 2 && (await seen(ent.admin))[0].has_owner === false && (await seen(ent.admin))[0].classification === "Standard", "Account figures are wrong.");
    assert((await seen(ent.staff))[0]?.contact_count === 1, "Staff counted contacts they cannot open.");
    assert((await seen(ent.adminB)).length === 0 && (await seen(ent.outsider)).length === 0, "Another company saw an account.");
    for (const view of ["crm_leads_search_custom", "crm_contacts_search_custom", "crm_deals_search_custom", "crm_accounts_search"]) denied(await userClient().from(view).select("id").limit(1), `Anonymous access to ${view}`);
  });

  await test("credentials, logs and grants: secrets unreadable and server-written tables read-only", async () => {
    const [token] = must(await ent.admin.client.rpc("crm_create_api_token", { _company_id: ent.a, _name: "Ent token" }), "token");
    denied(await ent.admin.client.from("crm_api_tokens").select("token_hash"), "Reading token_hash");
    denied(await ent.admin.client.from("crm_webhooks").select("secret_hash"), "Reading secret_hash");
    denied(await ent.admin.client.from("crm_api_tokens").insert({ company_id: ent.a, name: "forged", token_prefix: "x", token_hash: randomUUID(), created_by: ent.admin.id }), "Inserting a token row");
    denied(await ent.admin.client.from("crm_api_tokens").delete().eq("id", token.id), "Deleting a token's history");
    denied(await ent.admin.client.rpc("crm_create_api_token", { _company_id: ent.a, _name: "Bad scope", _scopes: ["root"] }), "An unknown token scope");
    denied(await ent.admin.client.rpc("crm_create_api_token", { _company_id: ent.a, _name: "Expired", _expires_at: "2001-01-01" }), "An already expired token");
    denied(await ent.adminB.client.rpc("crm_revoke_api_token", { _company_id: ent.b, _token_id: token.id }), "Revoking another tenant's token");
    assert(!(await ent.admin.client.rpc("crm_revoke_api_token", { _company_id: ent.a, _token_id: token.id })).error, "Token revocation failed.");
    const audit = must(await ent.admin.client.from("crm_settings_audit").select("before_state,after_state").eq("entity_type", "crm_api_tokens"), "audit");
    assert(audit.length >= 2 && !JSON.stringify(audit).includes("token_hash"), "The settings audit exposes token hashes.");
    for (const [table, row] of [
      ["crm_workflow_runs", { company_id: ent.a, entity_type: "lead", entity_id: randomUUID(), trigger_event: "x", status: "succeeded" }],
      ["crm_import_jobs", { company_id: ent.a, module_key: "leads", file_name: "x", imported_rows: 9, created_by: ent.admin.id }],
      ["crm_in_app_notifications", { company_id: ent.a, recipient_user_id: ent.admin.id, title: "forged" }],
      ["crm_webhook_deliveries", { company_id: ent.a, webhook_id: randomUUID(), event_type: "lead.created", success: true }],
    ]) denied(await ent.admin.client.from(table).insert(row), `A forged ${table} row`);

    // The exact column lists and ordering the application requests.
    must(await ent.admin.client.from("crm_webhooks").select("id,company_id,name,target_url,event_types,is_active,created_by,created_at").eq("company_id", ent.a).order("created_at", { ascending: false }), "webhook list");
    must(await ent.admin.client.from("crm_api_tokens").select("id,company_id,name,token_prefix,scopes,expires_at,revoked_at,last_used_at,created_by,created_at").eq("company_id", ent.a).order("created_at", { ascending: false }), "token list");
    must(await ent.admin.client.from("crm_webhook_deliveries").select("*").eq("company_id", ent.a).order("created_at", { ascending: false }), "delivery list");

    const hook = (host) => add(ent.admin, "crm_webhooks", { company_id: ent.a, name: "Hook", target_url: `https://${host}/x`, event_types: ["lead.created"], created_by: ent.admin.id }, "id");
    for (const host of ["127.0.0.1", "127.1", "0x7f.0.0.1", "0177.0.0.1", "2130706433", "10.0.0.1", "169.254.169.254", "[::1]", "[0:0:0:0:0:0:0:1]", "[::7f00:1]", "[::ffff:10.0.0.1]", "[64:ff9b::7f00:1]", "[2002:7f00:1::]", "[fd00::1]", "redis", "db.internal", "user@example.com", "example.com\\@127.0.0.1"]) {
      denied(await hook(host), `Webhook host ${host}`);
    }
    for (const host of ["hooks.example.com", "example.com:8443", "93.184.216.34", "[2606:2800:220:1::1]"]) must(await hook(host), `webhook host ${host}`);
  });

  await test("Phase 7 configuration is tenant-isolated and closed to non-administrators", async () => {
    const seed = {
      crm_workflows: { name: "Seed", trigger_event: "lead_created" },
      crm_assignment_rules: { name: "Seed", module_key: "leads", assign_to_user_id: ent.staff.id, is_active: false },
      crm_scoring_rules: { name: "Seed", field_key: "email", operator: "is_not_empty", score_delta: 1 },
      crm_approval_processes: { name: "Seed", module_key: "leads", is_active: false },
      crm_retention_policies: { module_key: "contacts", retain_days: 90 },
      crm_org_variables: { var_key: "SEED_KEY", var_value: "v" },
      crm_webforms: { name: "Seed" },
      crm_channel_connections: { channel_key: "email" },
    };
    const authored = ["crm_workflows", "crm_assignment_rules", "crm_scoring_rules", "crm_approval_processes", "crm_webforms"];
    for (const [table, values] of Object.entries(seed)) {
      const row = (user, companyId) => ({ company_id: companyId, ...values, ...(authored.includes(table) ? { created_by: user.id } : {}) });
      const own = await ent.admin.client.from(table).insert(row(ent.admin, ent.a));
      assert(!own.error, `${table}: administrator insert failed: ${own.error?.message}`);
      for (const [label, user] of [["staff", ent.staff], ["finance", ent.finance], ["viewer", ent.viewer], ["other tenant", ent.adminB], ["outsider", ent.outsider]]) {
        denied(await user.client.from(table).insert(row(user, ent.a)), `${table} insert by ${label}`);
        assert(must(await user.client.from(table).select("company_id").eq("company_id", ent.a), `${table} read`).length === 0, `${table} is readable by ${label}.`);
        const changed = await user.client.from(table).delete().eq("company_id", ent.a).select("company_id");
        assert(changed.error || changed.data.length === 0, `${table} rows were deleted by ${label}.`);
      }
      const anonRead = await userClient().from(table).select("company_id");
      denied(anonRead, `${table} anonymous read`);
    }
  });

  await test("search, reports, dashboard, facets and bulk updates work per role and stay in the tenant", async () => {
    const marker = `Zq${randomUUID().slice(0, 8)}`;
    const mine = must(await add(ent.staff, "crm_leads", { company_id: ent.a, full_name: `${marker} mine`, source: "Event", assigned_user_id: ent.staff.id }, "id"), "lead");
    must(await add(ent.staff2, "crm_leads", { company_id: ent.a, full_name: `${marker} theirs`, source: "Event", assigned_user_id: ent.staff2.id }, "id"), "lead");
    must(await admin.from("customers").update({ name: `${marker} account` }).eq("id", entAccount).select("id").single(), "rename account");
    const search = async (user, companyId = ent.a) => user.client.rpc("crm_global_search", { _company_id: companyId, _query: marker });
    const all = must(await search(ent.admin), "admin search");
    assert(all.filter((r) => r.module_key === "leads").length === 2 && all.some((r) => r.module_key === "accounts"), "Global search missed records.");
    const scoped = must(await search(ent.staff), "staff search").filter((r) => r.module_key === "leads");
    assert(scoped.length === 1 && scoped[0].record_id === mine.id, "Global search leaked a colleague's lead.");
    denied(await search(ent.adminB), "Searching another tenant");
    assert(must(await search(ent.adminB, ent.b), "own search").length === 0, "Search crossed tenants.");

    const report = async (user, type) => must(await user.client.rpc("crm_analytics_report", { _company_id: ent.a, _report_type: type, _from: null, _to: null }), `${type} report`);
    const wonDeals = must(await admin.from("crm_deals").select("id").eq("company_id", ent.a).eq("stage_id", entWonStage.id), "won deals").length;
    const totalDeals = must(await admin.from("crm_deals").select("id").eq("company_id", ent.a), "deals").length;
    for (const type of ["sales", "performance"]) {
      const sales = await report(ent.admin, type);
      const sum = (key) => sales.by_owner.reduce((total, owner) => total + owner[key], 0);
      assert(wonDeals > 0 && sales.kpis.won_deals === wonDeals && sum("won_count") === wonDeals && sum("count") === totalDeals && totalDeals > wonDeals, `${type}: won deals are miscounted for all time.`);
    }
    assert((await report(ent.admin, "leads")).by_source.every((s) => typeof s.converted === "number"), "Lead report lacks conversions by source.");
    assert(Array.isArray((await report(ent.admin, "activities")).by_type), "Activity report failed.");
    // One clock reading: a millisecond between two would make the range five weeks, not four.
    const now = Date.now();
    const from = new Date(now - 27 * 864e5).toISOString();
    const summary = must(await ent.admin.client.rpc("crm_dashboard_summary", { _company_id: ent.a, _from: from, _to: new Date(now + 864e5).toISOString() }), "dashboard");
    assert(summary.deal_trend.length === 4 && summary.deal_trend.some((b) => Number(b.current_value) > 0), "Dashboard trend is empty.");
    for (const user of [ent.admin, ent.staff, ent.finance, ent.viewer, ent.manager]) {
      for (const module of ["leads", "contacts", "deals", "activities"]) must(await user.client.rpc("crm_get_module_facet_counts", { _company_id: ent.a, _module_key: module }), `${module} facets`);
    }
    denied(await ent.adminB.client.rpc("crm_analytics_report", { _company_id: ent.a, _report_type: "sales", _from: null, _to: null }), "Another tenant's report");
    denied(await ent.adminB.client.rpc("crm_dashboard_summary", { _company_id: ent.a, _from: from, _to: from }), "Another tenant's dashboard");

    const contact = must(await add(ent.admin, "crm_contacts", { company_id: ent.a, customer_id: entAccount, full_name: "Bulk", assigned_user_id: ent.staff.id }, "id"), "contact");
    const bulk = (user, assignee) => user.client.rpc("crm_bulk_update_contacts", { p_contact_ids: [contact.id], p_is_active: null, p_update_assignee: true, p_assigned_user_id: assignee });
    denied(await bulk(ent.staff2, ent.staff2.id), "Bulk-taking a colleague's contact");
    denied(await bulk(ent.adminB, ent.adminB.id), "Bulk-updating another tenant's contact");
    denied(await bulk(ent.admin, ent.adminB.id), "Bulk-assigning to another tenant's user");
    assert(must(await bulk(ent.admin, ent.staff2.id), "bulk contacts") === 1, "Bulk contact update failed.");
    const activity = must(await add(ent.admin, "crm_activities", { company_id: ent.a, lead_id: mine.id, activity_type: "Task", subject: "Bulk", assigned_user_id: ent.staff.id }, "id"), "activity");
    const bulkActivity = (user) => user.client.rpc("crm_bulk_update_activities", { p_activity_ids: [activity.id], p_mark_complete: true });
    denied(await bulkActivity(ent.staff2), "Bulk-completing a colleague's activity");
    assert(must(await bulkActivity(ent.admin), "bulk activities") === 1, "Bulk activity update failed.");
  });

  await test("CSV import creates records under the caller's own permissions and logs true counts", async () => {
    const load = (user, module, rows, companyId = ent.a) => user.client.rpc("crm_import_records", { _company_id: companyId, _module_key: module, _file_name: "test.csv", _rows: rows });
    const email = `${randomUUID()}@crm-security.invalid`;
    must(await add(ent.admin, "crm_assignment_rules", { company_id: ent.a, module_key: "leads", name: "Import routing", conditions: [{ field: "source", operator: "equals", value: "Referral" }], assign_to_user_id: ent.staff2.id, created_by: ent.admin.id }, "id"), "rule");
    const result = must(await load(ent.admin, "leads", [
      { full_name: "Import One", email, source: "referral" }, { full_name: "Duplicate", email }, { full_name: " " }, { full_name: "Bad source", source: "Carrier pigeon" }, { full_name: "Import Two" },
    ]), "lead import");
    assert(result.total === 5 && result.imported === 2 && result.failed === 3 && result.errors.map((e) => e.row).join() === "2,3,4", `Unexpected import result: ${JSON.stringify(result)}`);
    const imported = must(await admin.from("crm_leads").select("assigned_user_id,created_by,source").eq("company_id", ent.a).eq("email", email).single(), "imported lead");
    assert(imported.assigned_user_id === ent.staff2.id && imported.created_by === ent.admin.id && imported.source === "Referral", "The import bypassed assignment or authorship.");
    const job = must(await ent.admin.client.from("crm_import_jobs").select("imported_rows,failed_rows,created_by").eq("id", result.job_id).single(), "import job");
    assert(job.imported_rows === 2 && job.failed_rows === 3 && job.created_by === ent.admin.id, "The import log does not match what happened.");
    const staffImport = must(await load(ent.staff, "leads", [{ full_name: "Staff import" }]), "staff import");
    assert(staffImport.imported === 1, `Staff import failed: ${JSON.stringify(staffImport)}`);
    assert(must(await load(ent.viewer, "leads", [{ full_name: "Viewer import" }]), "viewer import").imported === 0, "A read-only viewer imported a lead.");
    const contacts = must(await load(ent.admin, "contacts", [{ full_name: "Known", business_name: await readField("customers", entAccount, "name") }, { full_name: "Unknown", business_name: "No such account" }]), "contact import");
    assert(contacts.imported === 1 && contacts.failed === 1, `Contact import: ${JSON.stringify(contacts)}`);
    denied(await load(ent.adminB, "leads", [{ full_name: "x" }]), "Importing into another tenant");
    denied(await load(ent.admin, "accounts", [{ full_name: "x" }]), "Importing invoicing customers");
    denied(await load(ent.admin, "leads", Array.from({ length: 501 }, () => ({ full_name: "x" }))), "Importing more than 500 rows");
    must(await admin.from("crm_assignment_rules").delete().eq("company_id", ent.a).select("id"), "clear rules");
  });

  await test("webhooks: signed outbox events, tenant scope, retries and lost-claim safety", async () => {
    must(await admin.from("crm_webhooks").delete().eq("company_id", ent.a).select("id"), "clear hooks");
    const hook = must(await add(ent.admin, "crm_webhooks", { company_id: ent.a, name: "Outbox", target_url: "https://hooks.example.com/x", event_types: ["lead.created", "lead.status_changed"], created_by: ent.admin.id }, "id"), "webhook");
    denied(await add(ent.admin, "crm_webhooks", { company_id: ent.a, name: "Bad event", target_url: "https://hooks.example.com/x", event_types: ["lead.exploded"], created_by: ent.admin.id }, "id"), "An unknown event type");
    const lead = (values = {}) => add(ent.admin, "crm_leads", { company_id: ent.a, full_name: "Hooked", notes: "internal only", ...values }, "id");
    must(await lead(), "lead before a secret exists");
    const sent = async () => must(await admin.from("crm_webhook_deliveries").select("id,event_type,status,attempts,payload,response_status,error_message").eq("webhook_id", hook.id).order("created_at"), "deliveries");
    assert((await sent()).length === 0, "Events were queued for a webhook that cannot sign them.");
    for (const user of [ent.staff, ent.adminB]) denied(await user.client.rpc("crm_rotate_webhook_secret", { _webhook_id: hook.id }), "An unauthorized secret rotation");
    const secret = must(await ent.admin.client.rpc("crm_rotate_webhook_secret", { _webhook_id: hook.id }), "secret");
    denied(await ent.admin.client.from("crm_webhooks").select("signing_secret_id"), "Reading the secret reference");

    const created = must(await lead(), "lead");
    must(await ent.admin.client.from("crm_leads").update({ notes: "still internal" }).eq("id", created.id).select("id").single(), "internal edit");
    must(await ent.admin.client.from("crm_leads").update({ status: "Contacted" }).eq("id", created.id).select("id").single(), "status edit");
    must(await admin.from("crm_leads").insert({ company_id: ent.b, full_name: "Other tenant" }).select("id"), "other tenant lead");
    const queued = await sent();
    assert(queued.map((d) => d.event_type).join() === "lead.created,lead.status_changed", `Unexpected events: ${JSON.stringify(queued)}`);
    assert(queued[0].payload.data.id === created.id && !JSON.stringify(queued).includes("internal"), "The payload is wrong or leaks internal notes.");

    for (const user of [ent.admin, ent.staff]) denied(await user.client.rpc("crm_claim_webhook_deliveries", { _limit: 5 }), "A browser session claiming deliveries");
    const claim = async () => must(await admin.rpc("crm_claim_webhook_deliveries", { _limit: 50 }), "claim").filter((d) => queued.some((q) => q.id === d.id));
    const [one, two] = await claim();
    assert(one.signing_secret === secret && two.signing_secret === secret, "The worker did not receive the signing secret.");
    assert((await claim()).length === 0, "Two workers claimed the same delivery.");
    const complete = async (d, attempt, status) => must(await admin.rpc("crm_complete_webhook_delivery", { _delivery_id: d.id, _attempt: attempt, _response_status: status }), "complete");
    assert(await complete(one, 1, 204) === "succeeded" && await complete(two, 1, 500) === "pending", "Delivery outcomes are wrong.");
    assert((await claim()).length === 0, "A failed delivery was retried without waiting.");
    for (let attempt = 2; attempt <= 6; attempt += 1) {
      must(await admin.from("crm_webhook_deliveries").update({ next_attempt_at: "2020-01-01" }).eq("id", two.id).select("id"), "make due");
      const [again] = await claim();
      assert(again?.attempts === attempt, `Retry ${attempt} did not happen.`);
      assert(await complete(two, attempt - 1, 200) === null, "A stale worker overwrote a newer attempt.");
      assert(await complete(two, attempt, 503) === (attempt === 6 ? "failed" : "pending"), `Attempt ${attempt} ended in the wrong state.`);
    }
    must(await ent.admin.client.from("crm_webhooks").update({ is_active: false }).eq("id", hook.id).select("id").single(), "pause hook");
    must(await lead(), "lead while paused");
    assert((await sent()).length === 2, "A paused webhook still queued events.");
    must(await ent.admin.client.from("crm_webhooks").delete().eq("id", hook.id).select("id").single(), "delete hook");
  });

  await test("API tokens authenticate, stay in their tenant and honour scope, expiry, revocation and leavers", async () => {
    const mint = async (user, company, scopes) => must(await user.client.rpc("crm_create_api_token", { _company_id: company, _name: "Api", _scopes: scopes }), "token")[0];
    const call = async (raw, operation, resource, params = {}) => must(await admin.rpc("crm_api_request", { _token_hash: createHash("sha256").update(raw).digest("hex"), _operation: operation, _resource: resource, _params: params }), "api");
    const read = await mint(ent.admin2, ent.a, ["crm.read"]);
    const write = await mint(ent.admin2, ent.a, ["crm.write"]);
    const foreign = await mint(ent.adminB, ent.b, ["crm.read", "crm.write"]);
    denied(await ent.admin.client.rpc("crm_api_request", { _token_hash: "x", _operation: "list", _resource: "leads" }), "Calling the API function from a browser session");

    const ids = new Set();
    let after;
    do {
      const page = await call(read.raw_token, "list", "leads", { limit: "7", ...(after ? { after } : {}) });
      assert(page.status === 200 && page.body.data.length <= 7, "Lead listing failed.");
      for (const row of page.body.data) {
        assert(!ids.has(row.id) && !("notes" in row) && !("company_id" in row), "A page repeated a row or exposed internal columns.");
        ids.add(row.id);
      }
      after = page.body.next_after;
    } while (after);
    const expected = must(await admin.from("crm_leads").select("id").eq("company_id", ent.a), "leads");
    assert(ids.size === expected.length && expected.every((row) => ids.has(row.id)), "Paging did not return exactly this company's leads.");
    for (const resource of ["contacts", "deals"]) assert((await call(read.raw_token, "list", resource)).status === 200, `${resource} listing failed.`);
    const foreignLeads = (await call(foreign.raw_token, "list", "leads")).body.data;
    assert(foreignLeads.length > 0 && foreignLeads.every((row) => !ids.has(row.id)), "A token crossed tenants.");

    assert((await call(read.raw_token, "create", "leads", { full_name: "x" })).status === 403, "A read token wrote data.");
    assert((await call(write.raw_token, "list", "leads")).status === 403, "A write-only token read data.");
    const email = `${randomUUID()}@crm-security.invalid`;
    const created = await call(write.raw_token, "create", "leads", { full_name: "Api lead", email, source: "Partner", company_id: ent.b, assigned_user_id: ent.adminB.id, status: "Converted", score: 99 });
    assert(created.status === 201 && created.body.data.status === "New" && created.body.data.assigned_user_id === null, `API lead: ${JSON.stringify(created)}`);
    await expectNoChange("crm_leads", created.body.data.id, "company_id", ent.a);
    assert((await call(write.raw_token, "create", "leads", { full_name: "Again", email })).status === 409, "A duplicate was not reported.");
    assert((await call(write.raw_token, "create", "leads", {})).status === 422, "A nameless lead was accepted.");
    assert((await call(write.raw_token, "create", "deals", { title: "x" })).status === 405, "Deals became writable.");
    assert((await call(read.raw_token, "list", "customers")).status === 404, "An unknown resource was served.");
    assert((await call(read.raw_token, "list", "leads", { after: "'; drop table x" })).status === 400, "A malformed cursor was accepted.");

    assert(await readField("crm_api_tokens", read.id, "last_used_at"), "Token use was not recorded.");
    assert(must(await admin.from("crm_settings_audit").select("id").eq("entity_id", read.id), "audit").length === 1, "Using a token wrote to the settings audit.");
    assert((await call("tsf_unknown", "list", "leads")).status === 401, "An unknown token worked.");
    assert(!(await ent.admin.client.rpc("crm_revoke_api_token", { _company_id: ent.a, _token_id: write.id })).error, "revoke");
    assert((await call(write.raw_token, "create", "leads", { full_name: "x" })).status === 401, "A revoked token worked.");
    must(await admin.from("company_members").update({ status: "Disabled" }).eq("company_id", ent.a).eq("user_id", ent.admin2.id).select("user_id"), "disable");
    assert((await call(read.raw_token, "list", "leads")).status === 401, "A leaver's token worked.");
    must(await admin.from("company_members").update({ status: "Active" }).eq("company_id", ent.a).eq("user_id", ent.admin2.id).select("user_id"), "enable");
    must(await admin.from("crm_api_tokens").update({ expires_at: "2020-01-01" }).eq("id", read.id).select("id"), "expire");
    assert((await call(read.raw_token, "list", "leads")).status === 401, "An expired token worked.");
    const statuses = [];
    for (let i = 0; i < 125; i += 1) statuses.push((await call(foreign.raw_token, "list", "customers")).status);
    assert(statuses.includes(404) && statuses.at(-1) === 429, "The rate limit never applied.");
  });

  await test("public webforms create routed leads, need a CAPTCHA, and reveal nothing", async () => {
    const form = must(await add(ent.admin, "crm_webforms", { company_id: ent.a, name: "Contact us", fields: ["full_name", "email", "notes"], default_source: "Website", assign_to_user_id: ent.staff.id, created_by: ent.admin.id }, "id"), "form");
    denied(await add(ent.admin, "crm_webforms", { company_id: ent.a, name: "Bad field", fields: ["full_name", "status"], created_by: ent.admin.id }, "id"), "A form exposing an internal field");
    denied(await add(ent.admin, "crm_webforms", { company_id: ent.a, name: "Foreign owner", assign_to_user_id: ent.adminB.id, created_by: ent.admin.id }, "id"), "A form owned by another tenant's user");
    const send = async (values, captcha = true, client = randomUUID()) => must(await admin.rpc("crm_submit_webform", { _form_id: form.id, _values: values, _captcha_verified: captcha, _client_key: client }), "submit");
    denied(await userClient().rpc("crm_submit_webform", { _form_id: form.id, _values: {}, _captcha_verified: true, _client_key: "x" }), "An anonymous visitor skipping the server's CAPTCHA check");
    const email = `${randomUUID()}@crm-security.invalid`;
    assert((await send({ full_name: "Visitor", email })).status === 404, "A paused form accepted a submission.");
    must(await ent.admin.client.from("crm_webforms").update({ is_active: true }).eq("id", form.id).select("id").single(), "activate");
    assert((await send({ full_name: "Visitor", email }, false)).status === 400, "The CAPTCHA was not enforced.");
    assert((await send({ full_name: "Visitor" })).status === 422, "A lead with no way to reply was accepted.");
    const ok = await send({ full_name: "Visitor", email, notes: "Hello", status: "Converted", company_id: ent.b, phone: "not asked for" });
    assert(ok.status === 200, `Submission failed: ${JSON.stringify(ok)}`);
    const lead = must(await admin.from("crm_leads").select("company_id,assigned_user_id,source,status,phone,notes").eq("email", email).single(), "form lead");
    assert(lead.company_id === ent.a && lead.assigned_user_id === ent.staff.id && lead.source === "Website" && lead.status === "New" && lead.phone === null && lead.notes === "Hello", `Wrong lead: ${JSON.stringify(lead)}`);
    assert(JSON.stringify(await send({ full_name: "Visitor", email })) === JSON.stringify(ok), "A repeat submission reveals that the person is already a lead.");
    assert(await readField("crm_webforms", form.id, "submissions_count") === 1, "The submission count is wrong.");
    const repeats = [];
    for (let i = 0; i < 6; i += 1) repeats.push((await send({}, true, "same-visitor")).status);
    assert(repeats.at(-1) === 429 && repeats[4] === 422, "One visitor can flood a form.");
    const definition = must(await admin.rpc("crm_get_public_webform", { _form_id: form.id }), "definition");
    assert(Object.keys(definition).sort().join() === "fields,name,require_captcha", "The public form definition exposes tenant details.");
  });

  if (process.env.CRM_TEST_DB_URL) {
    const db = new URL(process.env.CRM_TEST_DB_URL);
    assert(["localhost", "127.0.0.1"].includes(db.hostname), "Background job tests are restricted to a loopback database.");
    const runSql = (sql) => execFileSync("psql", [process.env.CRM_TEST_DB_URL, "-qAt", "-v", "ON_ERROR_STOP=1", "-c", sql]).toString().trim();
    await test("retention removes only what its rules allow, only where switched on", async () => {
      const contact = async (name) => must(await admin.from("crm_contacts").insert({ company_id: ent.a, customer_id: entAccount, full_name: name, assigned_user_id: ent.staff.id }).select("id").single(), "contact").id;
      const [dormant, busy, recent] = [await contact("Dormant"), await contact("Busy"), await contact("Recent")];
      must(await admin.from("crm_activities").insert({ company_id: ent.a, contact_id: busy, customer_id: entAccount, activity_type: "Task", subject: "Open", created_by: ent.admin.id }).select("id"), "activity");
      const workflow = must(await add(ent.admin, "crm_workflows", { company_id: ent.a, name: "Run once", trigger_event: "lead_created", is_active: false, created_by: ent.admin.id }, "id"), "workflow");
      const run = (values) => ({ company_id: ent.a, workflow_id: workflow.id, entity_type: "lead", entity_id: randomUUID(), trigger_event: "lead_created", branch_taken: "yes", executed_at: "2020-01-01", ...values });
      must(await admin.from("crm_workflow_runs").insert([run({ status: "succeeded" }), run({ status: "failed" })]).select("id"), "runs");
      const binned = (company, when) => ({ company_id: company, module_key: "notes", original_id: randomUUID(), label: "x", snapshot: {}, deleted_at: when });
      must(await admin.from("crm_recycle_bin").insert([binned(ent.a, "2020-01-01"), binned(ent.a, new Date().toISOString()), binned(ent.b, "2020-01-01")]).select("id"), "bin");
      runSql(`set session_replication_role = replica; update public.crm_contacts set updated_at = '2020-01-01' where id in ('${dormant}','${busy}')`);

      const leadsBefore = must(await admin.from("crm_leads").select("id").eq("company_id", ent.a), "leads").length;
      must(await ent.admin.client.from("crm_retention_policies").delete().eq("company_id", ent.a).select("module_key"), "clear");
      const policies = ["contacts", "recycle_bin", "workflow_runs"].map((module_key) => ({ company_id: ent.a, module_key, retain_days: 90, auto_archive: true }));
      const saved = await ent.admin.client.from("crm_retention_policies").insert(policies);
      assert(!saved.error, `Saving retention failed: ${saved.error?.message}`);
      denied(await ent.admin.client.from("crm_retention_policies").insert({ company_id: ent.a, module_key: "leads", retain_days: 90 }), "A retention rule on leads");
      denied(await ent.admin.client.from("crm_retention_policies").update({ last_affected: 5 }).eq("company_id", ent.a), "Forging a retention result");
      runSql("select private.crm_apply_retention_policies()");

      await expectNoChange("crm_contacts", dormant, "is_active", false);
      await expectNoChange("crm_contacts", busy, "is_active", true);
      await expectNoChange("crm_contacts", recent, "is_active", true);
      const runs = must(await admin.from("crm_workflow_runs").select("status").eq("workflow_id", workflow.id), "runs");
      assert(runs.length === 1 && runs[0].status === "succeeded", "Retention removed the record that stops a run-once workflow repeating.");
      const old = async (company) => must(await admin.from("crm_recycle_bin").select("id").eq("company_id", company).lt("deleted_at", "2021-01-01"), "bin").length;
      assert(await old(ent.a) === 0 && await old(ent.b) === 1, "Retention missed a row or touched a tenant that did not enable it.");
      assert(must(await admin.from("crm_leads").select("id").eq("company_id", ent.a), "leads").length === leadsBefore, "Retention removed leads.");
      const policy = must(await ent.admin.client.from("crm_retention_policies").select("last_affected,last_run_at").eq("company_id", ent.a).eq("module_key", "contacts").single(), "policy");
      assert(policy.last_affected === 1 && policy.last_run_at, "The retention result was not recorded.");
      assert(runSql("select private.crm_wake_webhook_worker()") === "f", "The worker was called without being configured.");
      assert(runSql("select count(*) from cron.job where jobname in ('crm-webhook-worker','crm-retention')") === "2", "The background jobs are not scheduled.");
    });

    await test("reminders reach only the assignee, once per due time, and never for old or finished work", async () => {
      // The job takes its turn every minute here too, so counts are checked per record, not per run.
      const run = () => runSql("select private.crm_send_due_reminders()");
      const soon = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();
      const tag = randomUUID().slice(0, 8);
      const notices = async (title) => must(await admin.from("crm_in_app_notifications").select("recipient_user_id,body,route,category").eq("title", title), "notices");
      const lead = await createLead(ent.a, ent.staff.id);
      const activity = async (subject, values) => must(await add(ent.staff, "crm_activities", { company_id: ent.a, lead_id: lead, assigned_user_id: ent.staff.id, activity_type: "Call", subject: `${subject} ${tag}`, remind_before_minutes: 15, ...values }, "id"), subject).id;

      const due = await activity("Due", { due_at: soon(10) });
      await activity("Later", { due_at: soon(60) });
      await activity("Silent", { due_at: soon(10), remind_before_minutes: null });
      await activity("Finished", { due_at: soon(10), completed_at: new Date().toISOString() });
      await activity("Old", { due_at: soon(-180) });
      denied(await add(ent.staff, "crm_activities", { company_id: ent.a, lead_id: lead, assigned_user_id: ent.staff.id, activity_type: "Call", subject: "Odd", remind_before_minutes: 7 }, "id"), "An unsupported reminder time");
      denied(await ent.staff2.client.from("crm_activities").update({ remind_before_minutes: 0 }).eq("id", due).select("id").single(), "Changing someone else's reminder");
      denied(await ent.staff.client.rpc("crm_send_due_reminders"), "Running the reminder job from a browser");

      run(); run();
      const sent = await notices(`Due ${tag}`);
      assert(sent.length === 1 && sent[0].recipient_user_id === ent.staff.id && sent[0].category === "reminder", "The assignee was not reminded exactly once.");
      assert(/^Call · due in (9|10) minutes$/.test(sent[0].body) && sent[0].route === `/app/crm/leads/${lead}`, `Unexpected reminder: ${JSON.stringify(sent[0])}`);
      for (const subject of ["Later", "Silent", "Finished", "Old"]) assert((await notices(`${subject} ${tag}`)).length === 0, `${subject} activity sent a reminder.`);
      const seen = must(await ent.staff2.client.from("crm_in_app_notifications").select("id").eq("title", `Due ${tag}`), "peek");
      assert(seen.length === 0, "A colleague can read the reminder.");

      must(await ent.staff.client.from("crm_activities").update({ due_at: soon(5) }).eq("id", due).select("id"), "reschedule");
      run(); run();
      assert((await notices(`Due ${tag}`)).length === 2, "A rescheduled activity did not remind again exactly once.");

      // Lead follow-ups remind at their own time, except leads that are closed.
      must(await admin.from("crm_leads").update({ business_name: `Open ${tag}`, follow_up_at: soon(-1) }).eq("id", lead).select("id"), "follow-up");
      const closed = await createLead(ent.a, ent.staff.id, { business_name: `Closed ${tag}`, status: "Unqualified", follow_up_at: soon(-1) });
      run(); run();
      const followUp = await notices(`Follow up with Open ${tag}`);
      assert(closed && followUp.length === 1 && followUp[0].body === "Lead · due now", "The lead follow-up was not reminded once.");
      assert((await notices(`Follow up with Closed ${tag}`)).length === 0, "A closed lead sent a reminder.");

      // Someone who has left the company is not told about its work.
      const leaver = await activity("Leaver", { due_at: soon(3) });
      runSql(`delete from private.crm_sent_reminders where record_id = '${leaver}'; delete from public.crm_in_app_notifications where title = 'Leaver ${tag}'; update public.company_members set status = 'Disabled' where company_id = '${ent.a}' and user_id = '${ent.staff.id}'; select private.crm_send_due_reminders()`);
      const afterLeaving = await notices(`Leaver ${tag}`);
      runSql(`update public.company_members set status = 'Active' where company_id = '${ent.a}' and user_id = '${ent.staff.id}'`);
      assert(afterLeaving.length === 0, "A disabled member was reminded.");
      assert(runSql("select count(*) from cron.job where jobname = 'crm-reminders'") === "1", "The reminder job is not scheduled.");
    });
  } else {
    console.log("SKIP background job tests (set CRM_TEST_DB_URL to the local database)");
  }

  if (process.env.CRM_TEST_STORAGE === "yes") {
    await test("attachment files are private to people who can see the linked record", async () => {
      const lead = must(await add(ent.staff, "crm_leads", { company_id: ent.a, full_name: "File lead", assigned_user_id: ent.staff.id }, "id"), "lead");
      const path = `${ent.a}/${randomUUID()}-contract.txt`;
      const bucket = (user) => user.client.storage.from("crm-attachments");
      must(await bucket(ent.staff).upload(path, new Blob(["secret"]), { contentType: "text/plain" }), "upload");
      must(await add(ent.staff, "crm_attachments", { company_id: ent.a, lead_id: lead.id, file_name: "contract.txt", storage_path: path, mime_type: "text/plain", size_bytes: 6, uploaded_by: ent.staff.id }, "id"), "attachment row");
      for (const user of [ent.staff, ent.admin]) must(await bucket(user).download(path), "permitted download");
      for (const user of [ent.staff2, ent.adminB, ent.outsider]) {
        denied(await bucket(user).download(path), "An unauthorized download");
        const listing = await bucket(user).list(ent.a);
        assert(listing.error || listing.data.length === 0, "File names leaked through a listing.");
      }
      denied(await bucket(ent.adminB).upload(`${ent.a}/${randomUUID()}.txt`, new Blob(["x"])), "Uploading into another tenant's folder");
      const removal = await bucket(ent.staff).remove([path]);
      assert(!removal.error && removal.data.length === 1, "The uploader could not remove the file.");
    });
  } else {
    console.log("SKIP attachment storage test (set CRM_TEST_STORAGE=yes with a running storage service)");
  }
  console.log(`CRM database authorization tests passed: ${passed}`);
} catch (err) {
  testRunError = err;
} finally {
  try {
    await cleanup();
  } catch (cleanupErr) {
    if (testRunError) {
      console.error("Cleanup error after test failure:", cleanupErr);
    } else {
      throw cleanupErr;
    }
  }
}

if (testRunError) {
  throw testRunError;
}
