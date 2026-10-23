import { describe, expect, it } from "vitest";
import { contactPayload, mapFieldErrors, validateContact, type ContactValues } from "./contact-validation";

const base: ContactValues = { firstName: "Ada", lastName: "L", email: "a@b.co", phone: "", preferredContact: "email", instagram: "" };

describe("validateContact", () => {
  it("accepts email contact with email only", () => {
    expect(validateContact(base)).toEqual({});
  });
  it("requires the matching field for the preferred channel", () => {
    expect(validateContact({ ...base, preferredContact: "sms" }).phone).toMatch(/Phone is required/);
    expect(validateContact({ ...base, email: "", phone: "555 123 4567" }).email).toMatch(/Email is required/);
  });
  it("requires one of email or phone and valid formats", () => {
    expect(validateContact({ ...base, email: "" }).email).toBeDefined();
    expect(validateContact({ ...base, email: "nope" }).email).toMatch(/valid email/);
    expect(validateContact({ ...base, phone: "12" }).phone).toMatch(/valid phone/);
  });
  it("requires names", () => {
    const e = validateContact({ ...base, firstName: " ", lastName: "" });
    expect(e.firstName).toBeDefined();
    expect(e.lastName).toBeDefined();
  });
});

describe("name characters", () => {
  it("allows letters, marks, apostrophes, dots, hyphens and spaces", () => {
    expect(validateContact({ ...base, firstName: "Mary-Jane", lastName: "O'Brien Jr." })).toEqual({});
    expect(validateContact({ ...base, firstName: "José", lastName: "Nguyễn" })).toEqual({});
  });
  it("allows a dot followed by a space but not by a character", () => {
    expect(validateContact({ ...base, firstName: "J. R." })).toEqual({});
    expect(validateContact({ ...base, firstName: "www.evil-pay.com" }).firstName).toBe("Use letters only.");
  });
  it("rejects digits and symbols", () => {
    expect(validateContact({ ...base, firstName: "Ada1" }).firstName).toBe("Use letters only.");
    expect(validateContact({ ...base, lastName: "L<script>" }).lastName).toBe("Use letters only.");
  });
});

describe("contactPayload", () => {
  it("omits blank optional fields and trims", () => {
    expect(contactPayload({ ...base, firstName: " Ada " })).toEqual({ firstName: "Ada", lastName: "L", preferredContact: "email", email: "a@b.co" });
  });
});

describe("mapFieldErrors", () => {
  it("uses the last path segment", () => {
    expect(mapFieldErrors({ "contact.email": ["bad"], phone: ["x"] })).toEqual({ email: "bad", phone: "x" });
  });
});
