from app.tools.backend_client import BackendClient


class WorkflowCancelled(Exception):
    pass


async def ensure_workflow_active(client: BackendClient, run_id: str):
    run = await client.get_run(run_id)
    if run.get("status") == "CANCELLED":
        raise WorkflowCancelled("Workflow was cancelled by an authorized user")
