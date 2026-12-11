"""LLM tool planner for the LIVE case agent.

The model sees only hypothesis titles + belief levels and tool descriptions — never account IDs, amounts or transactions — and returns
which tool to run next and why. The choice is validated against the offered tool list; the browser falls back to its rule planner.
"""
from __future__ import annotations

import json
import re

from pydantic import BaseModel, Field

SYSTEM = """You plan the next step of a financial-crime case investigation for a human analyst.
You choose ONE tool to run next from the list, or "stop" if no remaining tool could change the open questions.
Hypothesis belief runs from -1 (not supported) through 0 (open) to +1 (supported). Prefer tools that bear on the hypotheses closest to 0.
Tools marked decision-support do not change beliefs; run them once the hypotheses are mostly settled, before stopping.
Reply with JSON only: {"tool": "<tool id or stop>", "why": "<one sentence, max 30 words, no account numbers, no amounts>"}.
Never recommend action against a person or account; you only choose what to examine next."""


class HypIn(BaseModel):
    id: str = Field(max_length=20)
    title: str = Field(max_length=60)
    belief: float = Field(ge=-1, le=1)


class ToolIn(BaseModel):
    id: str = Field(max_length=30, pattern=r"^[a-z_]+$")
    title: str = Field(max_length=60)
    does: str = Field(max_length=200)
    decision_support: bool = False


class PlanBody(BaseModel):
    hypotheses: list[HypIn] = Field(max_length=5)
    tools: list[ToolIn] = Field(max_length=10)
    done: list[str] = Field(default_factory=list, max_length=10)


def build(body: PlanBody) -> str:
    hy = "\n".join(f"- {h.title}: belief {h.belief:+.2f}" for h in body.hypotheses)
    tl = "\n".join(f"- {t.id}: {t.title} — {t.does}{' (decision-support)' if t.decision_support else ''}" for t in body.tools)
    return f"Hypotheses:\n{hy}\n\nAlready run: {', '.join(body.done) or 'nothing'}\n\nTools still available:\n{tl}\n\nWhich tool next?"


ACCT = re.compile(r"\b(?:ACC|TXN|CMP)[-\w]*\d|\d{4,}|₹")


def parser(allowed: set[str]):
    def parse(text: str) -> dict:
        m = re.search(r"\{.*\}", text, re.S)
        if not m:
            raise ValueError("no JSON object")
        d = json.loads(m.group(0))
        tool, why = str(d.get("tool", "")).strip(), " ".join(str(d.get("why", "")).split())
        if tool not in allowed | {"stop"}:
            raise ValueError(f"tool {tool!r} not offered")
        if not why or len(why) > 300 or ACCT.search(why):
            raise ValueError("why missing, too long or mentions identifiers/amounts")
        return {"tool": None if tool == "stop" else tool, "why": why}
    return parse
