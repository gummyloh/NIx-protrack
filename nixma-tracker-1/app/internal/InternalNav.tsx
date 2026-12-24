"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { UserRole, ROLE_LABELS, roleToPerms } from "@/lib/internalAuth";
import { useProjectId, withProject } from "@/lib/useProjectId";
import {
  IconFolder,
  IconGauge,
  IconGrid,
  IconImage,
  IconNotes,
  IconColumns,
  IconTable,
  IconBarChart,
  IconLayers,
  IconTrendUp,
  IconUsers,
  IconLogOut,
} from "./icons";

// Temporary inline icon for Procurement until icons.tsx is updated
function IconShoppingCart({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 3h1.386c.51 0 .955.343 1.087.836l.383 1.437M7.5 14.25a3 3 0 0 0-3 3h15.75m-12.75-3h11.218c1.121-2.3 2.1-4.684 2.924-7.138a60.114 60.114 0 0 0-16.536-1.84M7.5 14.25 5.106 5.273M6 20.25a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Zm12.75 0a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" />
    </svg>
  );
}

function IconBell({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0" />
    </svg>
  );
}


// Clipboard check icon for FAT/Acceptance
function IconClipboardCheck({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M11.35 3.836c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m8.9-4.414c.376.023.75.05 1.124.08 1.131.094 1.976 1.057 1.976 2.192V16.5A2.25 2.25 0 0 1 18 18.75h-2.25m-7.5-10.5H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V18.75m-7.5-10.5h6.375c.621 0 1.125.504 1.125 1.125v9.375m-8.25-3 1.5 1.5 3-3.75" />
    </svg>
  );
}

// Clipboard list icon for the BOM
function IconListBullet({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM3.75 12h.007v.008H3.75V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm-.375 5.25h.007v.008H3.75v-.008Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" />
    </svg>
  );
}

interface ProjectRow {
  name: string;
  customer: string;
  project_code: string | null;
}

interface NavLink {
  label: string;
  path: string;
  icon: (p: { className?: string }) => JSX.Element;
}

interface NavGroup {
  label: string | null;
  links: NavLink[];
}

/**
 * Left nav rail shown on every internal page (collapses to a horizontal
 * icon strip below md). Dark sidebar surface -- separate token set from
 * the light main-content area, not a dark-mode variant of it (see
 * globals.css: --sidebar-* tokens vs --paper/--surface/--ink).
 *
 * The Projects list (/internal/projects) is where you pick which project to
 * work in, so it has no "current project" yet -- the nav shows the generic
 * title there and skips the project-scoped groups, since those don't make
 * sense until a project has been chosen.
 */
export default function InternalNav({
  role = "member",
  userEmail,
}: {
  role?: UserRole;
  userEmail?: string | null;
}) {
  const { isAdmin, canViewFinance, canViewProcurement } = roleToPerms(role);
  const router = useRouter();
  const pathname = usePathname();
  const projectId = useProjectId();
  const [project, setProject] = useState<ProjectRow | null>(null);
  const [showMore, setShowMore] = useState(false);
  const mobileNav = useRef<HTMLElement>(null);

  const isProjectsList = pathname === "/internal/projects";

  useEffect(() => {
    if (isProjectsList) {
      setProject(null);
      return;
    }
    (async () => {
      const { data } = await supabase
        .from("projects")
        .select("name, customer, project_code")
        .eq("id", projectId)
        .single();
      setProject((data as ProjectRow) || null);
    })();
  }, [projectId, isProjectsList]);

  // On a phone the menu scrolls sideways: bring the current page's tab into view.
  useEffect(() => {
    const nav = mobileNav.current, tab = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (nav && tab) nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
  }, [pathname, isProjectsList]);

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  const groups: NavGroup[] = isProjectsList
    ? [{ label: null, links: [{ label: "Projects", path: "/internal/projects", icon: IconFolder }] }]
    : [
        {
          label: null,
          links: [
            { label: "My Work", path: "/internal/my-work", icon: IconClipboardCheck },
            { label: "Open List", path: "/internal/open-list", icon: IconListBullet },
            { label: "Parts", path: "/internal/parts", icon: IconShoppingCart },
            { label: "Schedule", path: "/internal/gantt", icon: IconBarChart },
            { label: "Customer", path: "/internal/customer", icon: IconUsers },
            { label: "All projects", path: "/internal/projects", icon: IconFolder },
          ],
        },
        {
          label: "Overview",
          links: [
            { label: "Dashboard", path: "/internal", icon: IconGauge },
            ...(isAdmin ? [{ label: "Portfolio", path: "/internal/portfolio", icon: IconGrid }] : []),
          ],
        },
        {
          label: "Field",
          links: [
            { label: "Photos", path: "/internal/photos", icon: IconImage },
            { label: "Meeting Notes", path: "/internal/meetings", icon: IconNotes },
          ],
        },
        {
          label: "Schedule",
          links: [
            { label: "Board", path: "/internal/board", icon: IconColumns },
            { label: "Task Table", path: "/internal/tasks", icon: IconTable },
            { label: "Module Rollup", path: "/internal/modules", icon: IconLayers },
            { label: "BOM List", path: "/internal/bom", icon: IconListBullet },
            { label: "Progress", path: "/internal/progress", icon: IconTrendUp },
          ],
        },
        ...(canViewProcurement || canViewFinance ? [{
          label: "Finance",
          links: [
            ...(canViewProcurement ? [{ label: "Procurement", path: "/internal/procurement", icon: IconShoppingCart }] : []),
            ...(canViewFinance    ? [{ label: "Margin",      path: "/internal/margin",      icon: IconTrendUp }]      : []),
          ],
        }] : []),
        {
          label: "Acceptance",
          links: [
            { label: "FAT / Sign-off", path: "/internal/fat", icon: IconClipboardCheck },
          ],
        },
        {
          label: "Operations",
          links: [
            { label: "Helium Test", path: "/internal/helium",  icon: IconLayers },
            { label: "Alerts",     path: "/internal/alerts",  icon: IconBell },
          ],
        },
        ...(isAdmin
          ? [{ label: "Admin", links: [{ label: "Team", path: "/internal/team", icon: IconUsers }] }]
          : []),
      ];

  // Five pages carry the daily work; every other page sits behind "More".
  const onOtherPage = !groups[0].links.some((l) => l.path === pathname);
  const expanded = showMore || onOtherPage;
  const canExpand = groups.length > 1 && !onOtherPage;
  const shownGroups = expanded ? groups : groups.slice(0, 1);
  const userInitial = (userEmail || "?").trim().charAt(0).toUpperCase();

  return (
    <>
      {/* Desktop rail */}
      <aside className="hidden md:flex md:flex-col md:fixed md:inset-y-0 md:left-0 md:w-60 md:z-40 bg-[var(--sidebar-bg)]">
        <div className="px-4 pt-5 pb-4 flex items-center gap-2.5">
          <span
            className="h-7 w-7 rounded-lg shrink-0 flex items-center justify-center text-white text-sm font-bold"
            style={{ background: "var(--brand-gradient)" }}
          >
            N
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-[var(--sidebar-ink)] truncate">
              Nixtecs
            </p>
            <p className="text-[11px] text-[var(--sidebar-muted)] truncate">Project Tracker</p>
          </div>
        </div>

        {!isProjectsList && project && (
          <div className="mx-3 mb-3 px-3 py-2.5 rounded-lg bg-[var(--sidebar-active)]">
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
              <p className="text-sm font-medium text-white truncate">{project.name}</p>
            </div>
            <p className="text-[11px] text-white/70 truncate mt-0.5 ml-3">
              {project.project_code}
              {project.customer ? ` · ${project.customer}` : ""}
            </p>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-5">
          {shownGroups.map((group, i) => (
            <div key={i}>
              {group.label && (
                <p className="px-2.5 mb-1.5 text-[10px] font-mono uppercase tracking-wide text-[var(--sidebar-muted)]">
                  {group.label}
                </p>
              )}
              <div className="space-y-0.5">
                {group.links.map((l) => {
                  const href = withProject(l.path, projectId);
                  const active = pathname === l.path;
                  const LinkIcon = l.icon;
                  return (
                    <Link
                      key={l.label}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                        active
                          ? "bg-[var(--sidebar-active)] text-white font-medium"
                          : "text-[var(--sidebar-muted)] hover:bg-white/5 hover:text-[var(--sidebar-ink)]"
                      }`}
                    >
                      <LinkIcon className={`h-4 w-4 shrink-0 ${active ? "text-white" : "text-[var(--sidebar-muted)]"}`} />
                      <span className="truncate">{l.label}</span>
                      {active && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-white/70 shrink-0" />}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
          {canExpand && (
            <button onClick={() => setShowMore((v) => !v)} aria-expanded={expanded}
              className="px-2.5 py-1.5 text-sm text-[var(--sidebar-ink)] underline underline-offset-4">
              {expanded ? "Less" : "More"}
            </button>
          )}
        </nav>

        <div className="px-3 py-3 border-t border-[var(--sidebar-line)] space-y-2">
          {userEmail && (
            <div className="flex items-center gap-2.5 px-2.5 py-1">
              <span
                className="h-6 w-6 rounded-full shrink-0 flex items-center justify-center text-white text-xs font-semibold"
                style={{ background: "var(--brand-gradient)" }}
              >
                {userInitial}
              </span>
              <div className="min-w-0">
                <p className="text-xs text-[var(--sidebar-ink)] truncate">{userEmail}</p>
                <p className="text-[10px] text-[var(--sidebar-muted)]">{ROLE_LABELS[role]}</p>
              </div>
            </div>
          )}
          <button
            onClick={signOut}
            className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-sm text-[var(--sidebar-muted)] hover:bg-white/5 hover:text-[var(--sidebar-ink)] transition-colors"
          >
            <IconLogOut className="h-4 w-4 shrink-0" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile top bar: brand + horizontally scrollable icon strip */}
      <header className="md:hidden sticky top-0 z-40 bg-[var(--sidebar-bg)]">
        <div className="px-4 pt-3 pb-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="h-6 w-6 rounded-md shrink-0 flex items-center justify-center text-white text-xs font-bold"
              style={{ background: "var(--brand-gradient)" }}
            >
              N
            </span>
            <p className="text-sm font-semibold leading-tight text-[var(--sidebar-ink)] truncate">
              {isProjectsList ? "Project Tracker" : project?.name ?? "Project Tracker"}
            </p>
          </div>
          <button
            onClick={signOut}
            className="shrink-0 flex items-center gap-1.5 text-xs text-[var(--sidebar-muted)] hover:text-[var(--sidebar-ink)]"
          >
            <IconLogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
        <nav ref={mobileNav} className="relative flex items-center gap-1 overflow-x-auto px-3 pb-2.5">
          {shownGroups.flatMap((g) => g.links).map((l) => {
            const href = withProject(l.path, projectId);
            const active = pathname === l.path;
            const LinkIcon = l.icon;
            return (
              <Link
                key={l.label}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap transition-colors ${
                  active
                    ? "bg-[var(--sidebar-active)] text-white font-medium"
                    : "text-[var(--sidebar-muted)] hover:bg-white/5"
                }`}
              >
                <LinkIcon className="h-3.5 w-3.5 shrink-0" />
                {l.label}
              </Link>
            );
          })}
          {canExpand && (
            <button onClick={() => setShowMore((v) => !v)} aria-expanded={expanded}
              className="shrink-0 px-2.5 py-1.5 text-xs text-[var(--sidebar-ink)] underline underline-offset-4">
              {expanded ? "Less" : "More"}
            </button>
          )}
        </nav>
      </header>
    </>
  );
}
