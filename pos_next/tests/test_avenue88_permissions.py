import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from pos_next import avenue88_permissions


class TestPermissionPreservation(unittest.TestCase):
    def test_restores_standard_rows_with_identity_removed(self):
        permission = Mock(role="System Manager")
        permission.as_dict.return_value = {
            "doctype": "DocPerm", "name": "old-id", "role": "System Manager", "read": 1
        }
        inserted = []

        def get_doc(value, *args):
            if value == "DocType":
                return SimpleNamespace(permissions=[permission])
            inserted.append(value)
            return Mock()

        with patch.object(avenue88_permissions, "frappe") as frappe:
            frappe.get_all.return_value = [SimpleNamespace(role="POSNext Cashier")]
            frappe.get_doc.side_effect = get_doc
            avenue88_permissions.preserve_standard_permissions()
        self.assertTrue(inserted)
        self.assertTrue(all(row["doctype"] == "Custom DocPerm" and "name" not in row for row in inserted))

    def test_existing_site_policy_and_repeated_runs_are_unchanged(self):
        for existing_role in ("Custom Site Role", "System Manager"):
            with self.subTest(role=existing_role), patch.object(avenue88_permissions, "frappe") as frappe:
                frappe.get_all.return_value = [SimpleNamespace(role=existing_role)]
                avenue88_permissions.preserve_standard_permissions()
                frappe.get_doc.assert_not_called()

    def test_no_override_needs_no_repair(self):
        with patch.object(avenue88_permissions, "frappe") as frappe:
            frappe.get_all.return_value = []
            avenue88_permissions.preserve_standard_permissions()
            frappe.get_doc.assert_not_called()
