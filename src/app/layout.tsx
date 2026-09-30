import type { Metadata } from "next";
import Link from "next/link";
import { logoutAction } from "./actions";
import { getDeps } from "@/lib/deps";
import { pendingCount } from "@/lib/requests";
import { currentUser } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "בקש״צ", template: "%s · בקש״צ" },
  description: "ניהול בקשות בקש״צ",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const pending = user?.role === "admin" ? pendingCount(getDeps()) : 0;
  return (
    <html lang="he" dir="rtl">
      <body>
        <a href="#main" className="skip">דילוג לתוכן</a>
        <header className="top">
          <div className="top-inner">
            <Link href="/" className="brand">בקש״צ</Link>
            {user && (
              <nav aria-label="ניווט ראשי" className="nav">
                {user.role === "admin" ? (
                  <>
                    <Link href="/admin">ניהול בקשות{pending > 0 && <span className="count" aria-label={`${pending} ממתינות`}>{pending}</span>}</Link>
                    <Link href="/admin/settings">הגדרות יומן</Link>
                  </>
                ) : (
                  <>
                    <Link href="/new">בקשה חדשה</Link>
                    <Link href="/my">הבקשות שלי</Link>
                  </>
                )}
                <form action={logoutAction}><button className="linklike" type="submit">התנתקות</button></form>
              </nav>
            )}
          </div>
        </header>
        <main id="main" className="wrap">{children}</main>
      </body>
    </html>
  );
}
