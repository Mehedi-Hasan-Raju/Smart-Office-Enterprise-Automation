import re
from typing import Any

from app.tools.backend_client import BackendFailure


def _normalized_text(value: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9+#.]+", " ", value.casefold())).strip()


def recommend_assignments(
    tasks: list[dict[str, Any]],
    candidates: list[dict[str, Any]],
    project_tech_stack: list[str],
    excluded_candidates: dict[str, set[str]] | None = None,
) -> tuple[list[dict[str, Any]], list[str]]:
    eligible: list[dict[str, Any]] = []
    for candidate in candidates:
        user_id = candidate.get("userId")
        name = candidate.get("name")
        skills = candidate.get("skills")
        active_task_count = candidate.get("activeTaskCount")
        if (
            not isinstance(user_id, str)
            or not isinstance(name, str)
            or not isinstance(skills, list)
            or any(not isinstance(skill, str) for skill in skills)
            or not isinstance(active_task_count, int)
            or isinstance(active_task_count, bool)
            or active_task_count < 0
        ):
            raise BackendFailure(502, "Backend returned an invalid assignment candidate")
        eligible.append({
            "userId": user_id,
            "name": name,
            "skills": skills,
            "activeTaskCount": active_task_count,
        })

    projected_load = {candidate["userId"]: candidate["activeTaskCount"] for candidate in eligible}
    recommendations: list[dict[str, Any]] = []
    unassigned_task_ids: list[str] = []
    excluded_by_task = excluded_candidates or {}
    stack = " ".join(skill for skill in project_tech_stack if isinstance(skill, str))
    for task in tasks:
        task_id = task.get("id")
        if (
            task.get("status") != "TODO"
            or task.get("assigneeId") is not None
            or not isinstance(task_id, str)
        ):
            continue
        text = _normalized_text(
            " ".join(str(value) for value in (task.get("title"), task.get("description"), stack) if value)
        )
        excluded = excluded_by_task.get(task_id, set())
        ranked: list[tuple[int, int, str, dict[str, Any], list[str]]] = []
        for candidate in eligible:
            if candidate["userId"] in excluded:
                continue
            matched = [
                skill for skill in candidate["skills"]
                if (normalized_skill := _normalized_text(skill))
                and f" {normalized_skill} " in f" {text} "
            ]
            ranked.append((
                -len(matched),
                projected_load[candidate["userId"]],
                candidate["userId"],
                candidate,
                matched,
            ))
        if not ranked:
            unassigned_task_ids.append(task_id)
            continue
        _, workload, _, selected, matched_skills = min(ranked, key=lambda row: row[:3])
        recommendations.append({
            "taskId": task_id,
            "taskTitle": str(task.get("title", "")),
            "assigneeId": selected["userId"],
            "assigneeName": selected["name"],
            "matchedSkills": matched_skills,
            "workloadAtSuggestion": workload,
            "selectionReason": (
                "Matched project/task skills; lowest current workload among top matches."
                if matched_skills
                else "No recorded skill matched; selected the lowest current active-task load."
            ),
        })
        projected_load[selected["userId"]] += 1
    return recommendations, unassigned_task_ids
