import { afterEach, describe, expect, it } from "vitest";
import { createUser, demoAdminEnabled, ensureDemoUser } from "./user-store";

const original = process.env.DEMO_ADMIN_ENABLED;
afterEach(() => {
  if (original === undefined) delete process.env.DEMO_ADMIN_ENABLED;
  else process.env.DEMO_ADMIN_ENABLED = original;
});

describe("role (Section 12.3 RBAC)", () => {
  it("demo-admin is OFF unless explicitly enabled (deployment safety, audit §7 #4)", () => {
    delete process.env.DEMO_ADMIN_ENABLED;
    expect(demoAdminEnabled()).toBe(false);
    expect(ensureDemoUser().role).toBe("user");
    for (const value of ["", "1", "yes", "TRUE", "false"]) {
      process.env.DEMO_ADMIN_ENABLED = value;
      expect(ensureDemoUser().role).toBe("user");
    }
  });

  it("with DEMO_ADMIN_ENABLED=\"true\" (local development) the demo account can view /admin", () => {
    process.env.DEMO_ADMIN_ENABLED = "true";
    expect(ensureDemoUser().role).toBe("admin");
    // and turning it off takes effect for the same, already-created account
    process.env.DEMO_ADMIN_ENABLED = "false";
    expect(ensureDemoUser().role).toBe("user");
  });

  it("every other newly-created user defaults to role \"user\" - admin is never self-service", () => {
    const user = createUser(`rbac-test-${Date.now()}@example.com`);
    expect(user.role).toBe("user");
  });
});
