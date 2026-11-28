import type { ReactNode } from 'react';

export const metadata = {
  title: 'ระบบแจ้งปัญหาห้องเรียน',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th">
      <body>{children}</body>
    </html>
  );
}
