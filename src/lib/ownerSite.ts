/** The super admin dashboard has its own address, such as admin.example.com. The server decides who gets in; this only picks which app to open. */
export const isOwnerSite = (hostname = window.location.hostname) => hostname.toLowerCase().startsWith("admin.");
