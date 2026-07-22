import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Tuff Luck Card Game',
  description: 'A multi-player card game of bluffing and strategy',
};

export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="m-0 p-0">{children}</body>
    </html>
  );
}
