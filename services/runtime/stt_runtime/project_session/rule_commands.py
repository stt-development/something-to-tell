"""Revision-checked binding operations shared by project history and the authoring API."""

from dataclasses import replace
from uuid import uuid4

from ..schemas.narrative_rules import RULE_KEY, ConditionRule, ConsequenceRule, read_rule

from ..schemas.check_binding import CheckBinding, validate_check
from ..schemas.rule_bindings import BINDINGS_KEY, RuleBinding, RuleBindings
from .errors import ProjectSessionError


def _detach(document, binding: RuleBinding) -> RuleBinding:
    """Copy the authoritative revision, never caller-supplied content or node metadata."""
    node = next((node for node in document.nodes if node.id == binding.definition_id), None)
    if node is None:
        raise ProjectSessionError("rule_binding_missing")
    rule = read_rule(node.project_id, node.type, node.metadata)
    if isinstance(rule, ConditionRule):
        local = rule.model_copy(update={"clause_ids": [uuid4().hex for _ in rule.clause_ids]})
    elif isinstance(rule, ConsequenceRule):
        local = rule.model_copy(deep=True)
        for step in local.steps:
            step["id"] = uuid4().hex
    else:
        raise ProjectSessionError("rule_binding_missing")
    return RuleBinding(id=uuid4().hex, flow_id=binding.flow_id, owner=binding.owner,
                       kind=binding.kind, local_rule=local)


def edit_rule_binding(registry, session_id: str, *, project_id: str, revision: int,
                      binding: RuleBinding, unlink: bool = False, detach: bool = False,
                      replacement: ConditionRule | ConsequenceRule | None = None) -> RuleBindings:
    """One revision-checked change; replacement is restricted to detached uses."""
    if sum((unlink, detach, replacement is not None)) > 1:
        raise ValueError("Choose one rule operation")
    if replacement is not None and binding.local_rule is None:
        raise ValueError("Detach before editing locally")
    action = "detach" if detach else "unlink" if unlink else "editLocal" if replacement else "bind"
    with registry.authoring_unit_of_work(
        session_id, command_kind="edit_local_rule" if replacement else f"{action}_rule",
        label_key=f"history.command.{action}Rule",
        expected_history_revision=revision,
    ) as uow:
        document = registry._load_document(registry._require_session(session_id))
        if document.manifest.project_id != project_id:
            raise ProjectSessionError("rule_project_mismatch")
        current = RuleBindings.read(document.project_metadata)
        uses = list(current.bindings)
        if unlink or detach or replacement is not None:
            if binding not in uses:
                raise ProjectSessionError("rule_binding_missing")
            uses.remove(binding)
            if detach:
                uses.append(_detach(document, binding))
            elif replacement is not None:
                uses.append(RuleBinding.model_validate({**binding.model_dump(), "local_rule": replacement}))
        else:
            uses.append(binding)
        result = RuleBindings(version=1, checks=current.checks, bindings=sorted(uses, key=lambda use: use.id))
        return _store_bindings(document, result, uow, project_id)


def _store_bindings(document, result, uow, project_id):
    """Both authoring paths replace only their own rows within the reserved envelope."""
    document.validate_rule_bindings(result)
    project = uow.projects.get(project_id)
    metadata = dict(project.metadata)
    if result.bindings or result.checks:
        metadata[BINDINGS_KEY] = result.model_dump(mode="json", exclude_none=True)
    else:
        metadata.pop(BINDINGS_KEY, None)
    uow.projects.update(replace(project, metadata=metadata))
    uow.commit()
    return result


def edit_check(registry, session_id, *, project_id, revision, binding: CheckBinding, remove: bool):
    """Replace one scoped check in a single undo step, preserving both narrative slots."""
    with registry.authoring_unit_of_work(
        session_id, command_kind="unlink_rule" if remove else "bind_rule",
        label_key="history.command.unlinkRule" if remove else "history.command.bindRule",
        expected_history_revision=revision,
    ) as uow:
        document = registry._load_document(registry._require_session(session_id))
        if document.manifest.project_id != project_id:
            raise ProjectSessionError("rule_project_mismatch")
        result = RuleBindings.read(document.project_metadata)
        if remove and binding not in result.checks:
            raise ProjectSessionError("rule_binding_missing")
        result.checks = [row for row in result.checks if row.slot != binding.slot]
        if not remove:
            validate_check(document, binding)
            result.checks.append(binding)
            result.checks.sort(key=lambda row: row.slot)
        return _store_bindings(document, result, uow, project_id)


def edit_shared_rule(registry, session_id, *, project_id, revision, binding, replacement):
    """Update only the definition; keep the calling editor's unsaved draft intact."""
    with registry.authoring_unit_of_work(session_id, command_kind="update_node",
            label_key="history.command.updateNode", expected_history_revision=revision) as uow:
        project = uow.projects.get(project_id)
        if not project or not binding.definition_id or binding not in RuleBindings.read(project.metadata).bindings:
            raise ProjectSessionError("rule_binding_missing")
        node = uow.nodes.get(binding.definition_id)
        if not node or node.project_id != project_id:
            raise ProjectSessionError("rule_project_mismatch")
        metadata = {**node.metadata, RULE_KEY: replacement.model_dump(mode="json")}
        read_rule(project_id, node.type, metadata)
        uow.nodes.update(replace(node, metadata=metadata))
        uow.commit()
        return RuleBindings.read(project.metadata)
