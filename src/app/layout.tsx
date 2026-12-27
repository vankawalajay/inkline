import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { publicSupabaseConfig } from "@/lib/supabase/config";
import "./globals.css";

export const metadata: Metadata = {
  title: "Inkline",
  description: "Personal finance dashboard: spending, splits, family support, and savings goals in one place.",
};

// Runs before first paint so an explicit theme choice (from the sidebar
// toggle) applies immediately, instead of flashing the OS-preferred theme
// first and then swapping once React hydrates. Also mirrors the sidebar's
// collapsed state onto <html> the same way — the sidebar is `fixed` (see
// sidebar.tsx) so the main content column needs a matching margin-left
// applied via this attribute (globals.css), and that has to be known
// before first paint too, or content flashes at the wrong offset for a
// frame while React hydrates and reads localStorage itself.
// Sidebar: your saved choice wins; with none saved, tablets (768–1279px)
// start collapsed so the content gets the width. Sidebar mirrors this rule.
const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('inkline:theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}var c=localStorage.getItem('inkline:sidebar-collapsed');if(c!=='1'&&c!=='0'){var w=window.innerWidth;c=w>=768&&w<1280?'1':'0';}document.documentElement.setAttribute('data-sidebar-collapsed',c);}catch(e){}})();`;

// The browser's Supabase settings, written into each page as it's served (see
// lib/supabase/config.ts). "<" is escaped so no value can close the script tag.
function configScript(): string {
  return `window.__INKLINE__=${JSON.stringify(publicSupabaseConfig()).replace(/</g, "\\u003c")};`;
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Never prebuild a page: its settings are only known when it's requested.
  await connection();
  return (
    <html lang="en" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: configScript() }} />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-paper text-ink">{children}</body>
    </html>
  );
}
