import type { ReactNode } from 'react';
import { Anuphan } from 'next/font/google';
import { redirect } from 'next/navigation.js';
import { navFor, ROLE_LABEL } from '../../src/admin/pageAccess.js';
import { getPageUser } from '../../src/http/pageUser.js';
import './admin.css';

// Anuphan is the brand's Thai typeface; next/font serves it from this app (no
// request from the browser to Google). The brand's English face (Gravity) is not
// available as a web font here, so Anuphan covers Latin text too.
const anuphan = Anuphan({ subsets: ['thai', 'latin'], weight: ['400', '500'], display: 'swap' });

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await getPageUser();
  if (!user) redirect('/auth/line/login');
  return (
    <div className={`shell ${anuphan.className}`}>
      <header className="topbar">
        <span className="title">ระบบแจ้งปัญหาห้องเรียน · คณะนิติศาสตร์ มหาวิทยาลัยธรรมศาสตร์</span>
        <span className="who">
          {user.name} ({ROLE_LABEL[user.role]})
          <form method="post" action="/auth/logout">
            <button type="submit">ออกจากระบบ</button>
          </form>
        </span>
      </header>
      <nav className="side" aria-label="เมนูหลัก">
        {navFor(user.role).map((n) => (
          <a key={n.href} href={n.href}>
            {n.label}
          </a>
        ))}
      </nav>
      <main>{children}</main>
    </div>
  );
}
