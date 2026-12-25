"use client";

import { ActivityClient, AiClient } from "./activity-client";
import { ApprovalsClient } from "./approvals-client";
import { DocumentsClient } from "./documents-client";
import { FinanceClient } from "./finance-client";
import { PeopleClient } from "./people-client";
import { ProjectsClient } from "./projects-client";
import { QualityClient } from "./quality-client";
import { SettingsClient } from "./settings-client";
import { TasksClient } from "./tasks-client";
import { WorkflowsClient } from "./workflows-client";
import { ModulePage } from "./workspace-kit";

export function WorkspaceClient({ section }: { section: string }) {
  switch (section) {
    case "projects": return <ProjectsClient />;
    case "tasks": return <TasksClient />;
    case "team":
    case "people": return <PeopleClient />;
    case "approvals": return <ApprovalsClient />;
    case "quality": return <QualityClient />;
    case "finance": return <FinanceClient />;
    case "workflows": return <WorkflowsClient />;
    case "documents": return <DocumentsClient />;
    case "activity": return <ActivityClient />;
    case "settings": return <SettingsClient />;
    case "ai": return <AiClient />;
    default: return <ModulePage title="Workspace area not found" description={`No workspace module is configured for “${section}”.`} />;
  }
}
