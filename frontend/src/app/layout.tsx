import type { Metadata, Viewport } from "next";
import { Geist, Inter, Space_Grotesk } from "next/font/google";
import { connection } from "next/server";
import "./globals.css";

const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#190830",
};

export const metadata: Metadata = {
  title: "VMart — AVMLabs",
  description:
    "One-stop marketplace for diagnostic labs: order materials and outsourced tests with GST billing, credit management, and report tracking.",
  icons: {
    icon: [{ url: "/favicon.png", sizes: "64x64", type: "image/png" }],
    shortcut: "/favicon.png",
    apple: "/apple-icon.png",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // FC-05: render per request so Next.js can add the CSP nonce from src/proxy.ts to its scripts.
  await connection();
  return (
    <html
      lang="en"
      className={`${geist.variable} ${spaceGrotesk.variable} ${inter.variable}`}
      suppressHydrationWarning
    >
      <body className="min-h-screen antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
