import ExcelJS from "exceljs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export async function makeFinanceWorkbooks() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vault-workbooks-"));
  const moneyManager = path.join(dir, "synthetic-ledger.xlsx");
  const expenses = path.join(dir, "synthetic-expenses.xlsx");
  const date = new Date("2026-03-14T12:00:00Z");
  const ledger = new ExcelJS.Workbook();
  const mm = ledger.addWorksheet("Money Manager");
  mm.addRow(["Date", "Account", "Category", "Subcategory", "Note", "INR", "Type", "Description", "Amount", "Currency"]);
  function add(account: string, category: string, sub: string, note: string, amount: number, type = "Expense") {
    mm.addRow([date, account, category, sub, note, amount, type, "Example counterparty", amount, "INR"]);
  }
  add("SBI", "Food", "Eating out", "Example meal", 120);
  add("Phonepe", "\u{1F35C} Food", "Eating out", "Coffee", 44);
  add("Airtel", "Transport", "Train res", "West to East", 62);
  add("SBI", "Food", "Eating out", "Group snack", 380);
  add("SBI", "Food", "Eating out", "Group snack", 380);
  add("SBI", "Allowance", "", "Test credit", 1000.50, "Income");
  add("SBI", "Cash", "", "Test transfer", 100, "Transfer-Out");
  add("Airtel", "Modified Bal.", "", "Needs review", 8.67);
  const book = new ExcelJS.Workbook();
  const travel = book.addWorksheet("Travel");
  travel.getRow(3).values = Array(6).fill("Example day trip");
  travel.addRow([date, "West", "East", "Train res", 62, "UPI"]);
  const later = new Date("2026-04-14T12:00:00Z");
  travel.addRow([later, "North", "South", "Bus", 75, "Cash"]);
  travel.addRow([later, "South", "North", "Bus", 81, "Cash"]);
  const food = book.addWorksheet("Food");
  food.addRow([date, "Example meal", "Cafe", { formula: "60*2", result: 120 }, "SBI"]);
  food.addRow([date, "Coffee", "Example cafe", 44, "Phonepe", "for Me, Alex"]);
  food.addRow([date, "Group snack", "Cafe", 380, "SBI", "for Alex, Blair, Me"]);
  book.addWorksheet("Airtel Account");
  book.addWorksheet("PhonePe Wallet ").addRow([date, "Coffee", "Example cafe", "Debit", 44]);
  const cleanup = () => rm(dir, { recursive: true, force: true });
  try {
    await ledger.xlsx.writeFile(moneyManager);
    await book.xlsx.writeFile(expenses);
    return { moneyManager, expenses, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}
