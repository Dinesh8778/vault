export const VAULT_ACCOUNTS = [
  { slug: "sbi", name: "SBI", type: "BANK", subtitle: "Primary Bank", icon: "account_balance", sortOrder: 1 },
  { slug: "cash", name: "Cash", type: "CASH", subtitle: "Physical Wallet", icon: "payments", sortOrder: 2 },
  { slug: "phonepe-wallet", name: "PhonePe Wallet", type: "WALLET", subtitle: "Daily UPI", icon: "account_balance_wallet", sortOrder: 3 },
  { slug: "airtel-account", name: "Airtel Account", type: "TELECOM", subtitle: "Telecom & Bills", icon: "smartphone", sortOrder: 4 },
] as const;

export const TRANSACTION_TYPES = ["EXPENSE", "INCOME", "TRANSFER"] as const;
export type VaultTransactionType = (typeof TRANSACTION_TYPES)[number];

export const SETTLEMENT_STATUSES = ["PENDING", "PARTIALLY_SETTLED", "SETTLED"] as const;
export type VaultSettlementStatus = (typeof SETTLEMENT_STATUSES)[number];

export const LAUNDRY_CATEGORY_SLUG = "laundry";
export const LAUNDRY_CATEGORY_NAME = "Laundry";
export const LAUNDRY_SUBCATEGORY_SLUG = "laundry-commercial-washing-machine";
export const LAUNDRY_SUBCATEGORY_NAME = "Commercial Washing Machine";

export const VAULT_CATEGORIES = [
  // Expense categories
  { slug: "food", name: "Food", kind: "EXPENSE" },
  { slug: "transport", name: "Transport", kind: "EXPENSE" },
  { slug: "health", name: "Health", kind: "EXPENSE" },
  { slug: "culture", name: "Culture", kind: "EXPENSE" },
  { slug: "social-life", name: "Social Life", kind: "EXPENSE" },
  { slug: "household", name: "Household", kind: "EXPENSE" },
  { slug: "education", name: "Education", kind: "EXPENSE" },
  { slug: "gift", name: "Gift", kind: "EXPENSE" },
  { slug: "investment", name: "Investment", kind: "EXPENSE" },
  { slug: "laundry", name: "Laundry", kind: "EXPENSE" },
  { slug: "airtel-data", name: "Airtel/Data", kind: "EXPENSE" },
  { slug: "other", name: "Other", kind: "EXPENSE" },
  // Income categories
  { slug: "allowance", name: "Allowance", kind: "INCOME" },
  { slug: "bonus", name: "Bonus", kind: "INCOME" },
  { slug: "reimbursement", name: "Reimbursement", kind: "INCOME" },
  { slug: "other-income", name: "Other Income", kind: "INCOME" },
] as const;

export const TRANSPORT_SUBCATEGORIES = [
  { slug: "transport-bus", name: "Bus" },
  { slug: "transport-train-reserved", name: "Train Reserved" },
  { slug: "transport-train-unreserved", name: "Train Unreserved" },
  { slug: "transport-auto", name: "Auto" },
  { slug: "transport-rapido", name: "Rapido" },
] as const;

export const FOOD_SUBCATEGORIES = [
  { slug: "food-breakfast", name: "Breakfast" },
  { slug: "food-lunch", name: "Lunch" },
  { slug: "food-dinner", name: "Dinner" },
  { slug: "food-beverages", name: "Beverages" },
  { slug: "food-eating-out", name: "Eating Out" },
  { slug: "food-snacks", name: "Snacks" },
] as const;

export const EXTRA_SUBCATEGORIES_BY_PARENT_SLUG: Readonly<
  Record<string, ReadonlyArray<{ slug: string; name: string }>>
> = {
  health: [
    { slug: "health-medicine", name: "Medicine" },
    { slug: "health-hospital", name: "Hospital" },
    { slug: "health-general-health", name: "General Health" },
  ],
  culture: [
    { slug: "culture-movie", name: "Movie" },
    { slug: "culture-zoo", name: "Zoo" },
    { slug: "culture-events", name: "Events" },
  ],
  "social-life": [
    { slug: "social-life-friend", name: "Friend" },
    { slug: "social-life-group-contribution", name: "Group Contribution" },
  ],
  household: [
    { slug: "household-rent", name: "Rent" },
    { slug: "household-item", name: "Household Item" },
  ],
  education: [
    { slug: "education-academy", name: "Academy" },
    { slug: "education-course-or-study-material", name: "Course or Study Material" },
  ],
  gift: [{ slug: "gift-gift", name: "Gift" }],
  investment: [
    { slug: "investment-gold-investment", name: "Gold Investment" },
    { slug: "investment-other-investment", name: "Other Investment" },
  ],
  laundry: [
    {
      slug: "laundry-commercial-washing-machine",
      name: "Commercial Washing Machine",
    },
  ],
  "airtel-data": [
    { slug: "airtel-data-pack", name: "Data Pack" },
    { slug: "airtel-data-account-charges", name: "Account Charges" },
  ],
  other: [{ slug: "other-miscellaneous", name: "Miscellaneous" }],
  allowance: [
    { slug: "allowance-monthly-allowance", name: "Monthly Allowance" },
    { slug: "allowance-other-allowance", name: "Other Allowance" },
  ],
  bonus: [
    { slug: "bonus-cashback", name: "Cashback" },
    { slug: "bonus-rewards", name: "Rewards" },
  ],
  reimbursement: [
    { slug: "reimbursement-external-reimbursement", name: "External Reimbursement" },
    { slug: "reimbursement-travel-reimbursement", name: "Travel Reimbursement" },
  ],
  "other-income": [
    { slug: "other-income-miscellaneous-income", name: "Miscellaneous Income" },
  ],
};

export const VAULT_SEED_TRIPS = [
  { slug: "after-pongal-holidays-ten-krr", name: "After Pongal Holidays TEN - KRR" },
  { slug: "month-end-holiday-1-krr-ten", name: "Month-End Holiday 1 KRR - TEN" },
  { slug: "after-month-end-holiday-1-ten-krr", name: "After Month-End Holiday 1 TEN - KRR" },
  { slug: "sick-leave-krr-ten", name: "Sick Leave KRR - TEN" },
  { slug: "return-of-sick-leave-ten-krr", name: "Return Of Sick Leave TEN - KRR" },
  { slug: "nideesh-s-sister-engagement", name: "Nideesh's Sister Engagement" },
  { slug: "month-end-holiday-2-ten-krr", name: "Month-End Holiday 2 TEN - KRR" },
  { slug: "after-month-end-holiday-2-ten-krr", name: "After Month-End Holiday 2 TEN - KRR" },
  { slug: "month-end-holiday-3-ten-krr", name: "Month-End Holiday 3 TEN - KRR" },
  { slug: "after-month-end-holiday-3-ten-krr", name: "After Month-End Holiday 3 TEN - KRR" },
] as const;
