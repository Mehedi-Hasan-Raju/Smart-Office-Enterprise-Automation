import type { Metadata } from "next"; import "./globals.css";
import { SessionProvider } from "@/components/session-provider";
export const metadata: Metadata = { title: "SynapseOS | Firm Workspace", description: "AI-powered software firm management workspace" };
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body suppressHydrationWarning><SessionProvider>{children}</SessionProvider></body></html>}
