"""Keep ERPNext role permissions when importing additive POSNext role fixtures."""

import json
from pathlib import Path

import frappe


POS_ROLES = {"POSNext Cashier", "Nexus POS Manager"}


def preserve_standard_permissions():
    """Restore standard rows only where POSNext fixtures are the sole override.

    Frappe switches entirely to Custom DocPerm once one row exists. Importing
    just cashier rows would therefore remove existing manager/accounting access.
    An existing site-specific permission policy is deliberately left intact.
    No user or role assignments are changed.
    """
    fixtures = json.loads(
        (Path(__file__).parent / "fixtures" / "custom_docperm.json").read_text(encoding="utf-8")
    )
    for doctype in sorted({row["parent"] for row in fixtures}):
        current = frappe.get_all("Custom DocPerm", filters={"parent": doctype}, fields=["role"])
        if not current or any(row.role not in POS_ROLES for row in current):
            continue
        standard = frappe.get_doc("DocType", doctype).permissions
        for permission in standard:
            if permission.role in POS_ROLES:
                continue
            values = permission.as_dict()
            for key in ("name", "creation", "modified", "owner", "modified_by"):
                values.pop(key, None)
            values.update(doctype="Custom DocPerm", parent=doctype)
            frappe.get_doc(values).insert(ignore_permissions=True)
        frappe.clear_cache(doctype=doctype)
