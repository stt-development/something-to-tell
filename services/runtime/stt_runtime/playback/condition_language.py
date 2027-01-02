"""Single parser authority for the documented Playback condition language."""

from lark import Lark, Tree

# Both Playback evaluation and executable export consume this grammar. Callers
# receive a syntax tree, never executable Python or target-language source.
_CONDITION_GRAMMAR = r"""
?start: expression
?expression: or_expression
?or_expression: or_expression OR and_expression -> boolean_or
              | and_expression
?and_expression: and_expression AND not_expression -> boolean_and
               | not_expression
?not_expression: NOT not_expression -> boolean_not
               | comparison
?comparison: atom NOT IN atom -> not_in
           | atom IN atom -> in_operator
           | atom OPERATOR atom -> comparison
           | atom
?atom: literal
     | path
     | function_call
     | "(" expression ")" -> grouped
function_call: NAME "(" [expression ("," expression)*] ")"
path: NAME ("." PATH_SEGMENT)+
?literal: TRUE -> true_literal
        | FALSE -> false_literal
        | NULL -> null_literal
        | ESCAPED_STRING -> string_literal
        | SIGNED_NUMBER -> number_literal

OR.3: "or"
AND.3: "and"
NOT.3: "not"
IN.3: "in"
TRUE.3: "true"
FALSE.3: "false"
NULL.3: "null"
OPERATOR: "===" | "==" | "!=" | "<=" | ">=" | "=>" | "=<" | "<>" | "<" | ">" | /[=~^%+*\/&|]+/ | /[A-Za-z_]+/
NAME: /[A-Za-z_][A-Za-z0-9_-]*/
PATH_SEGMENT: /[A-Za-z0-9_][A-Za-z0-9_-]*/

%import common.ESCAPED_STRING
%import common.SIGNED_NUMBER
%import common.WS
%ignore WS
"""

_PARSER = Lark(
    _CONDITION_GRAMMAR,
    parser="lalr",
    lexer="contextual",
    propagate_positions=True,
)


def parse_playback_condition(expression: str) -> Tree:
    """Parse one authored expression through the Playback-owned grammar."""

    return _PARSER.parse(expression.strip())


def is_supported_playback_state_path(path: str) -> bool:
    """Recognize the exact state path shapes shared by evaluation and export."""

    parts = path.split(".")
    if parts[0] in {"flags", "inventory", "visited"}:
        return len(parts) == 2
    if parts[0] == "items":
        return len(parts) == 4 and parts[2] == "holder" and parts[3] in {
            "kind",
            "node_id",
            "equipped_by",
        }
    if parts[0] == "quests":
        return len(parts) == 3 and parts[2] == "status"
    if parts[0] == "dialogue":
        return len(parts) == 3 and parts[2] == "choices"
    return False


def validate_rule_expression(expression: str) -> int:
    """Validate static syntax only, without guessing values for unvisited paths."""
    return len(rule_clauses(expression))


def rule_clauses(expression: str) -> list[str]:
    """Collect leaf text in authored order, including leaves under negation."""
    import json
    from lark.exceptions import UnexpectedInput

    try:
        tree = parse_playback_condition(expression)
    except UnexpectedInput as exc:
        raise ValueError("Malformed condition") from exc
    pending = [(tree, 1, True)]
    count = 0
    leaves = []
    source = expression.strip()
    while pending:
        node, depth, is_clause = pending.pop()
        count += 1
        if depth > 24 or count > 256:
            raise ValueError("Expression exceeds preview limits")
        if node.data == "function_call":
            raise ValueError("Unsupported condition function")
        if node.data == "path" and not is_supported_playback_state_path(".".join(map(str, node.children))):
            raise ValueError("Unknown condition path")
        if node.data == "comparison" and str(node.children[1]) not in {"==", "!=", "<", "<=", ">", ">="}:
            raise ValueError("Unsupported condition operator")
        if node.data == "string_literal":
            json.loads(str(node.children[0]))
        # Parentheses and boolean operators are not independent diagnostics.
        group = node.data in {"grouped", "boolean_and", "boolean_or", "boolean_not"}
        if is_clause and not group:
            leaves.append(source[node.meta.start_pos:node.meta.end_pos])
        pending.extend((child, depth + 1, is_clause and group)
                       for child in reversed(node.children) if isinstance(child, Tree))
    return leaves
