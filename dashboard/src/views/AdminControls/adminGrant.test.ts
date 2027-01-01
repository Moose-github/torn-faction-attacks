import { describe, expect, it } from "vitest";
import { adminGrantConfirmation, adminGrantTarget } from "./adminGrant";

const members = [
  { member_id: 5, name: "Player A", is_current: 1 },
  { member_id: 6, name: "Former Player", is_current: 0 },
];
const admins = [{ torn_user_id: 1, name: "Test Admin" }];

describe("admin grant target", () => {
  it("names a current member and uses the name in the confirmation", () => {
    const target = adminGrantTarget(" 5 ", members, admins);
    expect(target).toMatchObject({ userId: 5, name: "Player A", message: "Player A [5]", warning: false });
    expect(adminGrantConfirmation(target)).toContain("Give Player A [5] admin access?");
  });

  it.each([["7", members, "No current faction member"], ["6", members, "No current faction member"], ["5", [], "roster is unavailable"]])(
    "warns but still allows %s when it cannot be matched", (input, roster, message) => {
      const target = adminGrantTarget(input, roster, admins);
      expect(target).toMatchObject({ userId: Number(input), warning: true, message: expect.stringContaining(message) });
      expect(adminGrantConfirmation(target)).toContain(message);
    });

  it("does not grant access to an existing admin", () => {
    expect(adminGrantTarget("1", members, admins)).toMatchObject({ userId: null, message: "Test Admin is already an admin." });
  });

  it.each(["", "  ", "0", "-5", "1.5", "12a", "1e3"])("rejects %j", (input) => {
    expect(adminGrantTarget(input, members, admins).userId).toBeNull();
  });
});
