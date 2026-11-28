import type { ReactNode } from 'react';
import { Anuphan } from 'next/font/google';
import './liff.css';

const anuphan = Anuphan({ subsets: ['thai', 'latin'], weight: ['400', '500'], display: 'swap' });

export const metadata = { title: 'แจ้งปัญหาห้องเรียน' };
export const viewport = { width: 'device-width', initialScale: 1 };

export default function LiffLayout({ children }: { children: ReactNode }) {
  return <div className={`liff ${anuphan.className}`}>{children}</div>;
}
