"""Regression checks for the real closing aggregation, without a database."""
import ast
from pathlib import Path
from types import SimpleNamespace
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "pos_next/pos_next/doctype/pos_closing_shift/pos_closing_shift.py"
class Row(dict):
    __getattr__ = dict.get
    __setattr__ = dict.__setitem__
names = {"get_base_value", "_aggregate_payment", "_aggregate_tax", "_process_invoice"}
tree = ast.parse(SOURCE.read_text())
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in names]
assert len(nodes) == len(names)
env = {"frappe": SimpleNamespace(_dict=Row), "flt": lambda v: float(v or 0)}
exec(compile(ast.Module(body=nodes, type_ignores=[]), str(SOURCE), "exec"), env)
process = env["_process_invoice"]

def invoice(total, payments=(), change=0, taxes=(), net=None):
    return Row(name="INV", posting_date="2026-12-30", posting_time="17:40:00",
               customer="Customer", currency="EGP", conversion_rate=1,
               grand_total=total, net_total=total if net is None else net,
               total_qty=-1 if total < 0 else 1, is_return=int(total < 0),
               paid_amount=sum(p[1] for p in payments), change_amount=change,
               payments=[Row(mode_of_payment=m, amount=a) for m,a in payments],
               taxes=list(taxes))
def run(invoices):
    summary = dict.fromkeys(["grand_total","net_total","total_quantity","returns_total",
        "returns_count","sales_total","sales_count","collected_total","outstanding_total"],0)
    payments=[Row(mode_of_payment="Cash",opening_amount=1000,expected_amount=1000),
              Row(mode_of_payment="Credit Card",opening_amount=0,expected_amount=0)]
    taxes=[]
    rows=[process(i,"sales_invoice","EGP","Cash",payments,taxes,summary) for i in invoices]
    return summary, payments, taxes, rows

class ClosingRefundTotals(unittest.TestCase):
    def test_credit_return_reverses_sales_and_credit_without_cash(self):
        s,p,_,rows=run([invoice(-2495)])
        self.assertEqual((s["grand_total"],s["collected_total"],s["outstanding_total"]),(-2495,0,-2495))
        self.assertEqual((s["returns_total"],s["returns_count"]),(2495,1))
        self.assertEqual(p[0].expected_amount,1000)
        self.assertEqual(rows[0]["grand_total"],-2495)
        self.assertEqual(rows[0]["posting_time"],"17:40:00")
    def test_credit_sale_and_return_cancel_both_accrual_and_cash(self):
        s,p,_,_=run([invoice(2495),invoice(-2495)])
        self.assertEqual((s["grand_total"],s["collected_total"],s["outstanding_total"]),(0,0,0))
        self.assertEqual(p[0].expected_amount,1000)
    def test_partial_sale_return_only_refunds_its_actual_downpayment(self):
        s,p,_,_=run([invoice(2206,[("Cash",100)]),invoice(-2206,[("Cash",-100)])])
        self.assertEqual((s["grand_total"],s["collected_total"],s["outstanding_total"]),(0,0,0))
        self.assertEqual(p[0].expected_amount,1000)
    def test_cash_change_is_netted_once(self):
        s,p,_,_=run([invoice(906.75,[("Cash",1000)],change=93.25),invoice(-906.75,[("Cash",-906.75)])])
        self.assertEqual((s["grand_total"],s["collected_total"],s["outstanding_total"]),(0,0,0))
        self.assertEqual(p[0].expected_amount,1000)
    def test_credit_return_reverses_full_tax(self):
        tax=Row(account_head="VAT",rate=14,tax_amount=-140)
        s,_,taxes,_=run([invoice(-1140,taxes=[tax],net=-1000)])
        self.assertEqual((s["grand_total"],s["net_total"]),(-1140,-1000))
        self.assertEqual(taxes[0].amount,-140)
    def test_actual_demo_mix_includes_all_seven_returns(self):
        card=lambda a: [("Credit Card",a)]
        cash=lambda a: [("Cash",a)]
        split=lambda sign: [("Cash",sign*1000),("Credit Card",sign*1495)]
        docs=[invoice(2495,card(2495)),invoice(2495,split(1)),invoice(2495),
              invoice(-2495,card(-2495)),invoice(2495,cash(2495)),
              invoice(2495,card(2495)),invoice(2495,split(1)),invoice(2495),
              invoice(-2495),invoice(-2495,split(-1)),invoice(906.75,cash(1000),change=93.25),
              invoice(-906.75,cash(-906.75)),invoice(-2495,cash(-2495)),
              invoice(-2495,card(-2495)),invoice(-2495)]
        s,p,_,_=run(docs)
        self.assertEqual((s["sales_count"],s["returns_count"]),(8,7))
        self.assertEqual((s["sales_total"],s["returns_total"]),(18371.75,15876.75))
        self.assertEqual((s["grand_total"],s["collected_total"],s["outstanding_total"]),(2495,2495,0))
        self.assertEqual({x.mode_of_payment:x.expected_amount for x in p},{"Cash":2000,"Credit Card":1495})

class RemainingReceivableDisplay(unittest.TestCase):
    def test_settled_credit_uses_native_zero_without_changing_shift_credit(self):
        sale=invoice(2495)
        sale.outstanding_amount=0
        s,p,_,rows=run([sale])
        self.assertEqual(rows[0]["remaining_outstanding_amount"],0)
        self.assertEqual(rows[0]["outstanding_amount"],2495)
        self.assertEqual(s["outstanding_total"],2495)
        self.assertEqual(p[0].expected_amount,1000)
    def test_partial_return_or_later_payment_shows_only_remaining_balance(self):
        sale=invoice(2495)
        sale.outstanding_amount=500
        _,_,_,rows=run([sale])
        self.assertEqual(rows[0]["remaining_outstanding_amount"],500)
    def test_credit_note_negative_balance_is_not_customer_unpaid(self):
        ret=invoice(-2495)
        ret.outstanding_amount=-2495
        _,_,_,rows=run([ret])
        self.assertEqual(rows[0]["remaining_outstanding_amount"],0)
        self.assertEqual(rows[0]["outstanding_amount"],-2495)
    def test_current_balance_converts_to_company_currency(self):
        sale=invoice(200)
        sale.conversion_rate=50
        sale.outstanding_amount=25
        _,_,_,rows=run([sale])
        self.assertEqual(rows[0]["remaining_outstanding_amount"],1250)
    def test_missing_native_balance_retains_unpaid_legacy_amount(self):
        _,_,_,rows=run([invoice(2495)])
        self.assertEqual(rows[0]["remaining_outstanding_amount"],2495)

if __name__ == "__main__":
    unittest.main()
