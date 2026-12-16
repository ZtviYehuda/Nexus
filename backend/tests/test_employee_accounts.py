"""Commanders and administrators receive a login account, and only from someone entitled to give it."""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from app.core.authorization.exceptions import AccessDeniedError
from app.core.authorization.org_hierarchy import command_unit
from app.modules.workforce import accounts
from app.modules.workforce.schemas import EmployeeCreateRequest, EmployeeUpdateRequest
from app.modules.workforce.services import WorkforceService

TEAM, OTHER_TEAM, SECTION, DEPARTMENT = (
    f"00000000-0000-0000-0000-{n:012d}" for n in (3006, 3007, 302, 3))
ACCOUNT = {"user_id": "11111111-1111-1111-1111-111111111111", "username": "dana.levi2", "temporary_password": "Abc123xyz789"}  # gitleaks:allow (fake test password)


def scope_of(level, unit_id=None):
    scope = {"level": level, "is_admin": level == "global"}
    return {**scope, f"commands_{level}_id": unit_id}


@pytest.mark.parametrize("scope,unit,position,roles,allowed", [
    (scope_of("global"), DEPARTMENT, "מפקד", ["ADMIN"], True),
    (scope_of("division"), DEPARTMENT, "מפקד", ["COMMANDER"], True),
    (scope_of("division"), DEPARTMENT, "מפקד", ["ADMIN"], False),
    (scope_of("division"), DEPARTMENT, "מפקד", ["DIVISION_COMMANDER", "COMMANDER"], False),
    (scope_of("department", 3), TEAM, "מפקד", ["COMMANDER"], True),
    (scope_of("department", 2), TEAM, "מפקד", ["COMMANDER"], False),
    (scope_of("section", 302), TEAM, "מפקד", ["COMMANDER"], True),
    (scope_of("section", 302), DEPARTMENT, "מפקד", ["COMMANDER"], False),
    (scope_of("team", 3006), TEAM, "מפקד", ["COMMANDER"], True),
    (scope_of("team", 3006), OTHER_TEAM, "מפקד", ["COMMANDER"], False),
    (scope_of("team", 3006), SECTION, "מפקד", ["COMMANDER"], False),
    # The title alone would give command of the whole department
    (scope_of("team", 3006), TEAM, "ראש מחלקה", ["COMMANDER"], False),
    (scope_of("none"), TEAM, "מפקד", ["COMMANDER"], False),
])
def test_who_may_grant_access(monkeypatch, scope, unit, position, roles, allowed):
    monkeypatch.setattr(accounts, "get_user_effective_scope", lambda _: scope)
    if allowed:
        accounts.check_can_grant("operator", roles, unit, position)
    else:
        with pytest.raises(AccessDeniedError):
            accounts.check_can_grant("operator", roles, unit, position)


def test_commanded_unit():
    team = {"department_id": 3, "section_id": 302, "team_id": 3006}
    assert command_unit(team, "מפקד") == ("team", 3006)
    assert command_unit(team, "ראש מדור") == ("section", 302)
    assert command_unit({"department_id": 3}, "מפקד") == ("department", 3)
    assert command_unit({}, None) == (None, None)


def test_taken_username_gets_a_number():
    cur = MagicMock()
    cur.fetchall.return_value = [("dana.levi",), ("dana.levi2",)]
    assert accounts._free_username(cur, "Dana.Levi") == "dana.levi3"
    cur.fetchall.return_value = []
    assert accounts._free_username(cur, "admin") == "admin2"


@pytest.fixture
def service(monkeypatch):
    employees = MagicMock()
    employees.create.side_effect = lambda emp, **_: emp
    employees.update.side_effect = lambda _id, emp, **_: emp
    module = "app.modules.workforce.services."
    with patch(module + "can_manage_unit", return_value=True), \
         patch(module + "check_can_grant") as check, \
         patch(module + "create_account", side_effect=lambda **_: dict(ACCOUNT)) as create, \
         patch(module + "delete_account") as delete, \
         patch(module + "resolve_access_scope", return_value=SimpleNamespace(scope_type="ORGANIZATION_UNIT")), \
         patch(module + "get_db_connection", MagicMock()), \
         patch("app.modules.security.repositories.get_db_connection", MagicMock()):
        yield SimpleNamespace(run=WorkforceService(employees, MagicMock(), MagicMock()), employees=employees,
                              check=check, create=create, delete=delete)


def new_employee(**extra):
    return EmployeeCreateRequest(first_name="דנה", last_name="לוי", username="dana.levi", team_id=3006, **extra)


def test_commander_gets_an_account(service):
    employee = service.run.create_employee(new_employee(is_commander=True), "t", "operator")
    assert employee.user_id == ACCOUNT["user_id"]
    assert employee.employee_number == "dana.levi2"
    assert employee.position == "מפקד"
    assert employee.new_account["temporary_password"] == ACCOUNT["temporary_password"]
    assert service.create.call_args.kwargs["roles"] == ["COMMANDER"]


def test_regular_employee_gets_no_account(service):
    employee = service.run.create_employee(new_employee(is_commander=None), "t", "operator")
    assert employee.user_id is None and employee.new_account is None
    service.create.assert_not_called()


@pytest.mark.parametrize("flag,role", [("is_admin", "ADMIN"), ("is_division_commander", "DIVISION_COMMANDER")])
def test_other_roles(service, flag, role):
    service.run.create_employee(new_employee(is_commander=True, **{flag: True}), "t", "operator")
    assert service.create.call_args.kwargs["roles"][0] == role


def test_refused_before_anything_is_saved(service):
    service.check.side_effect = AccessDeniedError("no")
    with pytest.raises(AccessDeniedError):
        service.run.create_employee(new_employee(is_commander=True), "t", "operator")
    service.create.assert_not_called()
    service.employees.create.assert_not_called()


def test_account_is_removed_when_the_employee_is_not_saved(service):
    service.employees.create.side_effect = RuntimeError("database")
    with pytest.raises(RuntimeError):
        service.run.create_employee(new_employee(is_commander=True), "t", "operator")
    service.delete.assert_called_once_with(ACCOUNT["user_id"])


def existing(service, user_id=None):
    from app.modules.workforce.models import Employee
    service.employees.get_by_id.return_value = Employee(
        id="e", tenant_id="t", org_unit_id=TEAM, employee_number="7001", first_name="דנה", last_name="לוי",
        birthdate="1990-01-01", rank="שוטר", position="שוטר", service_type="קבע", user_id=user_id)


def test_promotion_creates_an_account_once(service, monkeypatch):
    existing(service)
    monkeypatch.setattr(service.run, "_linked_user_id", lambda emp: emp.user_id)
    employee = service.run.update_employee("e", EmployeeUpdateRequest(is_commander=True), "t", "operator")
    assert employee.user_id == ACCOUNT["user_id"] and employee.new_account
    existing(service, user_id=ACCOUNT["user_id"])
    service.create.reset_mock()
    service.run.update_employee("e", EmployeeUpdateRequest(is_commander=True), "t", "operator")
    service.create.assert_not_called()


def test_commander_cannot_widen_access_by_editing(service):
    existing(service, user_id=ACCOUNT["user_id"])
    service.check.side_effect = AccessDeniedError("no")
    service.run.update_employee("e", EmployeeUpdateRequest(city="חיפה"), "t", "operator")
    for change in ({"department_id": 3}, {"position": "ראש מחלקה"}):
        with pytest.raises(AccessDeniedError):
            service.run.update_employee("e", EmployeeUpdateRequest(**change), "t", "operator")
