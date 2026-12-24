import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { changeTemporaryPassword } from "./changePasswordCore.mjs";
import { resolveAuthenticatedContext } from "./contextCore.mjs";

const company = { id: "emp-1", status: "active", relationship_type: "client", enabled_products: ["OFF_STREET"] };
const resolve = (role, portal, flag) => resolveAuthenticatedContext({
  user: { id: "u-1", email: "u@x.cl", app_metadata: { role } }, portal,
  loadMembership: async () => ({ user_id: "u-1", company_id: "emp-1", role, status: "active", pos_only: role === "operator", must_change_password: flag, company }),
});
const VALID = "ClaveNueva2026!";

function fakeDb() {
  const calls = [];
  return {
    calls,
    auth: { admin: {
      getUserById: async () => ({ data: { user: { user_metadata: { full_name: "Ana", must_change_password: true } } }, error: null }),
      updateUserById: async (id, values) => { calls.push(["auth", id, values]); return { error: null }; },
    } },
    from: () => ({ update: (values) => ({ eq: async (_column, id) => { calls.push(["member", id, values]); return { error: null }; } }) }),
  };
}

test("solo el administrador con clave temporal queda obligado; el operador del POS no", async () => {
  assert.equal((await resolve("company_admin", "client", true)).mustChangePassword, true);
  assert.equal((await resolve("company_admin", "client", false)).mustChangePassword, false);
  assert.equal((await resolve("operator", "terminal", true)).mustChangePassword, false);
});

test("cambia la clave y quita la obligación en ambos registros", async () => {
  const db = fakeDb();
  const result = await changeTemporaryPassword({ db, context: { userId: "u-1", email: "u@x.cl", mustChangePassword: true }, password: VALID, isCurrentPassword: async () => false });
  assert.equal(result.status, 200);
  assert.deepEqual(db.calls[0][2], { password: VALID, user_metadata: { full_name: "Ana", must_change_password: false } });
  assert.equal(db.calls[1][2].must_change_password, false);
});

test("rechaza clave débil, clave igual a la temporal y cuentas sin clave temporal, sin escribir nada", async () => {
  const db = fakeDb();
  const context = { userId: "u-1", email: "u@x.cl", mustChangePassword: true };
  assert.equal((await changeTemporaryPassword({ db, context, password: "corta", isCurrentPassword: async () => false })).body.code, "PASSWORD_POLICY_INVALID");
  assert.equal((await changeTemporaryPassword({ db, context, password: VALID, isCurrentPassword: async () => true })).body.code, "PASSWORD_UNCHANGED");
  assert.equal((await changeTemporaryPassword({ db, context: { ...context, mustChangePassword: false }, password: VALID, isCurrentPassword: async () => false })).status, 409);
  assert.equal(db.calls.length, 0);
});

test("las API y las páginas aplican la obligación en el servidor", async () => {
  assert.match(await readFile(new URL("./apiAuthorization.js", import.meta.url), "utf8"), /mustChangePassword[\s\S]*PASSWORD_CHANGE_REQUIRED/);
  const proxy = await readFile(new URL("../../proxy.js", import.meta.url), "utf8");
  assert.ok(proxy.indexOf("context.mustChangePassword") < proxy.indexOf("!canAccessPath(context"));
});
