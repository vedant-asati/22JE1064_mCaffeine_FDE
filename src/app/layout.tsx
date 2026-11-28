import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PEP Brands | Purchase Order Portal",
  description: "Internal Purchase Order ingestion, validation, and approval workflow for PEP Brands (mCaffeine & HYPHEN).",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
