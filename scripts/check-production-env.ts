import { loadEnvConfig } from "@next/env";
import { productionEnvIssues } from "../src/lib/production-env";

loadEnvConfig(process.cwd(), false);
const issues = productionEnvIssues(process.env);
if (issues.length) {
  for (const issue of issues) console.error(issue);
  process.exitCode = 1;
} else {
  console.log("Production environment checks passed.");
}
