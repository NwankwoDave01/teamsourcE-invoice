import { randomUUID } from "node:crypto";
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
      created_by: adminA.id,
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
    assert(webLead.data.assigned_user_id === staffA.id, "Assignment rule did not evaluate condition to skip Referral rule and match Website rule.");

    // Simulate failed assignment rule (deactivate staffA2 membership after rule creation) -> lead creation MUST still succeed
    await admin.from("company_members").update({ status: "Inactive" }).eq("company_id", companyA).eq("user_id", staffA2.id);
    const refLead = await adminA.client.from("crm_leads").insert({
      company_id: companyA,
      full_name: "Referral Lead With Failing Assignment",
      source: "Referral",
      status: "New",
      assigned_user_id: null,
      created_by: adminA.id,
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
      created_by: adminA.id,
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
      created_by: adminA.id,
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
    if (pipeA.data?.id) {
      const stageA = await admin.from("crm_pipeline_stages").select("id").eq("pipeline_id", pipeA.data.id).limit(1).single();
      const dealIns = await adminA.client.from("crm_deals").insert({
        company_id: companyA,
        pipeline_id: pipeA.data.id,
        stage_id: stageA.data.id,
        account_id: custAId,
        title: "Deal With Failing Action",
        amount: 50000,
        currency: "NGN",
        owner_id: staffA.id,
        created_by: adminA.id,
      }).select("id,stage_id").single();
      assert(!dealIns.error && dealIns.data, "Deal creation rolled back when workflow action failed.");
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
      await admin.from("mfa_rollout_config").update({ phase: "all" }).eq("singleton", true);
      const aal1Blocked = await staffA.client.from("crm_notes").select("id").eq("company_id", companyA);
      assert(aal1Blocked.data?.length === 0 || Boolean(aal1Blocked.error), "AAL1 session was not gated by tsflow_mfa_aal2_gate when MFA rollout phase=all.");
    } finally {
      await admin.from("mfa_rollout_config").update({ phase: "off" }).eq("singleton", true);
    }
  });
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
