"""Parse a bounded editor expression into the existing rules AST, never Python code."""

import ast
import re
from dataclasses import dataclass

from ..schemas.game_system import Attribute, MAX_DEPTH

# Replace bracketed field tokens before parsing. A doubled closing bracket is literal.
_TOKEN = re.compile(r"\[(?:[^\]]|\]\])+\]|[a-zA-Z_]\w*|[0-9]+|[ \t()+*/,\-]")
_BINARY = {ast.Add: "add", ast.Sub: "subtract", ast.Mult: "multiply", ast.Div: "divide"}
_FUNCTIONS = {"floor": 1, "ceil": 1, "min": 2, "max": 2}
Path = tuple[str, ...]


@dataclass(frozen=True)
class Span:
    start: int
    end: int


class InvalidExpression(ValueError):
    def __init__(self, span: Span, code: str = "gameSystem.syntax"):
        self.span = span
        self.code = code
        super().__init__(code)


class Expression:
    """Source ranges use Unicode characters, not UTF-8 bytes or UTF-16 units."""

    def __init__(self, text: str, attributes: list[Attribute]):
        fields = {a.abbreviation.strip().casefold(): a.id for a in attributes}
        if len(fields) != len(attributes):
            raise InvalidExpression(Span(0, len(text)), "gameSystem.abbreviation")
        self.spans: dict[Path, Span] = {}
        self.refs: dict[int, str] = {}
        pos = 0
        tokens = []
        # The parser sees ASCII only. Preserve every column for diagnostic ranges.
        while pos < len(text):
            match = _TOKEN.match(text, pos)
            if not match:
                raise InvalidExpression(Span(pos, pos + 1))
            token = match.group()
            span = Span(pos, match.end())
            if token.startswith("["):
                key = token[1:-1].replace("]]", "]").strip().casefold()
                if key not in fields:
                    raise InvalidExpression(span, "gameSystem.reference")
                self.refs[pos] = fields[key]
                token = "v" + "_" * (len(token) - 1)
            elif token[0].isalpha() or token.startswith("_"):
                if token not in _FUNCTIONS:
                    raise InvalidExpression(span)
            elif token.isdigit() and len(token) > 10:
                raise InvalidExpression(span, "gameSystem.overflow")
            tokens.append(token)
            pos = match.end()
        try:
            # Outer parentheses tolerate leading spaces; compensate in all spans.
            root = ast.parse("(" + "".join(tokens) + ")", mode="eval").body
        except (SyntaxError, RecursionError) as error:
            index = min(len(text), max(0, (getattr(error, "offset", None) or 2) - 2))
            raise InvalidExpression(Span(index, min(len(text), index + 1))) from error
        self.formula = self._convert(root, ())

    def _convert(self, node: ast.expr, path: Path) -> dict:
        span = Span(node.col_offset - 1, (node.end_col_offset or 1) - 1)
        if len(path) >= MAX_DEPTH or len(self.spans) >= 256:
            raise InvalidExpression(span, "gameSystem.limit")
        self.spans[path] = span
        if isinstance(node, ast.Name) and span.start in self.refs:
            return dict(kind="field", field_id=self.refs[span.start])
        if isinstance(node, ast.Constant) and type(node.value) is int:
            if node.value >= 2**31:
                raise InvalidExpression(span, "gameSystem.overflow")
            return dict(kind="constant", value=node.value)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            if isinstance(node.operand, ast.Constant) and node.operand.value == 2**31:
                return dict(kind="constant", value=-(2**31))
            return dict(kind="unary", op="negate", operand=self._convert(node.operand, (*path, "operand")))
        if isinstance(node, ast.BinOp) and type(node.op) in _BINARY:
            op = _BINARY[type(node.op)]
            left, right = node.left, node.right
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            op = node.func.id
            if op not in _FUNCTIONS or node.keywords or len(node.args) != _FUNCTIONS[op]:
                raise InvalidExpression(span)
            if len(node.args) == 1:
                return dict(kind="unary", op=op, operand=self._convert(node.args[0], (*path, "operand")))
            left, right = node.args
        else:
            raise InvalidExpression(span)
        return dict(kind="binary", op=op, left=self._convert(left, (*path, "left")),
                    right=self._convert(right, (*path, "right")))
