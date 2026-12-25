import { AppShell } from "@/components/app-shell";
import { WorkspaceClient } from "@/components/workspace-client";
export default async function SectionPage({params}:{params:Promise<{section:string}>}){const {section}=await params;return <AppShell><WorkspaceClient section={section}/></AppShell>}
