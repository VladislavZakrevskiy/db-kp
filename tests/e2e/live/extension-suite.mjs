import { boot, finish, login } from "./harness.mjs";
import { extension } from "./extension.mjs";

let passed = false;
try {
  await boot();
  await extension(await login("admin"));
  passed = true;
} finally {
  await finish(passed);
}
