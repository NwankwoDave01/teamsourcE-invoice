import { Building2, Home, Loader2, LogOut, ShieldCheck, Tag } from "lucide-react";
import { Outlet, useLocation } from "react-router-dom";
import { CrmAvatar } from "@/components/crm/CrmLook";
import { NavLink } from "@/components/NavLink";
import { OwnerPhoneStep, OwnerSignIn, SignInCard, SuperAdminTag } from "@/components/owner/OwnerSignIn";
import { BrandLogo } from "@/components/shared/BrandLogo";
import { Button } from "@/components/ui/button";
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarProvider, useSidebar } from "@/components/ui/sidebar";
import { useAuth } from "@/contexts/AuthContext";
import { useOwnerMe } from "@/hooks/useOwner";
import { cn } from "@/lib/utils";

const PAGES = [
  { title: "Home", url: "/", icon: Home, tone: "text-blue-600" },
  { title: "Companies", url: "/companies", icon: Building2, tone: "text-violet-600" },
  { title: "Prices", url: "/prices", icon: Tag, tone: "text-orange-600" },
  { title: "Super admins", url: "/super-admins", icon: ShieldCheck, tone: "text-emerald-600" },
] as const;

function OwnerMenu({ name }: { name: string }) {
  const { signOut } = useAuth();
  const { setOpenMobile } = useSidebar();
  const { pathname } = useLocation();
  return (
    <Sidebar variant="floating" collapsible="offcanvas" className="p-3 pr-0">
      <SidebarHeader className="items-start gap-2 rounded-t-2xl bg-sidebar px-5 pb-3 pt-5"><BrandLogo className="h-7 w-auto" /><SuperAdminTag /></SidebarHeader>
      <SidebarContent className="bg-sidebar px-3 py-2">
        <nav aria-label="Super admin"><SidebarMenu className="gap-1">{PAGES.map((page) => {
          const active = page.url === "/" ? pathname === "/" : pathname.startsWith(page.url);
          return (
            <SidebarMenuItem key={page.url}>
              <SidebarMenuButton asChild isActive={active} size="lg" className="h-10">
                <NavLink to={page.url} end={page.url === "/"} onClick={() => setOpenMobile(false)} className="flex items-center gap-3 rounded-lg px-3 font-medium text-sidebar-foreground hover:bg-sidebar-accent data-[active=true]:bg-sidebar-primary data-[active=true]:text-sidebar-primary-foreground">
                  <page.icon aria-hidden className={cn("h-[1.125rem] w-[1.125rem] shrink-0", !active && page.tone)} /><span>{page.title}</span>
                </NavLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}</SidebarMenu></nav>
      </SidebarContent>
      <SidebarFooter className="rounded-b-2xl bg-sidebar px-4 pb-4">
        <div className="flex items-center gap-3 border-t border-sidebar-border pt-4">
          <CrmAvatar name={name} />
          <div className="min-w-0 flex-1 text-sm"><p className="truncate font-semibold">{name}</p><p className="text-muted-foreground">Super admin</p></div>
          <Button variant="ghost" size="icon" aria-label="Sign out" title="Sign out" className="h-9 w-9 text-muted-foreground" onClick={() => void signOut().catch(() => undefined)}><LogOut className="h-4 w-4" /></Button>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}

const Waiting = () => <div role="status" aria-label="Loading" className="app-shell flex min-h-svh items-center justify-center bg-background"><Loader2 aria-hidden className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

/** Nothing opens until the person is signed in with their phone code and is on the super admin list. */
export function OwnerGate() {
  const { user, mfa, mfaRequired, loading, authError, refreshSession, signOut } = useAuth();
  const me = useOwnerMe(Boolean(user) && !mfaRequired && !loading);
  const leave = <Button variant="outline" className="w-full" onClick={() => void signOut().catch(() => undefined)}>Use another email</Button>;

  if (loading) return <Waiting />;
  if (authError) return <SignInCard title="We couldn’t check your sign-in" note="Check your connection and try again."><div className="mt-6"><Button className="w-full" onClick={() => void refreshSession(true).catch(() => undefined)}>Try again</Button></div></SignInCard>;
  if (!user) return <OwnerSignIn />;
  if (mfaRequired) return <OwnerPhoneStep />;
  if (me.isError && !me.data) return <SignInCard title="This page didn’t open" note="Try again. If it keeps happening, the dashboard may not be switched on yet."><div className="mt-6 space-y-3"><Button className="w-full" disabled={me.isFetching} onClick={() => void me.refetch()}>Try again</Button>{leave}</div></SignInCard>;
  if (!me.data) return <Waiting />;
  if (me.data.owner === false) return <SignInCard title="This email can’t open this page" note={<>You signed in as <b className="break-all font-semibold text-foreground">{user.email}</b>. Only the people who run TS-360 can come in here.</>}><div className="mt-6">{leave}</div></SignInCard>;
  if (me.data.needs_code === true || !mfa?.aal2) return <OwnerPhoneStep />;
  return (
    <SidebarProvider>
      <div className="app-shell flex min-h-svh w-full bg-background">
        <OwnerMenu name={me.data.name} />
        <main className="min-w-0 flex-1 overflow-x-clip"><Outlet context={me.data} /></main>
      </div>
    </SidebarProvider>
  );
}
