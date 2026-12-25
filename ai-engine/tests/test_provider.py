
import unittest

from pydantic import ValidationError

from app.llm.provider import _parse_structured_response
from app.schemas import AssistantAnswer


class StructuredResponseParsingTests(unittest.TestCase):
    def test_parses_json_after_deepseek_thinking_and_markdown(self):
        response = (
            "<think>Need explain the lack of supplied evidence.</think>\n"
            "```json\n"
            '{"answer":"No authorized evidence was supplied.","evidence":[],"recommendations":[],"limitations":[]}'
            "\n```"
        )

        parsed = _parse_structured_response(AssistantAnswer, response)

        self.assertEqual(parsed.answer, "No authorized evidence was supplied.")

    def test_skips_schema_json_and_parses_following_response_object(self):
        response = (
            '{"properties":{"answer":{"type":"string"}}}\n'
            '{"answer":"No authorized evidence was supplied.","evidence":[],"recommendations":[],"limitations":[]}'
        )

        parsed = _parse_structured_response(AssistantAnswer, response)

        self.assertEqual(parsed.answer, "No authorized evidence was supplied.")

    def test_rejects_empty_required_answer(self):
        with self.assertRaises(ValidationError):
            _parse_structured_response(
                AssistantAnswer,
                '{"answer":"","evidence":[],"recommendations":[],"limitations":[]}',
            )


if __name__ == "__main__":
    unittest.main()
