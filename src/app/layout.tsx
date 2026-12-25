import type { Metadata } from "next"; import "./globals.css";
import { SessionProvider } from "@/components/session-provider";
import { ToastProvider } from "@/components/toast";
export const metadata: Metadata = { title: "SynapseOS | Firm Workspace", description: "AI-powered software firm management workspace" };
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body><SessionProvider><ToastProvider>{children}</ToastProvider></SessionProvider></body></html>}
