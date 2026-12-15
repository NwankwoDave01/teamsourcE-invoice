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
  const remove = async (label, query) => {
    const { error } = await query;
    if (error) failures.push(`${label} (${error.code ?? "unknown error"})`);
  };

  for (const companyId of fixtures.companies) {
    await remove("CRM activities", admin.from("crm_activities").delete().eq("company_id", companyId));
    // Clear the lead-to-contact references before deleting contacts and leads.
    await remove("reset converted CRM lead contact links", admin.from("crm_leads").update({
      status: "Qualified",
      converted_customer_id: null,
      converted_contact_id: null,
      converted_at: null,
    }).eq("company_id", companyId).eq("status", "Converted"));
    await remove("CRM contacts", admin.from("crm_contacts").delete().eq("company_id", companyId));
    await remove("CRM leads", admin.from("crm_leads").delete().eq("company_id", companyId));
    await remove("customers", admin.from("customers").delete().eq("company_id", companyId));
    await remove("company audit rows", admin.from("audit_logs").delete().eq("company_id", companyId));
    await remove("company memberships", admin.from("company_members").delete().eq("company_id", companyId));
    await remove("company roles", admin.from("user_roles").delete().eq("company_id", companyId));
    // New companies receive an accounting setup through a database trigger. Those
    // rows deliberately use RESTRICT foreign keys, so remove only this test
    // company's seeded accounting setup in dependency order before deleting it.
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
    if (error) failures.push(`auth user (${error.status ?? "unknown error"})`);
  }

  if (failures.length) {
    throw new Error(`Local CRM fixture cleanup failed at: ${[...new Set(failures)].join(", ")}.`);
  }
}

try {
  const companyA = await createCompany("A");
  const companyB = await createCompany("B");
  const adminA = await createUser("admin-a");
  const financeA = await createUser("finance-a");
  const staffA = await createUser("staff-a");
  const staffA2 = await createUser("staff-a2");
  const staffB = await createUser("staff-b");
  const superA = await createUser("super-a");
  const inactiveA = await createUser("inactive-a");

  await addMembership(companyA, [adminA, financeA, staffA, staffA2], {
    [adminA.id]: ["company_admin"],
    [financeA.id]: ["finance_officer"],
    [staffA.id]: ["staff_user"],
    [staffA2.id]: ["staff_user"],
  });
  await addMembership(companyB, [staffB], { [staffB.id]: ["staff_user"] });
  await addMembership(companyA, [inactiveA], { [inactiveA.id]: ["staff_user"] });
  await admin.from("company_members").update({ status: "Disabled" })
    .eq("company_id", companyA).eq("user_id", inactiveA.id);
  const superRole = await admin.from("user_roles").insert({
    company_id: null,
    user_id: superA.id,
    role: "super_admin",
  });
  assert(!superRole.error, "Could not create isolated super-admin fixture.");

  const ownedLead = await createLead(companyA, staffA.id);
  const colleagueLead = await createLead(companyA, staffA2.id);
  const foreignLead = await createLead(companyB, staffB.id);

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

  console.log(`CRM database authorization tests passed: ${passed}`);
} finally {
  await cleanup();
}
