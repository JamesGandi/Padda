import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "NexusERP | Business operating platform",
  description: "A modular platform for finance, inventory, sales and operations.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}