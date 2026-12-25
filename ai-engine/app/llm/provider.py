import json
import re
from typing import Any, TypeVar
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, ValidationError

from app.settings import settings

T = TypeVar("T", bound=BaseModel)


class ProviderNotConfigured(Exception):
    pass


class ProviderFailure(Exception):
    pass


class InvalidAgentOutput(Exception):
    pass


def _response_format(response_model: type[BaseModel], schema: dict) -> dict:
    parsed_url = urlparse(settings.openai_base_url)
    if parsed_url.hostname in {"localhost", "127.0.0.1", "::1"} and parsed_url.port == 11434:
        return {
            "type": "json_schema",
            "json_schema": {
                "name": response_model.__name__.lower(),
                "schema": schema,
            },
        }
    return {"type": "json_object"}


def _parse_structured_response(response_model: type[T], content: str) -> T:
    content = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
    decoder = json.JSONDecoder()
    validation_error: ValidationError | None = None

    for index, character in enumerate(content):
        if character != "{":
            continue
        try:
            candidate, _ = decoder.raw_decode(content[index:])
        except json.JSONDecodeError:
            continue
        try:
            return response_model.model_validate(candidate)
        except ValidationError as error:
            validation_error = error

    if validation_error is not None:
        raise validation_error
    raise ValueError("The AI provider did not return a JSON object")


class OpenAICompatibleProvider:
    async def complete_structured(
        self,
        response_model: type[T],
        system_prompt: str,
        user_content: str,
        response_schema: dict[str, Any] | None = None,
    ) -> T:
        if not settings.openai_api_key:
            raise ProviderNotConfigured("Configure OPENAI_API_KEY to enable AI-generated responses")

        schema = response_schema if response_schema is not None else response_model.model_json_schema()
        validation_feedback = ""
        for attempt in range(2):
            messages = [
                {
                    "role": "system",
                    "content": (
                        f"{system_prompt}\nOutput only one JSON object that is an instance of the schema below. "
                        "The schema describes the required output; never return or copy the schema itself. "
                        "Include every required field. Required text fields must not be empty. "
                        "When facts are unavailable, clearly state that instead of inventing details.\n"
                        f"{json.dumps(schema, ensure_ascii=True)}"
                    ),
                },
                {"role": "user", "content": user_content},
            ]
            if validation_feedback:
                messages.append({
                    "role": "user",
                    "content": f"Your previous output failed validation: {validation_feedback}. Return corrected JSON only.",
                })
            try:
                async with httpx.AsyncClient(timeout=settings.request_timeout_seconds) as client:
                    response = await client.post(
                        f"{settings.openai_base_url}/chat/completions",
                        headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                        json={
                            "model": settings.openai_model,
                            "messages": messages,
                            "response_format": _response_format(response_model, schema),
                            "temperature": 0.2,
                        },
                    )
                    response.raise_for_status()
                    result = response.json()
            except httpx.TimeoutException as error:
                raise ProviderFailure("The AI provider request timed out") from error
            except httpx.HTTPStatusError as error:
                raise ProviderFailure(f"The AI provider returned HTTP {error.response.status_code}: {error.response.text[:300]}") from error
            except httpx.HTTPError as error:
                raise ProviderFailure("The AI provider is unavailable") from error
            except (ValueError, KeyError, TypeError) as error:
                raise ProviderFailure("The AI provider returned an invalid response envelope") from error

            try:
                content = result["choices"][0]["message"]["content"]
                if not isinstance(content, str):
                    raise ValueError("Provider content is not text")
                return _parse_structured_response(response_model, content)
            except (ValidationError, ValueError, KeyError, IndexError, TypeError) as error:
                validation_feedback = str(error)[:1000]
                if attempt == 1:
                    raise InvalidAgentOutput("The AI provider could not produce a valid structured response") from error

        raise InvalidAgentOutput("The AI provider could not produce a valid structured response")


provider = OpenAICompatibleProvider()
