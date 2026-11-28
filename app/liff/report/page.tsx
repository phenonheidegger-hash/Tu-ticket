import { ReportForm } from './ReportForm.js';

export const dynamic = 'force-dynamic';

// Opened from the rich menu "แจ้งปัญหาห้อง" (https://liff.line.me/<LIFF ID>).
export default function LiffReportPage() {
  return <ReportForm liffId={process.env.NEXT_PUBLIC_LIFF_ID ?? ''} />;
}
