export function cashInCents(input: string) {
  const match = /^(\d{1,9})(?:\.(\d{0,2}))?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function cashChange(tendered: unknown, due: number) {
  if (typeof tendered !== "number" || !Number.isSafeInteger(tendered) || tendered < due) return null;
  return tendered - due;
}
